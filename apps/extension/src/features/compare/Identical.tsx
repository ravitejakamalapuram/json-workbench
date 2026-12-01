// No differences (c3): what was compared, so "no differences" can be trusted,
// and why a text diff might still disagree.
import { Button } from "../../app/ui/Button";
import type { RunResult } from "./rows";

function why({ keyOrderDiffers, textDiffers }: RunResult): string {
  if (!textDiffers) return "The two texts are the same, byte for byte.";
  if (keyOrderDiffers)
    return "Key order and formatting differ, and those never count as changes.";
  return "Formatting differs (whitespace or escapes), and that never counts as a change.";
}

export function Identical({
  result,
  onEdit,
}: {
  readonly result: RunResult;
  readonly onEdit: () => void;
}) {
  const values = result.values.left;
  return (
    <div className="compare-result">
      <div className="compare-bar" data-testid="compare-summary">
        <span className="compare-pill" data-kind="same">
          <span aria-hidden="true">=</span> No differences
        </span>
        <span className="compare-spacer" />
        <Button onClick={onEdit}>Edit inputs</Button>
      </div>
      <div className="compare-identical">
        <p className="compare-identical-title" role="status">
          The two documents have the same {values.toLocaleString("en-US")} value
          {values === 1 ? "" : "s"}.
        </p>
        <p className="muted">{why(result)}</p>
        <Button onClick={onEdit}>Edit inputs</Button>
      </div>
      <footer className="compare-status">0 changes</footer>
    </div>
  );
}
