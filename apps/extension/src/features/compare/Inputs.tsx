// The inputs (c1, c4, c5): two boxes, Swap sides and Compare. Compare is
// enabled when both sides are valid and fit the memory limit together, which
// is checked from their sizes before any worker starts.
import { useCallback, useEffect, useRef, type ChangeEvent } from "react";
import { actionsFor, runAction } from "../../app/actions";
import { useActionHandler } from "../../app/ui/action-handlers";
import { useActionList } from "../../app/ui/actions-context";
import { Button } from "../../app/ui/Button";
import { Kbd } from "../../app/ui/Kbd";
import { sizeText } from "../../platform/doc/size-text";
import {
  detectFormat,
  indexedFormat,
  OPEN_ACCEPT,
  SNIFF_BYTES,
} from "../../platform/formats";
import { LIMITS, MiB } from "../../platform/types";
import { useAppStore, useAppStoreApi } from "../../store";
import type { CompareSide } from "../../store/compare";
import { COMPARE_ACTIONS } from "./action-ids";
import { IdenticalNote } from "./Identical";
import type { RunResult } from "./rows";
import { SAMPLE_LEFT, SAMPLE_RIGHT } from "./sample";
import { SideBox } from "./SideBox";
import {
  bytesText,
  docOf,
  sideBytes,
  sideState,
  type SideState,
} from "./sides";
import { useCheck } from "./use-check";

const PHASES = {
  left: "Loading left…",
  right: "Loading right…",
  diff: "Comparing…",
} as const;

function statusLine(
  left: SideState,
  right: SideState,
  bytes: readonly [number, number],
  tooLarge: boolean,
): string {
  if (tooLarge) return "Nothing loaded";
  if (right.kind === "invalid") return "Right side is not valid JSON";
  if (left.kind === "invalid") return "Left side is not valid JSON";
  const size = (state: SideState, n: number) =>
    state.kind === "empty" || state.kind === "missing"
      ? "empty"
      : bytesText(n, sizeText);
  return `Left ${size(left, bytes[0])} · Right ${size(right, bytes[1])}`;
}

