import type { ReactNode } from "react";
import "./pager.css";
import type { PagerRow as Row } from "./pager-ops";

/** A find match in the row's text, in characters. */
export type Mark = {
  readonly from: number;
  readonly to: number;
  readonly current: boolean;
};

/** The text with its matches in <mark>; still text nodes, never markup from the document. */
function withMarks(text: string, marks: readonly Mark[]): ReactNode {
  if (!marks.length) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.from > at) parts.push(text.slice(at, mark.from));
    parts.push(
      <mark
        key={mark.from}
        className="find-match"
        data-current={mark.current || undefined}
      >
        {text.slice(mark.from, mark.to)}
      </mark>,
    );
    at = mark.to;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

type PagerRowProps = {
  readonly index: number;
  /** Undefined while its rows are being read. */
  readonly row: Row | undefined;
  /** The one row in the tab order. */
  readonly stop: boolean;
  readonly active: boolean;
  readonly error: boolean;
  readonly marks?: readonly Mark[];
  /** Without it the row takes no focus and no clicks: the list scrolls as a whole (DocText). */
  readonly onSelect?: (index: number) => void;
};

/**
 * One 28 px row: a line number in the gutter, and the line as text. A piece of
 * a long line has no number. The document's text is a React text node, never markup.
 */
export function PagerRow({
  index,
  row,
  stop,
  active,
  error,
  marks = [],
  onSelect,
}: PagerRowProps) {
  return (
    <div
      role="listitem"
      className="pager-row"
      data-testid="pager-row"
      data-row={index}
      data-active={active || undefined}
      data-error={error || undefined}
      // The tint and the wavy underline are visual; this is what a screen reader hears.
      aria-description={error ? "Syntax error" : undefined}
      tabIndex={onSelect ? (stop ? 0 : -1) : undefined}
      onClick={onSelect && (() => onSelect(index))}
    >
      <span className="pager-number">
        {row && !row.continued ? row.line : ""}
      </span>
      <span className="pager-text">
        {row ? withMarks(row.text, marks) : "…"}
      </span>
    </div>
  );
}
