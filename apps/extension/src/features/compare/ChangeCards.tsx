// The narrow layout (c6): one card per change, the path over the old and new
// value. A card is two or three 28 px rows drawn as one box, so VirtualList
// is used unchanged; the path row is the focusable item and reads the card.
import type { KeyboardEvent } from "react";
import { VirtualList } from "../../app/ui/VirtualList";
import type { UnifiedRow } from "./rows";
import { MARKS } from "./speak";
import { useListFocus } from "./use-list-focus";
import type { ResultNav } from "./use-result";

type ChangeCardsProps = {
  readonly nav: ResultNav;
};

const MOST = 80;
const spoken = (text: string) => {
  const bare = text.replace(/^"/, "").replace(/"$/, "");
  return bare.length > MOST ? `${bare.slice(0, MOST)}…` : bare;
};

export function ChangeCards({ nav }: ChangeCardsProps) {
  const { pages, row: activeRow, counts } = nav;
  const rowAt = (index: number) => pages.rowAt(index) as UnifiedRow | undefined;
  const activeChange = rowAt(activeRow)?.change;
  // Only a card's path row is focusable.
  const { box, list, focused, onRange, stopAt } = useListFocus(
    nav,
    (index) => rowAt(index)?.kind === "path",
  );

  /** "changed, $.status, paid to refunded", from the card's rows. */
  function label(
    index: number,
    row: Extract<UnifiedRow, { kind: "path" }>,
  ): string {
    const values: string[] = [];
    const types: string[] = [];
    for (let at = index + 1; at <= index + 2; at += 1) {
      const line = rowAt(at);
      if (!line || line.kind === "path") break;
      values.push(spoken(line.text));
      types.push(line.type);
      if (line.last) break;
    }
    // The value lines are hidden, so two scalars of different types say so ("79" to 79).
    const [from, to] = types;
    const typed =
      to && from !== to && !types.some((t) => t === "object" || t === "array")
        ? `, ${from} to ${to}`
        : "";
    return `${row.of}, ${row.path}, ${values.join(" to ")}${typed}`;
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      // step counts from a change still on its way, so no press is lost.
      nav.step(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      nav.goToChange(event.key === "Home" ? 0 : nav.total - 1);
    }
  }

  return (
    <div
      ref={box}
      className="compare-list"
      data-testid="compare-cards"
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <VirtualList
        ref={list}
        count={counts.unified}
        role="list"
        aria-label="Changes"
        onRangeChange={onRange}
        renderRow={(index) => {
          const row = rowAt(index);
          if (!row) return <div className="compare-card-line muted">…</div>;
          const current = row.change === activeChange;
          if (row.kind === "path") {
            const active = index === activeRow;
            return (
              <div
                role="listitem"
                className="compare-card-line compare-card-path"
                data-active={current ? "" : undefined}
                tabIndex={index === stopAt ? 0 : -1}
                ref={active ? focused : undefined}
                aria-label={label(index, row)}
                onClick={() => nav.moveTo(index, false)}
                onFocus={active ? undefined : () => nav.moveTo(index, false)}
              >
                <span className="compare-card-text mono">{row.path}</span>
                <span className="compare-pill" data-kind={row.of}>
                  {row.of}
                </span>
              </div>
            );
          }
          return (
            <div
              aria-hidden="true"
              className="compare-card-line"
              data-side={row.kind}
              data-last={row.last ? "" : undefined}
              data-active={current ? "" : undefined}
            >
              <span className="compare-mark">
                {row.kind === "left" ? MARKS.removed : MARKS.added}
              </span>
              <span className="compare-card-text mono">{row.text}</span>
            </div>
          );
        }}
      />
    </div>
  );
}
