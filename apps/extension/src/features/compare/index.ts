// Compare: a side-by-side semantic diff (docs/design/compare.md). The names
// exported here are the ones app/registry.ts imports; this file is in the
// entry chunk, so it holds only the mode and its actions.
import { lazy } from "react";
import type { Action, ModePlugin } from "../../platform/types";
import { COMPARE_ACTIONS } from "./action-ids";

export { COMPARE_ACTIONS };

// Only compare.open and compare.swap act on the store; the rest act on the
// mounted page, which binds them with useActionHandler, so they are
// unavailable (and their keys free) everywhere else. That is also why
// Alt+ArrowUp, Alt+ArrowDown and Alt+O can be the tree's keys too: the
// workspace mounts either the tree or a mode, never both.
export const compareActions: readonly Action[] = [
  {
    id: COMPARE_ACTIONS.open,
    label: "Compare with…",
    placement: ["palette", "toolbar"],
    when: ({ doc, state }) => doc !== undefined && state.mode !== "compare",
    run: ({ doc, state }) => {
      if (!doc) return;
      state.resetCompare();
      state.setCompareSide("left", { kind: "doc", docId: doc.id, pointer: "" });
      state.setMode("compare");
    },
  },
  {
    id: COMPARE_ACTIONS.run,
    label: "Compare",
    shortcut: "Mod+Enter",
    placement: ["palette"],
  },
  {
    id: COMPARE_ACTIONS.nextChange,
    label: "Next change",
    shortcut: "Alt+ArrowDown",
    placement: ["palette"],
  },
  {
    id: COMPARE_ACTIONS.previousChange,
    label: "Previous change",
    shortcut: "Alt+ArrowUp",
    placement: ["palette"],
  },
  {
    id: COMPARE_ACTIONS.onlyChanges,
    label: "Turn Only changes on or off",
    shortcut: "Alt+O",
    placement: ["palette"],
  },
  {
    id: COMPARE_ACTIONS.editInputs,
    label: "Edit inputs",
    placement: ["palette"],
    // From the result and the identical state alike, so it is the store's.
    when: ({ state }) =>
      state.mode === "compare" && state.compareStatus.kind === "done",
    run: ({ state }) => state.resetCompare(),
  },
  {
    id: COMPARE_ACTIONS.swap,
    label: "Swap sides",
    placement: ["palette"],
    when: ({ state }) =>
      state.mode === "compare" && state.compareStatus.kind !== "running",
    run: ({ state }) => state.swapCompareSides(),
  },
  {
    id: COMPARE_ACTIONS.copyPatch,
    label: "Copy as JSON Patch",
    placement: ["palette"],
  },
];

export const compareMode: ModePlugin = {
  id: "compare",
  label: "Compare",
  // Its own two input boxes are the empty state: each side opens, takes a
  // drop or paste, or tries a sample, with or without a document open.
  needsDocument: false,
  Component: lazy(() => import("./CompareMode")),
  actions: compareActions,
};
