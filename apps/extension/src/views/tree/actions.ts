// The tree's registry actions. Each acts on the mounted tree, so none has a
// `run`: TreeView binds them with useActionHandler, and while no tree is
// mounted they are unavailable (Mod+F then falls through to the browser).
import type { Action } from "../../platform/types";
import { hasMatches, hasResults } from "./search";

export const TREE_ACTIONS = {
  search: "tree.search",
  expandAll: "tree.expandAll",
  collapseAll: "tree.collapseAll",
  nextMatch: "tree.nextMatch",
  previousMatch: "tree.previousMatch",
  jsonPath: "tree.jsonPath",
  onlyMatches: "tree.onlyMatches",
  copyResults: "tree.copyResults",
  jsonPathReference: "tree.jsonPathReference",
} as const;

export const treeActions: readonly Action[] = [
  {
    id: TREE_ACTIONS.search,
    label: "Search in tree",
    shortcut: "Mod+F",
    placement: ["palette"],
  },
  {
    id: TREE_ACTIONS.expandAll,
    label: "Expand all",
    shortcut: "Mod+Shift+E",
    placement: ["palette"],
  },
  {
    id: TREE_ACTIONS.collapseAll,
    label: "Collapse all",
    placement: ["palette"],
  },
  // Alt+Up and Alt+Down, not Alt+Left and Alt+Right: on macOS Option+Left and
  // Option+Right move the caret by word in the search box, and Alt shortcuts
  // fire from text fields.
  {
    id: TREE_ACTIONS.nextMatch,
    label: "Next match",
    shortcut: "Alt+ArrowDown",
    placement: ["palette"],
    when: hasMatches,
  },
  {
    id: TREE_ACTIONS.previousMatch,
    label: "Previous match",
    shortcut: "Alt+ArrowUp",
    placement: ["palette"],
    when: hasMatches,
  },
  // Alt and a letter, read from event.code: the mockup's Alt+4 is a mode
  // switch and Alt+$ is Option+Shift+4, which macOS reads as "›". Mod+Shift+C
  // is Chrome's inspect-element shortcut. In a macOS text field Option types
  // a character instead (yieldsToMacOption), so there the buttons and the
  // palette are the way. Both toggles say so: the palette shows no state.
  {
    id: TREE_ACTIONS.jsonPath,
    label: "Turn JSONPath query on or off",
    shortcut: "Alt+J",
    yieldsToMacOption: true,
    placement: ["palette"],
  },
  {
    id: TREE_ACTIONS.onlyMatches,
    label: "Turn Only matches on or off",
    shortcut: "Alt+O",
    yieldsToMacOption: true,
    placement: ["palette"],
  },
  {
    id: TREE_ACTIONS.copyResults,
    label: "Copy query results",
    shortcut: "Alt+Shift+C",
    yieldsToMacOption: true,
    placement: ["palette"],
    when: hasResults,
  },
  // No shortcut: "?" and F1 type or are taken in a text field, and every
  // free Alt letter types a character in a macOS one.
  {
    id: TREE_ACTIONS.jsonPathReference,
    label: "JSONPath reference",
    placement: ["palette"],
  },
];
