// The Compare mode (docs/design/compare.md): the inputs until a comparison is
// done, then the result, or the identical state when nothing differs.
import type { KeyboardEvent } from "react";
import { useAppStore, useAppStoreApi } from "../../store";
import { Identical } from "./Identical";
import { Inputs } from "./Inputs";
import { Result } from "./Result";
import { usePasteSide } from "./use-paste-side";
import "./compare.css";

export default function CompareMode() {
  const store = useAppStoreApi();
  const status = useAppStore((state) => state.compareStatus);
  usePasteSide(status.kind !== "done");
  const edit = () => store.getState().resetCompare();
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
      ) : status.result.summary.changed +
          status.result.summary.added +
          status.result.summary.removed ===
        0 ? (
        <Identical result={status.result} onEdit={edit} />
      ) : (
        <Result status={status} />
      )}
    </section>
  );
}
