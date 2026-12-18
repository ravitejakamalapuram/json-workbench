// The Compare slice (docs/design/compare.md, section 4.5). It holds the two
// sides, the status and, once a comparison is done, the session: a handle on
// the worker that keeps both values and answers row windows. Nothing outside
// the compare item reads these names, so the owner revised `CompareStatus` and
// `DiffRow` with TARGET.md sections 3 and 4.
import type {
  ChangeDetail,
  CompareRow,
  Layout,
  RowCounts,
  RunResult,
  SplitRow,
} from "../features/compare/rows";
import type {
  CompareOps,
  RunPhase,
  SideArg,
} from "../features/compare/compare-ops";
import { detectFormat, indexedFormat, SNIFF_BYTES } from "../platform/formats";
import {
  MiB,
  TooLargeError,
  type AppState,
  type DocId,
  type DocumentModel,
  type Pointer,
  type SliceCreator,
  type SliceDeps,
} from "../platform/types";
import { createWorkerClient } from "../platform/workers/client";
import type { WorkerClient } from "../platform/workers/protocol";
import { spawnCompareSession } from "./compare-spawn";

/** Pasted text (at most LIMITS.compareTextChars) or a value inside an open document. */
export type CompareSide =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "doc"; readonly docId: DocId; readonly pointer: Pointer };

/** One row of the side-by-side result, as the worker sends it. */
export type DiffRow = SplitRow;

export type DiffSummary = {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
};

type Moved = RowCounts & { readonly row: number };

/** The worker that holds one comparison; ended by a new run, Edit inputs, a closed side or clearLocalData. */
export type CompareSession = {
  rows(
    layout: Layout,
    offset: number,
    limit: number,
  ): Promise<readonly CompareRow[]>;
  setFold(id: string, open: boolean): Promise<Moved>;
  setOnlyChanges(on: boolean, keep: string | null): Promise<Moved>;
  locate(change: number, layout: Layout): Promise<Moved>;
  step(layout: Layout, row: number, direction: 1 | -1): Promise<number | null>;
  detail(change: number): Promise<ChangeDetail>;
  value(change: number, side: "left" | "right"): Promise<string>;
  /** The whole value as pretty JSON, for the details pager. */
  valueText(change: number, side: "left" | "right"): Promise<Blob>;
  patch(): Promise<string>;
  end(): void;
};

export type CompareStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; readonly phase?: RunPhase }
  | {
      readonly kind: "done";
      readonly summary: DiffSummary;
      readonly result: RunResult;
      readonly session: CompareSession;
      /** The Blobs compared, to notice a side that changed since. */
      readonly compared: { readonly left: Blob; readonly right: Blob };
      /** The documents compared, by side, for the stale notice and closing. */
      readonly docs: { readonly left?: DocId; readonly right?: DocId };
    }
  /** `tooLarge`: the c5 banner, which points at the memory limit setting. */
  | {
      readonly kind: "error";
      readonly message: string;
      readonly tooLarge?: true;
    };

export interface CompareSlice {
  compareLeft: CompareSide;
  compareRight: CompareSide;
  compareStatus: CompareStatus;
  setCompareSide(side: "left" | "right", value: CompareSide): void;
  /** After a result, swaps and compares again in a new session. */
  swapCompareSides(): void;
  /** Compares in a new session worker; a newer run ends the one before. */
  runCompare(): Promise<void>;
  /** RFC 6902 JSON Patch from left to right, as JSON text, computed in the worker. */
  comparePatch(): Promise<string>;
  /** Edit inputs: ends the session and goes back to the inputs. */
  resetCompare(): void;
  /** Ends a run in flight; the inputs stay. */
  cancelCompare(): void;
}

/** A side as the worker takes it, or why it cannot be compared yet. */
export function sideArg(
  side: CompareSide,
  docs: readonly DocumentModel[],
): SideArg | string {
  if (side.kind === "text") {
    if (side.text.trim() === "") return "Nothing to compare yet.";
    const format = indexedFormat(
      detectFormat("", side.text.slice(0, SNIFF_BYTES)),
    );
    return { source: new Blob([side.text]), format, pointer: "" };
  }
  const doc = docs.find((d) => d.id === side.docId);
  if (!doc) return "That document is closed.";
  if (doc.status.kind !== "ready")
    return `${doc.name} is not ready to compare.`;
  return {
    source: doc.source,
    format: indexedFormat(doc.format),
    pointer: side.pointer,
  };
}

/** Left plus right is checked against the memory limit before any worker starts. */
export function sizeProblem(left: Blob, right: Blob, limitMb: number): boolean {
  return left.size + right.size > limitMb * MiB;
}

