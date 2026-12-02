// The Compare mode (docs/design/compare.md): the inputs until a comparison is
// done, then the result; when nothing differs, the inputs stay with a note.
import type { KeyboardEvent } from "react";
import { useAppStore, useAppStoreApi } from "../../store";
import { Inputs } from "./Inputs";
import { Result } from "./Result";
import { usePasteSide } from "./use-paste-side";
import "./compare.css";

export default function CompareMode() {
  const store = useAppStoreApi();
  const status = useAppStore((state) => state.compareStatus);
  const identical =
    status.kind === "done" &&
    status.result.summary.changed +
      status.result.summary.added +
      status.result.summary.removed ===
      0;
  usePasteSide(status.kind !== "done" || identical);
  // Escape from anywhere in Compare: back to the inputs from a result (or the
  // identical state), or cancel a run in flight. A menu that handled it first
  // has prevented it.
  function onKeyDown(event: KeyboardEvent) {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const { compareStatus, resetCompare, cancelCompare } = store.getState();
    if (compareStatus.kind === "done") resetCompare();
    else if (compareStatus.kind === "running") cancelCompare();
    else return;
    event.preventDefault();
  }
  return (
    <section className="compare" aria-label="Compare" onKeyDown={onKeyDown}>
      {status.kind !== "done" ? (
        <Inputs />
      ) : identical ? (
        <Inputs identical={status.result} />
      ) : (
        <Result status={status} />
      )}
    </section>
  );
}
