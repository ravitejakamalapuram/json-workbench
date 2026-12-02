// A document's whole text, read-only, in the same virtualized rows as Raw's
// large-file pager: a worker counts the lines and reads only those on screen,
// so a 5 MB file scrolls end to end without its text ever being on this
// thread. Long lines break into continued rows, so nothing is clipped.
import type { CSSProperties } from "react";
import { VirtualList } from "../VirtualList";
import { PagerRow } from "./PagerRow";
import { pagerKey, usePager } from "./use-pager";

type DocTextProps = {
  readonly source: Blob;
  /** The list's accessible name, such as "Left document text". */
  readonly label: string;
};

export function DocText({ source, label }: DocTextProps) {
  return <DocTextBody key={pagerKey(source)} source={source} label={label} />;
}

function DocTextBody({ source, label }: DocTextProps) {
  const pager = usePager(source);
  if (pager.failure)
    return <p className="pager-message">{pager.failure.message}</p>;
  return (
    <div
      className="doc-text"
      data-testid="doc-text"
      style={{ "--digits": String(pager.lines).length } as CSSProperties}
    >
      {pager.rows === 0 && <p className="pager-message">Reading…</p>}
      <VirtualList
        role="list"
        aria-label={label}
        count={pager.rows}
        // The scroller is the one tab stop; rows come and go as it scrolls,
        // so focus on a row would be lost the moment it unmounted.
        focusable
        onRangeChange={pager.show}
        renderRow={(at) => (
          <PagerRow
            index={at}
            row={pager.row(at)}
            stop={false}
            active={false}
            error={false}
          />
        )}
      />
    </div>
  );
}
