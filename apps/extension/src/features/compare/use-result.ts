// The result's navigation: the active row, Change k of N, folds and Only
// changes, all answered by the session worker and kept in view-state.ts so
// they survive a mode switch. Both layouts share one change ordinal.
import { useCallback, useEffect, useRef } from "react";
import type { CompareSession } from "../../store/compare";
import { useRowPages, type RowPages } from "./row-pages";
import type { CompareRow, Layout, RowCounts, RunResult } from "./rows";
import { compareView, INITIAL, useCompareView } from "./view-state";

export type ResultNav = {
  readonly pages: RowPages;
  readonly counts: RowCounts;
  readonly row: number;
  readonly active: CompareRow | undefined;
  /** The change of the active row, or null when it is not one. */
  readonly change: number | null;
  readonly total: number;
  readonly onlyChanges: boolean;
  readonly focus: number;
  readonly announce: string;
  moveTo(row: number, focus?: boolean): void;
  goToChange(change: number): void;
  step(direction: 1 | -1): void;
  setFold(row: CompareRow, open: boolean): void;
  setOnlyChanges(on: boolean): void;
  say(text: string): void;
};

const changeOf = (row: CompareRow | undefined) =>
  row && "change" in row ? row.change : null;

export function useResult(
  session: CompareSession,
  result: RunResult,
  layout: Layout,
): ResultNav {
  const view = useCompareView((state) => state);
  const mine = view.session === session;
  const counts = mine ? view.counts : result.rows;
  const pages = useRowPages(session, layout, counts.version);
  const row = mine ? view.row[layout] : 0;
  const active = pages.rowAt(row);
  const { summary } = result;
  const total = summary.changed + summary.added + summary.removed;

  const settle = useCallback(
    (
      moved: RowCounts & { row: number },
      change: number | null,
      focus: boolean,
    ) => {
      const state = compareView.getState();
      compareView.setState({
        counts: {
          split: moved.split,
          unified: moved.unified,
          version: moved.version,
        },
        row: { ...state.row, [layout]: moved.row },
        change: change ?? state.change,
        focus: focus ? state.focus + 1 : state.focus,
      });
    },
    [layout],
  );

  // The change the last step is heading for until the worker answers: a held
  // Alt+Down repeats faster than that, and each press must count from it,
  // not from the row still on screen.
  const target = useRef<number | null>(null);

  const goToChange = useCallback(
    (change: number) => {
      target.current = change;
      void session
        .locate(change, layout)
        .then((moved) => {
          if (compareView.getState().session !== session) return;
          settle(moved, change, true);
          compareView.setState({
            announce: `Change ${change + 1} of ${total}`,
          });
        })
        .finally(() => {
          if (target.current === change) target.current = null;
        });
    },
    [session, layout, settle, total],
  );

  // A new session starts on its first change, with Only changes on, and
  // takes focus: the inputs that had it are gone. The change is set before
  // the worker answers, so a layout flip in between (the first render is
  // unmeasured, so unified) locates it in the new layout too.
  useEffect(() => {
    if (compareView.getState().session === session) return;
    compareView.setState({
      ...INITIAL,
      session,
      counts: result.rows,
      change: total > 0 ? 0 : null,
    });
    if (total > 0)
      void session.locate(0, layout).then((moved) => {
        if (compareView.getState().session === session) settle(moved, 0, true);
      });
    // The layout is read once here; flips are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  // The active change carries over when the layout flips.
  useEffect(() => {
    const { session: owner, change } = compareView.getState();
    if (owner === session && change !== null)
      void session
        .locate(change, layout)
        .then((moved) => settle(moved, change, false));
  }, [session, layout, settle]);

  // Remember the change of the active row once its page has arrived.
  const activeChange = changeOf(active);
  useEffect(() => {
    if (
      mine &&
      activeChange !== null &&
      compareView.getState().change !== activeChange
    )
      compareView.setState({ change: activeChange });
  }, [mine, activeChange]);

  const moveTo = useCallback(
    (target: number, focus = true) => {
      const state = compareView.getState();
      const rows =
        layout === "split" ? state.counts.split : state.counts.unified;
      const next = Math.max(0, Math.min(rows - 1, target));
      compareView.setState({
        row: { ...state.row, [layout]: next },
        focus: focus ? state.focus + 1 : state.focus,
      });
    },
    [layout],
  );

  const step = useCallback(
    (direction: 1 | -1) => {
      const current = target.current ?? changeOf(active);
      if (current !== null) {
        const next = current + direction;
        if (next >= 0 && next < total) goToChange(next);
        return;
      }
      void session.step(layout, row, direction).then((next) => {
        if (next !== null) goToChange(next);
      });
    },
    [active, total, goToChange, session, layout, row],
  );

  const setFold = useCallback(
    (target: CompareRow, open: boolean) => {
      if (!("id" in target)) return;
      void session
        .setFold(target.id, open)
        .then((moved) => settle(moved, null, true));
    },
    [session, settle],
  );

  const setOnlyChanges = useCallback(
    (on: boolean) => {
      const keep = active && "id" in active ? active.id : null;
      void session.setOnlyChanges(on, keep).then((moved) => {
        settle(moved, null, false);
        compareView.setState({ onlyChanges: on });
      });
    },
    [session, active, settle],
  );

  const say = useCallback(
    (text: string) => compareView.setState({ announce: text }),
    [],
  );

  return {
    pages,
    counts,
    row,
    active,
    // While the active row's page loads, the remembered change keeps the bar and details.
    change: active === undefined && mine ? view.change : changeOf(active),
    total,
    onlyChanges: mine ? view.onlyChanges : true,
    focus: view.focus,
    announce: mine ? view.announce : "",
    moveTo,
    goToChange,
    step,
    setFold,
    setOnlyChanges,
    say,
  };
}
