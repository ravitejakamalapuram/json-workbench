// A document's whole text, read-only, in the same virtualized rows as Raw's
// large-file pager: a worker counts the lines and reads only those on screen,
// so a 5 MB file scrolls end to end without its text ever being on this
// thread. Long lines break into continued rows, so nothing is clipped.
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { VirtualList } from "../VirtualList";
import { PagerRow } from "./PagerRow";
import { pagerKey, usePager } from "./use-pager";

type DocTextProps = {
  readonly source: Blob;
  /** The list's accessible name, such as "Left document text". */
  readonly label: string;
  /** Grow with the text up to this many rows, then scroll; without it the list fills its box. */
  readonly maxRows?: number;
  /** Break long lines at the box's width, so a narrow box needs no sideways scroll. */
  readonly wrap?: boolean;
};

export function DocText(props: DocTextProps) {
  const box = useRef<HTMLDivElement>(null);
  // null until measured; undefined is the pager's own row width.
  const [rowBytes, setRowBytes] = useState<number | undefined | null>(
    props.wrap ? null : undefined,
  );
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      // A hidden row of the same CSS: its gutter, the text's padding and ten characters.
      const [number, pad, ten] = element.firstElementChild!.children;
      const chars = Math.floor(
        (element.clientWidth -
          (number as HTMLElement).offsetWidth -
          (pad as HTMLElement).offsetWidth) /
          (ten!.getBoundingClientRect().width / 10),
      );
      // Three characters spare for the list's scrollbar. Bytes per row: a
      // wide character only makes its row shorter.
      setRowBytes(chars > 3 ? Math.max(8, chars - 3) : undefined);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const body = (
    <DocTextBody
      key={`${pagerKey(props.source)}:${rowBytes}`}
      {...props}
      rowBytes={rowBytes ?? undefined}
    />
  );
  if (!props.wrap) return body;
  return (
    <div ref={box} className="doc-text-wrap">
      <div className="pager-row doc-text-probe" aria-hidden="true">
        <span className="pager-number" />
        <span className="pager-text" />
        <span>0000000000</span>
      </div>
      {rowBytes !== null && body}
    </div>
  );
}

function DocTextBody({
  source,
  label,
  maxRows,
  rowBytes,
}: DocTextProps & { readonly rowBytes?: number | undefined }) {
  const pager = usePager(source, rowBytes);
  if (pager.failure)
    return <p className="pager-message">{pager.failure.message}</p>;
  return (
    <div
      className="doc-text"
      data-testid="doc-text"
      data-fit={maxRows ? "" : undefined}
      style={
        {
          "--digits": String(pager.lines).length,
          ...(maxRows && {
            "--fit-rows": Math.max(1, Math.min(pager.rows, maxRows)),
          }),
        } as CSSProperties
      }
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
