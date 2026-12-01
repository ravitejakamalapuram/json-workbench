// The Compare mode (docs/design/compare.md): the inputs until a comparison is
// done, then the result, or the identical state when nothing differs.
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
  return (
    <section className="compare" aria-label="Compare">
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
