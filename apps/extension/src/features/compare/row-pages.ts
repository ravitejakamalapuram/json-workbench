// Pages of rows read from the session worker: 200 rows a page, the 50 most
// recently used kept per layout version, so the page never holds the result.
import { useCallback, useMemo, useReducer } from "react";
import { LIMITS } from "../../platform/types";
import type { CompareSession } from "../../store/compare";
import type { CompareRow, Layout } from "./rows";

const PAGE = LIMITS.pageSize;
const KEEP = 50;

export type RowPages = {
  /** The row, or undefined while its page loads. */
  rowAt(index: number): CompareRow | undefined;
  /** For VirtualList: loads the pages that hold the mounted rows. */
  onRangeChange(start: number, end: number): void;
};

export function useRowPages(
  session: CompareSession,
  layout: Layout,
  version: number,
): RowPages {
  // A new layout version starts an empty cache, and a new loader, so VirtualList asks again.
  const pages = useMemo(
    () => new Map<number, readonly CompareRow[] | null>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the keys are what makes it new
    [session, layout, version],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  const load = useCallback(
    (page: number) => {
      if (pages.has(page)) {
        // Most recently used last, so the oldest is evicted first.
        const rows = pages.get(page)!;
        pages.delete(page);
        pages.set(page, rows);
        return;
      }
      pages.set(page, null);
      session.rows(layout, page * PAGE, PAGE).then(
        (rows) => {
          pages.set(page, rows);
          while (pages.size > KEEP) pages.delete(pages.keys().next().value!);
          redraw();
        },
        () => pages.delete(page),
      );
    },
    [pages, session, layout],
  );

  const onRangeChange = useCallback(
    (start: number, end: number) => {
      for (let page = Math.floor(start / PAGE); page * PAGE < end; page += 1)
        load(page);
    },
    [load],
  );

  return {
    rowAt: (index) => pages.get(Math.floor(index / PAGE))?.[index % PAGE],
    onRangeChange,
  };
}