export function Inputs({
  identical,
}: {
  /** A finished run that found no differences, shown over the boxes. */
  readonly identical?: RunResult;
} = {}) {
  const store = useAppStoreApi();
  const actions = useActionList();
  const left = useAppStore((s) => s.compareLeft);
  const right = useAppStore((s) => s.compareRight);
  const docs = useAppStore((s) => s.docs);
  const activeDocId = useAppStore((s) => s.activeDocId);
  const status = useAppStore((s) => s.compareStatus);
  const limitMb = useAppStore((s) => s.materializeLimitMb);
  const fileInput = useRef<HTMLInputElement>(null);
  // Which box the shared file picker fills.
  const fileSide = useRef<"left" | "right">("right");
  const box = useRef<HTMLDivElement>(null);

  // Left defaults to the open document when Compare opens with it empty, or
  // when its document closes; it is kept by id, so opening a file for the
  // right side does not move it. Not on every empty left: Swap sides with an
  // empty right box would refill it and leave the same document on both sides.
  const entered = useRef(false);
  useEffect(() => {
    const first = !entered.current;
    entered.current = true;
    const closed = left.kind === "doc" && !docOf(left, docs);
    const empty = left.kind === "text" && left.text === "";
    // Not the document the right side already shows.
    const usable =
      activeDocId && !(right.kind === "doc" && right.docId === activeDocId)
        ? activeDocId
        : null;
    if (closed && !usable)
      store.getState().setCompareSide("left", { kind: "text", text: "" });
    else if (usable && (closed || (first && empty))) pick("left", usable);
    // pick is rebuilt every render; the inputs above are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, left, right, docs, activeDocId]);
  // A right side whose document closed is empty again.
  useEffect(() => {
    if (right.kind === "doc" && !docOf(right, docs))
      store.getState().setCompareSide("right", { kind: "text", text: "" });
  }, [store, right, docs]);

  // The note describes the sides it ran on: a changed side clears it.
  const ran = useRef(identical ? { left, right } : null);
  useEffect(() => {
    if (!identical) ran.current = null;
    else if (!ran.current) ran.current = { left, right };
    else if (
      ran.current.left !== left ||
      ran.current.right !== right ||
      // A linked tab edited since the run.
      (status.kind === "done" &&
        (["left", "right"] as const).some((name) => {
          const doc = docOf(name === "left" ? left : right, docs);
          return doc !== undefined && doc.source !== status.compared[name];
        }))
    )
      store.getState().resetCompare();
  }, [store, identical, left, right, docs, status]);

  const bytes = [sideBytes(left, docs), sideBytes(right, docs)] as const;
  const tooLarge = bytes[0] + bytes[1] > limitMb * MiB;
  // Above the limit nothing is validated: null also aborts a pending check.
  const checked = (side: CompareSide) =>
    side.kind === "text" && !tooLarge ? side.text : null;
  const leftState = sideState(left, docs, useCheck(checked(left)));
  const rightState = sideState(right, docs, useCheck(checked(right)));
  const running = status.kind === "running";
  const canRun =
    leftState.kind === "valid" &&
    rightState.kind === "valid" &&
    !tooLarge &&
    !running;

  const run = useCallback(() => {
    if (canRun) void store.getState().runCompare();
  }, [store, canRun]);
  useActionHandler(COMPARE_ACTIONS.run, run);

  // A tab picked for a side, small enough to be text, is copied into the box
  // to edit there; a larger one, or one still opening, stays a read-only link.
  const picks = useRef({ left: 0, right: 0 });
  // The tab each side's text was copied from, while that text is unchanged.
  const copied = useRef<{
    left?: { docId: string; text: string };
    right?: { docId: string; text: string };
  }>({});
  function pick(side: "left" | "right", docId: string) {
    const ticket = ++picks.current[side];
    const state = store.getState();
    const doc = state.docs.find((d) => d.id === docId);
    const link = { kind: "doc", docId, pointer: "" } as const;
    if (
      !doc ||
      doc.status.kind !== "ready" ||
      doc.source.size > LIMITS.compareTextChars
    ) {
      state.setCompareSide(side, link);
      return;
    }
    const settle = (text: string | null) => {
      // Unless the side changed, or was picked again, while the text was read.
      const now = store.getState();
      const before = side === "left" ? state.compareLeft : state.compareRight;
      const after = side === "left" ? now.compareLeft : now.compareRight;
      if (after !== before || picks.current[side] !== ticket) return;
      // Copied text is sniffed for its format; one that would read differently
      // (a one-record JSONL tab reads as JSON) stays a link.
      const same =
        text !== null &&
        indexedFormat(detectFormat("", text.slice(0, SNIFF_BYTES))) ===
          indexedFormat(doc.format);
      if (!same) {
        now.setCompareSide(side, link);
        return;
      }
      copied.current[side] = { docId, text };
      now.setCompareSide(side, { kind: "text", text });
    };
    doc.source.text().then(settle, () => settle(null));
  }
  const setSide = (side: "left" | "right") => (value: CompareSide) =>
    value.kind === "doc"
      ? pick(side, value.docId)
      : store.getState().setCompareSide(side, value);

  function openAs(
    side: "left" | "right",
    name: string,
    source: Blob,
    origin: "file" | "paste",
  ) {
    const docId = store.getState().openDocument({ name, origin, source });
    store.getState().setCompareSide(side, { kind: "doc", docId, pointer: "" });
  }
  const onFiles = (side: "left" | "right") => (files: readonly File[]) => {
    const [file] = files;
    if (file) openAs(side, file.name, file, "file");
  };
  function onFileChosen(event: ChangeEvent<HTMLInputElement>) {
    onFiles(fileSide.current)([...(event.target.files ?? [])]);
    event.target.value = "";
  }
  // Each box takes its own file, drop, large paste and sample.
  const sources = (side: "left" | "right") => ({
    onOpenFile: () => {
      fileSide.current = side;
      fileInput.current?.click();
    },
    onFiles: onFiles(side),
    onLargeText: (text: string) =>
      openAs(
        side,
        "Pasted text",
        new Blob([text], { type: "text/plain" }),
        "paste",
      ),
    onSample: () =>
      setSide(side)({
        kind: "text",
        text: side === "left" ? SAMPLE_LEFT : SAMPLE_RIGHT,
      }),
  });

  const leftCopy = copied.current.left;
  const leftId =
    docOf(left, docs)?.id ??
    (left.kind === "text" && leftCopy?.text === left.text
      ? leftCopy.docId
      : undefined);
  const suggestion = [...docs].reverse().find((d) => d.id !== leftId);
  const openSettings = () => {
    const state = store.getState();
    const ctx = { state, doc: undefined, node: undefined };
    const settings = actionsFor(actions, ctx, "palette").find(
      (a) => a.id === "shell.settings",
    );
    if (settings) void runAction(settings, ctx);
  };
  const loadError = status.kind === "error" ? status : null;

  // Back from a result, or once Compare turned into Cancel, the element that
  // had focus is gone: give it to the right box, or to Cancel while running,
  // so Escape and typing still reach Compare. An empty left box comes first.
  useEffect(() => {
    const now = document.activeElement;
    if (now !== null && now !== document.body) return;
    const find = (selector: string) =>
      box.current?.querySelector<HTMLElement>(selector);
    const { compareLeft } = store.getState();
    const target =
      compareLeft.kind === "text" && compareLeft.text.trim() === ""
        ? "left"
        : "right";
    (running
      ? find('[data-testid="compare-cancel"]')
      : (find(`[data-testid="compare-${target}"] textarea`) ??
        find(`[data-testid="compare-${target}"] select`))
    )?.focus();
  }, [store, running]);

  return (
    <div
      className="compare-inputs"
      ref={box}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        // A drop beside the boxes fills the empty left side, else the right,
        // as a paste does; the shell would open it in View instead.
        const files = [...event.dataTransfer.files];
        if (event.defaultPrevented || files.length === 0) return;
        event.preventDefault();
        const empty = left.kind === "text" && left.text.trim() === "";
        onFiles(empty ? "left" : "right")(files);
      }}
    >
      <div className="compare-toolbar">
        <h2 id="compare-title" className="compare-title">
          Compare
        </h2>
        <span className="compare-spacer" />
        <Button
          disabled={running}
          onClick={() => store.getState().swapCompareSides()}
        >
          Swap sides
        </Button>
        {running ? (
          <>
            <span role="status" className="muted">
              {PHASES[status.phase ?? "left"]}
            </span>
            <Button
              data-testid="compare-cancel"
              onClick={() => store.getState().cancelCompare()}
            >
              Cancel
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            data-testid="compare-run"
            disabled={!canRun}
            onClick={run}
          >
            Compare <Kbd shortcut="Mod+Enter" />
          </Button>
        )}
      </div>
      {identical && <IdenticalNote result={identical} />}
      {(tooLarge || loadError?.tooLarge) && (
        <div className="compare-banner" role="alert">
          <strong>
            {tooLarge
              ? `Compare loads both sides into memory: ${sizeText(bytes[0])} + ${sizeText(bytes[1])} is above the ${limitMb} MB limit.`
              : loadError?.message}
          </strong>{" "}
          <span>
            Raise it in{" "}
            <button
              type="button"
              className="compare-link"
              onClick={openSettings}
            >
              Settings › Memory limit
            </button>{" "}
            (up to 128 MB), or compare a part: run a JSONPath on each file, open
            the results as tabs, and compare those.
          </span>
        </div>
      )}
      {loadError && !loadError.tooLarge && (
        <p className="compare-error" role="alert">
          {loadError.message}
        </p>
      )}
      <div className="compare-boxes">
        <SideBox
          side="left"
          value={left}
          state={leftState}
          docs={docs}
          notLoaded={tooLarge}
          onChange={setSide("left")}
          {...sources("left")}
        />
        <SideBox
          side="right"
          value={right}
          state={rightState}
          docs={docs}
          notLoaded={tooLarge}
          onChange={setSide("right")}
          {...sources("right")}
          {...(suggestion && { suggestion })}
        />
      </div>
      <input
        ref={fileInput}
        type="file"
        accept={OPEN_ACCEPT}
        hidden
        onChange={onFileChosen}
      />
      <footer className="compare-status">
        {statusLine(leftState, rightState, bytes, tooLarge)}
      </footer>
    </div>
  );
}
