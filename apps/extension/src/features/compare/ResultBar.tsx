// The bar over the result (c2, c6): the counts with their marks, Only
// changes, Change k of N with previous and next, and the result's actions.
import { Button } from "../../app/ui/Button";
import { IS_MAC } from "../../app/actions";
import { shortcutLabel } from "../../app/ui/Kbd";
import type { DiffSummary } from "../../store/compare";
import { MARKS } from "./speak";
import type { ResultNav } from "./use-result";

type ResultBarProps = {
  readonly summary: DiffSummary;
  readonly nav: ResultNav;
  readonly narrow: boolean;
  readonly onEdit: () => void;
  readonly onSwap: () => void;
  readonly onCopyPatch: () => void;
};

const KINDS = ["changed", "added", "removed"] as const;

export function ResultBar({
  summary,
  nav,
  narrow,
  onEdit,
  onSwap,
  onCopyPatch,
}: ResultBarProps) {
  const { change, total } = nav;
  return (
    <div className="compare-bar" data-testid="compare-summary">
      <ul className="compare-pills" aria-label="Summary">
        {KINDS.map((kind) => (
          <li key={kind} className="compare-pill" data-kind={kind}>
            <span aria-hidden="true">{MARKS[kind]}</span>
            {narrow ? (
              <>
                {summary[kind]}
                <span className="visually-hidden"> {kind}</span>
              </>
            ) : (
              ` ${summary[kind]} ${kind}`
            )}
          </li>
        ))}
      </ul>
      {!narrow && (
        <Button
          className="compare-chip"
          aria-pressed={nav.onlyChanges}
          title={shortcutLabel("Alt+O", IS_MAC)}
          onClick={() => nav.setOnlyChanges(!nav.onlyChanges)}
        >
          Only changes
        </Button>
      )}
      <span className="compare-spacer" />
      <span className="muted compare-position">
        {change === null
          ? `${total} change${total === 1 ? "" : "s"}`
          : narrow
            ? `${change + 1} of ${total}`
            : `Change ${change + 1} of ${total}`}
      </span>
      <Button
        aria-label="Previous change"
        title={shortcutLabel("Alt+ArrowUp", IS_MAC)}
        disabled={change === 0}
        onClick={() => nav.step(-1)}
      >
        <span aria-hidden="true">↑</span>
      </Button>
      <Button
        aria-label="Next change"
        title={shortcutLabel("Alt+ArrowDown", IS_MAC)}
        disabled={change === total - 1}
        onClick={() => nav.step(1)}
      >
        <span aria-hidden="true">↓</span>
      </Button>
      <Button onClick={onEdit}>Edit inputs</Button>
      <Button onClick={onSwap}>Swap</Button>
      <Button onClick={onCopyPatch}>Copy as JSON Patch</Button>
    </div>
  );
}
