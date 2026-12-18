// What the compare worker does (docs/design/compare.md, section 4.1). One
// worker script, two uses: a checker that validates a pasted side with the doc
// engine's parser, and a session that loads both sides, compares them and
// keeps the values, the comparison and the fold state while its result is
// shown. The page reads windows of rows and never holds a value.
import {
  compareJson,
  comparisonToPatch,
  stringifyJsonValue,
  type JsonObject,
  type JsonValue,
} from "@json-workbench/core";
import { loadValue } from "../../platform/doc/load-value";
import { parseTree } from "../../platform/doc/parse";
import { readBytes } from "../../platform/doc/read";
import { sizeText } from "../../platform/doc/size-text";
import { decodeUtf8 } from "../../platform/doc/utf8";
import {
  LIMITS,
  TooLargeError,
  type IndexedFormat,
  type ParseIssue,
  type Pointer,
} from "../../platform/types";
import type { Handlers, Op } from "../../platform/workers/protocol";
import { CompareLayout } from "./layout";
import type {
  ChangeDetail,
  CompareRow,
  Layout,
  RowCounts,
  RunResult,
} from "./rows";

export type SideArg = {
  readonly source: Blob;
  readonly format: IndexedFormat;
  readonly pointer: Pointer;
};

type Moved = RowCounts & { readonly row: number };
export type RunPhase = "left" | "right" | "diff";

export type CompareOps = {
  /** A pasted side: the doc engine's parser, so the issue is Raw's issue. */
  check: Op<
    { text: string; format: IndexedFormat },
    { ok: true } | { ok: false; issue: ParseIssue }
  >;
  /** Loads both sides with loadValue, compares, keeps the result. `maxBytes` is the limit for both together. */
  run: Op<
    { left: SideArg; right: SideArg; maxBytes: number },
    RunResult,
    { phase: RunPhase }
  >;
  rows: Op<
    { layout: Layout; offset: number; limit: number },
    readonly CompareRow[]
  >;
  /** Opens or closes a container or an unchanged run; `row` is where that row is now. */
  setFold: Op<{ id: string; open: boolean }, Moved>;
  /** `keep` is the row to find again in the new layout. */
  setOnlyChanges: Op<{ on: boolean; keep: string | null }, Moved>;
  /** The row of change k; opens any closed container above it. */
  locate: Op<{ change: number; layout: Layout }, Moved>;
  /** The nearest change after or before a row; null when there is none that way. */
  step: Op<
    { layout: Layout; row: number; direction: 1 | -1 },
    { change: number } | null
  >;
  detail: Op<{ change: number }, ChangeDetail>;
  /** One side's whole value as pretty JSON, for Copy left and Copy right. */
  value: Op<{ change: number; side: "left" | "right" }, string>;
  /** The same text as a Blob, for the details pager: never cut, and not held on the page as a string. */
  valueText: Op<{ change: number; side: "left" | "right" }, Blob>;
  /** RFC 6902, pretty-printed. */
  patch: Op<Record<string, never>, string>;
};

type Session = {
  readonly comparison: ReturnType<typeof compareJson>;
  readonly layout: CompareLayout;
};

/** Text for the page to copy, refused above what the main thread holds. */
function copyable(text: string, what: string): string {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > LIMITS.rawEditChars)
    throw new TooLargeError(
      `${what} is ${sizeText(bytes)} as text, more than the ${sizeText(LIMITS.rawEditChars)} that can be copied.`,
    );
  return text;
}

function prettyValue(
  layout: CompareLayout,
  change: number,
  side: "left" | "right",
): string {
  const value = layout.value(change, side);
  if (value === undefined)
    throw new Error(`Change ${change + 1} has no ${side} value.`);
  return stringifyJsonValue(value, true);
}

async function sameBytes(left: Blob, right: Blob): Promise<boolean> {
  if (left.size !== right.size) return false;
  const [a, b] = await Promise.all([
    readBytes(left, 0, left.size),
    readBytes(right, 0, right.size),
  ]);
  return a.every((byte, at) => byte === b[at]);
}

/** Handlers with their own session; the worker serves one set, tests make as many as they need. */
export function createCompareHandlers(): Handlers<CompareOps> {
  let session: Session | null = null;
  const current = (): Session => {
    if (!session) throw new Error("This comparison has ended. Compare again.");
    return session;
  };

  return {
    async check({ text, format }) {
      const tree = await parseTree(
        decodeUtf8(new TextEncoder().encode(text)),
        format,
      );
      return tree.kind === "ready"
        ? { ok: true }
        : { ok: false, issue: tree.issue };
    },

    async run({ left, right, maxBytes }, { signal, progress }) {
      session = null;
      // Each side gets a share of the one limit by size, so the two value budgets add up to it.
      const total = Math.max(1, left.source.size + right.source.size);
      const share = (blob: Blob) =>
        Math.max(1, Math.floor((maxBytes * blob.size) / total));
      progress({ phase: "left" });
      const a: JsonValue = await loadValue(left.source, left.pointer, {
        format: left.format,
        maxBytes: share(left.source),
      });
      signal.throwIfAborted();
      progress({ phase: "right" });
      const b: JsonValue = await loadValue(right.source, right.pointer, {
        format: right.format,
        maxBytes: share(right.source),
      });
      signal.throwIfAborted();
      progress({ phase: "diff" });
      const comparison = compareJson(a, b);
      const layout = new CompareLayout(comparison);
      const whole = left.pointer === "" && right.pointer === "";
      // Only the identical state shows it, so two whole Blobs are read only then.
      // Selected values are not compared as text: null, not a difference.
      const textDiffers =
        comparison.root !== null || left.format !== right.format
          ? true
          : whole
            ? !(await sameBytes(left.source, right.source))
            : null;
      signal.throwIfAborted();
      session = { comparison, layout };
      return {
        summary: comparison.summary,
        values: comparison.values,
        rows: layout.counts(),
        keyOrderDiffers: comparison.keyOrderDiffers,
        textDiffers,
      };
    },

    rows: ({ layout, offset, limit }) =>
      layout === "split"
        ? current().layout.splitRows(offset, limit)
        : current().layout.unifiedRows(offset, limit),
    setFold: ({ id, open }) => current().layout.setFold(id, open),
    setOnlyChanges: ({ on, keep }) => current().layout.setOnlyChanges(on, keep),
    locate: ({ change, layout }) => current().layout.locate(change, layout),
    step: ({ layout, row, direction }) => {
      const change = current().layout.step(layout, row, direction);
      return change === null ? null : { change };
    },
    detail: ({ change }) => current().layout.detail(change),
    value: ({ change, side }) =>
      copyable(prettyValue(current().layout, change, side), "This value"),
    valueText: ({ change, side }) =>
      new Blob([prettyValue(current().layout, change, side)], {
        type: "application/json",
      }),
    patch: () => {
      const operations = comparisonToPatch(current().comparison);
      return copyable(
        stringifyJsonValue(
          operations.map((operation): JsonObject => ({ ...operation })),
          true,
        ),
        "The patch",
      );
    },
  };
}
