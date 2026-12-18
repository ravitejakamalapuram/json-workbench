// The details of the active change (c2): its path, both values and the copy
// actions. Each value is whole, in the shared pager rows, so a long one
// scrolls instead of being cut. In the narrow layout the cards are one line
// each, so the bar under the list shows the active change's values too.
import { useEffect, useState } from "react";
import { Button } from "../../app/ui/Button";
import { DocText } from "../../app/ui/pager/DocText";
import type { CompareSession } from "../../store/compare";
import type { ChangeDetail } from "./rows";

/** Rows shown before a value scrolls: the details column has room for more than the bar under the narrow list. */
const WIDE = 10;
const COMPACT = 3;
const SIDES = ["left", "right"] as const;
const STEP_MS = 80;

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

/** One side's whole value; the worker writes it, the pager reads only the rows on screen. */
function SideValue({
  session,
  change,
  side,
  rows,
}: {
  readonly session: CompareSession;
  readonly change: number;
  readonly side: "left" | "right";
  readonly rows: number;
}) {
  // The value's text, or why it could not be read.
  const [text, setText] = useState<Blob | string>("");
  useEffect(() => {
    let live = true;
    // A beat first: keys held down step past changes that never ask the
    // worker to write their values.
    const wait = setTimeout(
      () =>
        session.valueText(change, side).then(
          (blob) => live && setText(blob),
          (error: Error) =>
            live && setText(error.message || "This value could not be read."),
        ),
      STEP_MS,
    );
    return () => {
      live = false;
      clearTimeout(wait);
    };
  }, [session, change, side]);
  return (
    <figure className="compare-value-block" data-side={side}>
      {typeof text === "string" ? (
        text && <p className="compare-error">{text}</p>
      ) : (
        <DocText
          source={text}
          label={`${side === "left" ? "Left" : "Right"} value`}
          maxRows={rows}
          wrap
        />
      )}
      <figcaption className="muted">{side}</figcaption>
    </figure>
  );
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

  const values = (rows: number) =>
    shown &&
    SIDES.map(
      (side) =>
        shown[side] && (
          <SideValue
            // Per change, so the last change's value never shows under this one's path.
            key={`${shown.change}:${side}`}
            session={session}
            change={shown.change}
            side={side}
            rows={rows}
          />
        ),
    );

  if (compact)
    return (
      <div className="compare-detail-bar" data-testid="compare-details">
        {values(COMPACT)}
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
          {values(WIDE)}
          {actions}
          {note && <p className="muted compare-note">{note}</p>}
        </>
      )}
      {problem && <p className="compare-error">{problem}</p>}
    </aside>
  );
}
