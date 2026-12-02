// A document's whole text, read-only, in the same virtualized rows as Raw's
// large-file pager: a worker counts the lines and reads only those on screen,
// so a 5 MB file scrolls end to end without its text ever being on this
// thread. Long lines break into continued rows, so nothing is clipped.
import { useCallback, useState, type CSSProperties } from "react";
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
  const { show } = pager;
  const [first, setFirst] = useState(0);
  const onRange = useCallback(
    (start: number, end: number) => {
      setFirst(start);
      show(start, end);
    },
    [show],
  );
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
        onRangeChange={onRange}
        renderRow={(at) => (
          <PagerRow
            index={at}
            row={pager.row(at)}
            // One row in the tab order, so the keyboard can reach the list and scroll it.
            stop={at === first}
            active={false}
            error={false}
            onSelect={() => undefined}
          />
        )}
      />
    </div>
  );
}
