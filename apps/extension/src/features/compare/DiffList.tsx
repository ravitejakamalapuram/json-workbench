// The side-by-side list (c2): one VirtualList whose rows each draw a left and
// a right cell. The arrow keys follow the tree's rules; Escape goes back to
// the inputs.
import { useEffect, useRef, type KeyboardEvent } from "react";
import { VirtualList, type VirtualListHandle } from "../../app/ui/VirtualList";
import { SplitRowView } from "./SplitRow";
import type { SplitRow } from "./rows";
import type { ResultNav } from "./use-result";

type DiffListProps = {
  readonly nav: ResultNav;
  readonly onEscape: () => void;
};

const PAGE_ROWS = 10;

/** Opening a row: a container or a fold that is closed. */
const closedHeader = (row: SplitRow | undefined) =>
  (row?.kind === "nested" || row?.kind === "fold") && !row.open;
const openHeader = (row: SplitRow | undefined) =>
  (row?.kind === "nested" || row?.kind === "fold") && row.open;

export function DiffList({ nav, onEscape }: DiffListProps) {
  const list = useRef<VirtualListHandle>(null);
  const focused = useRef<HTMLDivElement>(null);
  const { pages, row: activeRow, counts } = nav;
  const rowAt = (index: number) => pages.rowAt(index) as SplitRow | undefined;

  // Scroll the active row in and focus it when a key or a step asked for it.
  useEffect(() => {
    if (nav.focus === 0) return;
    list.current?.scrollToIndex(activeRow);
    requestAnimationFrame(() =>
      focused.current?.focus({ preventScroll: true }),
    );
  }, [nav.focus, activeRow]);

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
      case "Escape":
        if (event.defaultPrevented) return;
        event.preventDefault();
        onEscape();
    }
  }

  return (
    <div
      className="compare-list"
      data-testid="compare-rows"
      onKeyDown={onKeyDown}
    >
      <VirtualList
        ref={list}
        count={counts.split}
        role="tree"
        aria-label="Differences, left and right"
        onRangeChange={pages.onRangeChange}
        renderRow={(index) => (
          <SplitRowView
            row={rowAt(index)}
            active={index === activeRow}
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
