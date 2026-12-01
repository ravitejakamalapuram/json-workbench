// The side-by-side list (c2): one VirtualList whose rows each draw a left and
// a right cell. The arrow keys follow the tree's rules; Escape (back to the
// inputs) is handled by CompareMode for the whole page.
import type { KeyboardEvent } from "react";
import { VirtualList } from "../../app/ui/VirtualList";
import { SplitRowView } from "./SplitRow";
import type { SplitRow } from "./rows";
import { useListFocus } from "./use-list-focus";
import type { ResultNav } from "./use-result";

type DiffListProps = {
  readonly nav: ResultNav;
  /** The two documents, named over their columns. */
  readonly names: { readonly left: string; readonly right: string };
};

const PAGE_ROWS = 10;

/** Opening a row: a container or a fold that is closed. */
const closedHeader = (row: SplitRow | undefined) =>
  (row?.kind === "nested" || row?.kind === "fold") && !row.open;
const openHeader = (row: SplitRow | undefined) =>
  (row?.kind === "nested" || row?.kind === "fold") && row.open;

export function DiffList({ nav, names }: DiffListProps) {
  const { pages, row: activeRow, counts } = nav;
  const rowAt = (index: number) => pages.rowAt(index) as SplitRow | undefined;
  const { box, list, focused, onRange, stopAt } = useListFocus(nav);

  /** The nearest row above at a lower depth: a member's container or its run's header. */
  function parentOf(index: number): number | null {
    const row = rowAt(index);
    if (!row) return null;
    for (let at = index - 1; at >= 0; at -= 1) {
      const above = rowAt(at);
      if (!above) return null;
      if (
        above.depth < row.depth ||
        (row.kind === "same" &&
          above.kind === "fold" &&
          above.depth === row.depth)
      )
        return at;
    }
    return null;
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const row = rowAt(activeRow);
    const go = (target: number) => {
      event.preventDefault();
      nav.moveTo(target);
    };
    switch (event.key) {
      case "ArrowDown":
        return go(activeRow + 1);
      case "ArrowUp":
        return go(activeRow - 1);
      case "PageDown":
        return go(activeRow + PAGE_ROWS);
      case "PageUp":
        return go(activeRow - PAGE_ROWS);
      case "Home":
        return go(0);
      case "End":
        return go(counts.split - 1);
      case "ArrowRight":
        event.preventDefault();
        if (closedHeader(row)) nav.setFold(row!, true);
        else if (openHeader(row)) nav.moveTo(activeRow + 1);
        return;
      case "ArrowLeft": {
        event.preventDefault();
        if (openHeader(row)) return nav.setFold(row!, false);
        const parent = parentOf(activeRow);
        if (parent !== null) nav.moveTo(parent);
        return;
      }
      case "Enter":
      case " ":
        if (row?.kind === "nested" || row?.kind === "fold") {
          event.preventDefault();
          nav.setFold(row, !row.open);
        }
        return;
    }
  }

  return (
    <div
      ref={box}
      className="compare-list"
      data-testid="compare-rows"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <VirtualList
        ref={list}
        count={counts.split}
        role="tree"
        aria-label={`Differences, ${names.left} on the left, ${names.right} on the right`}
        header={
          <div className="compare-heads" aria-hidden="true">
            <span className="compare-head">{names.left}</span>
            <span className="compare-head">{names.right}</span>
          </div>
        }
        onRangeChange={onRange}
        renderRow={(index) => (
          <SplitRowView
            row={rowAt(index)}
            active={index === activeRow}
            tabStop={index === stopAt}
            focusRef={focused}
            onSelect={() => nav.moveTo(index, false)}
            onToggle={() => {
              const row = rowAt(index);
              if (row?.kind === "nested" || row?.kind === "fold")
                nav.setFold(row, !row.open);
            }}
          />
        )}
      />
    </div>
  );
}