/** `live` is false once the slice ended this worker: a call then rejects instead of spawning another. */
function sessionOf(
  client: WorkerClient<CompareOps>,
  live: () => boolean,
): CompareSession {
  const call: WorkerClient<CompareOps>["call"] = (op, args) =>
    live()
      ? client.call(op, args)
      : Promise.reject(new Error("This comparison has ended."));
  return {
    rows: (layout, offset, limit) => call("rows", { layout, offset, limit }),
    setFold: (id, open) => call("setFold", { id, open }),
    setOnlyChanges: (on, keep) => call("setOnlyChanges", { on, keep }),
    locate: (change, layout) => call("locate", { change, layout }),
    step: async (layout, row, direction) =>
      (await call("step", { layout, row, direction }))?.change ?? null,
    detail: (change) => call("detail", { change }),
    value: (change, side) => call("value", { change, side }),
    valueText: (change, side) => call("valueText", { change, side }),
    patch: () => call("patch", {}),
    end: () => client.terminate(),
  };
}

function docsOf(
  left: CompareSide,
  right: CompareSide,
): { left?: DocId; right?: DocId } {
  const docs: { left?: DocId; right?: DocId } = {};
  if (left.kind === "doc") docs.left = left.docId;
  if (right.kind === "doc") docs.right = right.docId;
  return docs;
}

export function createCompareSlice(
  deps?: SliceDeps,
): SliceCreator<CompareSlice> {
  const spawn = deps?.spawn ?? spawnCompareSession;
  return (set, get, store) => {
    /** The worker of the run in flight or of the result shown. */
    let client: WorkerClient<CompareOps> | null = null;
    /** The documents of that worker's run, by side. */
    let compared: { left?: DocId; right?: DocId } = {};
    const end = () => {
      client?.terminate();
      client = null;
    };
    const cancel = () => {
      end();
      set({ compareStatus: { kind: "idle" } });
    };

    // A compared document that closes takes its result, or its run in flight, with it.
    store.subscribe((state: AppState, previous: AppState) => {
      if (state.docs === previous.docs || !client) return;
      const open = (id?: DocId) =>
        id === undefined || state.docs.some((d) => d.id === id);
      if (!open(compared.left) || !open(compared.right)) {
        end();
        set({ compareStatus: { kind: "idle" } });
      }
    });

    const run = async () => {
      end();
      const { compareLeft, compareRight, docs, materializeLimitMb } = get();
      const left = sideArg(compareLeft, docs);
      const right = sideArg(compareRight, docs);
      if (typeof left === "string" || typeof right === "string") {
        set({
          compareStatus: {
            kind: "error",
            message: typeof left === "string" ? left : (right as string),
          },
        });
        return;
      }
      if (sizeProblem(left.source, right.source, materializeLimitMb)) {
        set({
          compareStatus: {
            kind: "error",
            tooLarge: true,
            message: `Compare loads both sides into memory, and together they are above the ${materializeLimitMb} MB limit.`,
          },
        });
        return;
      }
      const mine = createWorkerClient<CompareOps>(spawn);
      client = mine;
      compared = docsOf(compareLeft, compareRight);
      set({ compareStatus: { kind: "running" } });
      try {
        const result = await mine.call(
          "run",
          { left, right, maxBytes: materializeLimitMb * MiB },
          {
            onProgress: ({ phase }) => {
              if (client === mine)
                set({ compareStatus: { kind: "running", phase } });
            },
          },
        );
        if (client !== mine) return;
        set({
          compareStatus: {
            kind: "done",
            summary: result.summary,
            result,
            session: sessionOf(mine, () => client === mine),
            compared: { left: left.source, right: right.source },
            docs: compared,
          },
        });
      } catch (error) {
        // A newer run, a cancel or Edit inputs ended this worker; whoever did set the status.
        if (client !== mine) return;
        end();
        set({
          compareStatus: {
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
            ...(error instanceof TooLargeError && { tooLarge: true as const }),
          },
        });
      }
    };

    return {
      compareLeft: { kind: "text", text: "" },
      compareRight: { kind: "text", text: "" },
      compareStatus: { kind: "idle" },
      setCompareSide: (side, value) => {
        set(side === "left" ? { compareLeft: value } : { compareRight: value });
        // A run in flight compares the old side: its result would show as current.
        if (get().compareStatus.kind === "running") cancel();
      },
      swapCompareSides: () => {
        const { compareLeft, compareRight, compareStatus } = get();
        set({ compareLeft: compareRight, compareRight: compareLeft });
        // A fresh run, not a mirrored tree: its tie-breaking matches any other run.
        if (compareStatus.kind === "done") void run();
        else if (compareStatus.kind === "running") cancel();
      },
      runCompare: run,
      comparePatch: () => {
        const status = get().compareStatus;
        return status.kind === "done"
          ? status.session.patch()
          : Promise.reject(new Error("Compare two documents first."));
      },
      resetCompare: cancel,
      cancelCompare: cancel,
    };
  };
}
