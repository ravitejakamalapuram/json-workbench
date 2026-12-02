// Raw's registry actions. They act on the mounted editor through rawState, so
// they have a `run` and are not bound with useActionHandler: the shell lists
// toolbar actions while it renders, before the lazy view has mounted and
// after it has gone, and a binding would show Format late and keep it in the tree.
import type { Action, ActionContext } from "../../platform/types";
import { isPaged } from "./paged";
import { rawState } from "./raw-state";

/**
 * Only a valid JSON text can be rewritten: JSONL is one value per line, YAML
 * is shown read-only, and a document the pager shows is not edited at all.
 * Each edit sends a valid document through
 * "indexing" again; it keeps its buttons then, or the toolbar would jump
 * twice per pause in typing.
 */
const rewritable = ({ state, doc }: ActionContext) => {
  if (state.view !== "raw" || doc?.format !== "json" || isPaged(doc))
    return false;
  const { kind } = doc.status;
  return (
    kind === "ready" ||
    (kind === "indexing" && rawState.getState().validDoc === doc.id)
  );
};

const controls = () => rawState.getState().controls;

/** The pager is mounted: it registers goToLine in its controls, and the editor does not (it has CodeMirror's own Mod+G, find next). */
const pagerShows = () => controls()?.goToLine !== undefined;

export const rawActions: readonly Action[] = [
  {
    id: "raw.format",
    label: "Format",
    shortcut: "Mod+Shift+F",
    placement: ["palette", "toolbar"],
    when: rewritable,
    run: () => controls()?.format?.(),
  },
  {
    id: "raw.minify",
    label: "Minify",
    placement: ["palette", "toolbar"],
    when: rewritable,
    run: () => controls()?.minify?.(),
  },
  {
    id: "raw.find",
    label: "Find",
    shortcut: "Mod+F",
    placement: ["palette", "toolbar"],
    // Not on controls(): the shell lists toolbar buttons before Raw has mounted.
    // A mode (Compare, JWT) shows instead of the document, and a failed
    // document has no text: Mod+F goes to the browser then. An invalid
    // document shows Raw whatever view was chosen, as only Raw supports it.
    when: ({ state, doc }) =>
      state.mode === "view" &&
      doc !== undefined &&
      (state.view === "raw" || doc.status.kind === "invalid") &&
      doc.status.kind !== "failed",
    run: () => controls()?.find?.(),
  },
  {
    id: "raw.goto-line",
    label: "Go to line",
    shortcut: "Mod+G",
    placement: ["palette"],
    when: pagerShows,
    run: () => controls()?.goToLine?.(),
  },
  {
    // The problem block offers the same fix under its own name ("Add commas").
    // An invalid document always shows Raw, the only view that supports it.
    id: "raw.fix",
    label: "Apply fix",
    shortcut: "Mod+.",
    placement: ["palette"],
    when: ({ doc }) => doc?.status.kind === "invalid" && !isPaged(doc),
    run: () => {
      const { problem, controls: raw } = rawState.getState();
      const [fix] = problem?.fixes ?? [];
      if (fix) raw?.applyFix?.(fix);
    },
  },
];
