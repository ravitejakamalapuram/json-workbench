// What the result page keeps across a mode switch (TARGET.md 3.4: an item
// shares state through a module-local store in its own directory): the active
// row, Only changes and the row counts of the session it belongs to. Rows
// themselves stay in the worker.
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { CompareSession } from "../../store/compare";
import type { Layout, RowCounts } from "./rows";

export type CompareView = {
  /** The session these belong to; a new one starts from the first change. */
  readonly session: CompareSession | null;
  readonly counts: RowCounts;
  /** The active row in each layout. */
  readonly row: Readonly<Record<Layout, number>>;
  /** The change of the active row, when it is one; carried over when the layout flips. */
  readonly change: number | null;
  readonly onlyChanges: boolean;
  /** Bumped when the active row should take focus once drawn. */
  readonly focus: number;
  /** The polite live region: "Change 2 of 5", "Patch copied." */
  readonly announce: string;
};

export const INITIAL: CompareView = {
  session: null,
  counts: { split: 0, unified: 0, version: 0 },
  row: { split: 0, unified: 0 },
  change: null,
  onlyChanges: true,
  focus: 0,
  announce: "",
};

export const compareView = createStore<CompareView>(() => INITIAL);

export function useCompareView<T>(select: (state: CompareView) => T): T {
  return useStore(compareView, select);
}
