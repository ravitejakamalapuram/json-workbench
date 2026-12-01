// The details of the active change (c2): its path, both values and the copy
// actions. In the narrow layout the card is the detail, so only the actions
// show, under the list.
import { useEffect, useState } from "react";
import { Button } from "../../app/ui/Button";
import type { CompareSession } from "../../store/compare";
import type { ChangeDetail } from "./rows";

type ChangeDetailsProps = {
  readonly session: CompareSession;
  readonly change: number | null;
  readonly total: number;
  readonly compact: boolean;
  readonly say: (text: string) => void;
};

function noteText(detail: ChangeDetail): string | null {
  if (detail.note === "number-text")
    return `${detail.left?.text} vs ${detail.right?.text} counts as a change: the text differs, and numbers keep their exact text.`;
  if (detail.note === "type")
    return `The type changed: ${detail.leftType} to ${detail.rightType}.`;
  return null;
}

export function ChangeDetails({
  session,
  change,
  total,
  compact,
  say,
}: ChangeDetailsProps) {
  const [detail, setDetail] = useState<ChangeDetail | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    setProblem("");
    if (change === null) return setDetail(null);
    let live = true;
    session.detail(change).then(
      (answer) => live && setDetail(answer),
      () => live && setDetail(null),
    );
    return () => {
      live = false;
    };
  }, [session, change]);

  const shown = detail && detail.change === change ? detail : null;

  async function copy(read: () => Promise<string> | string, done: string) {
    try {
      await navigator.clipboard.writeText(await read());
      setProblem("");
      say(done);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  }

  const path = shown?.rightPath ?? shown?.leftPath ?? "";
  const actions = shown && (
    <div className="compare-detail-actions">
      <Button onClick={() => void copy(() => path, "Path copied.")}>
        Copy path
      </Button>
      <Button
        disabled={!shown.left}
        onClick={() =>
          void copy(
            () => session.value(shown.change, "left"),
            "Left value copied.",
          )
        }
      >
        Copy left
      </Button>
      <Button
        disabled={!shown.right}
        onClick={() =>
          void copy(
            () => session.value(shown.change, "right"),
            "Right value copied.",
          )
        }
      >
        Copy right
      </Button>
    </div>
  );

  if (compact)
    return (
      <div className="compare-detail-bar" data-testid="compare-details">
        {actions}
        {problem && <p className="compare-error">{problem}</p>}
      </div>
    );

  const moved =
    shown?.leftPath && shown.rightPath && shown.leftPath !== shown.rightPath;
  const note = shown && noteText(shown);
  return (
    <aside
      className="compare-details"
      data-testid="compare-details"
      aria-label="Change details"
    >
      {!shown ? (
        <p className="muted">Move to a change to see both values.</p>
      ) : (
        <>
          <p className="caption">
            Change {shown.change + 1} of {total} · {shown.kind}
          </p>
          {moved ? (
            <dl className="compare-paths">
              <dt>Left</dt>
              <dd className="mono">{shown.leftPath}</dd>
              <dt>Right</dt>
              <dd className="mono">{shown.rightPath}</dd>
            </dl>
          ) : (
            <p className="mono compare-path">{path}</p>
          )}
          {shown.left && (
            <figure className="compare-value-block" data-side="left">
              <pre className="mono">{shown.left.text}</pre>
              <figcaption className="muted">
                left{shown.left.cut ? " (cut; Copy left has it all)" : ""}
              </figcaption>
            </figure>
          )}
          {shown.right && (
            <figure className="compare-value-block" data-side="right">
              <pre className="mono">{shown.right.text}</pre>
              <figcaption className="muted">
                right{shown.right.cut ? " (cut; Copy right has it all)" : ""}
              </figcaption>
            </figure>
          )}
          {actions}
          {note && <p className="muted compare-note">{note}</p>}
        </>
      )}
      {problem && <p className="compare-error">{problem}</p>}
    </aside>
  );
}
