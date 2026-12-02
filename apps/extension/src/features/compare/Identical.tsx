// No differences (c3), shown over the inputs rather than as its own page:
// what was compared, so "no differences" can be trusted, and why a text diff
// might still disagree. Editing either side clears it.
import type { RunResult } from "./rows";

function why({ keyOrderDiffers, textDiffers }: RunResult): string {
  if (textDiffers === null)
    return keyOrderDiffers
      ? "Key order differs, and that never counts as a change."
      : "Only the selected values were compared, not their text.";
  if (!textDiffers) return "The two texts are the same, byte for byte.";
  if (keyOrderDiffers)
    return "Key order and formatting differ, and those never count as changes.";
  return "Formatting differs (whitespace or escapes), and that never counts as a change.";
}

export function IdenticalNote({ result }: { readonly result: RunResult }) {
  const values = result.values.left;
  return (
    <div className="compare-identical" data-testid="compare-summary">
      <span className="compare-pill" data-kind="same">
        <span aria-hidden="true">=</span> No differences
      </span>
      <p className="compare-identical-title" role="status">
        The two documents have the same {values.toLocaleString("en-US")} value
        {values === 1 ? "" : "s"}.
      </p>
      <p className="muted">{why(result)}</p>
    </div>
  );
}
