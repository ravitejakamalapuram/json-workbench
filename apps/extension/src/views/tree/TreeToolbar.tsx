import { useEffect, useRef } from "react";
import { IS_MAC, runAction } from "../../app/actions";
import { Button } from "../../app/ui/Button";
import { shortcutLabel } from "../../app/ui/Kbd";
import type { Action, ViewProps } from "../../platform/types";
import { useAppStoreApi } from "../../store";
import { TREE_ACTIONS, treeActions } from "./actions";
import { SearchBar, SEARCH_ROW_ID, useInlineSearch } from "./SearchBar";
import { focusSearch, patchSearch, useSearch } from "./search";

const EXPAND = treeActions.find(({ id }) => id === TREE_ACTIONS.expandAll)!;
const COLLAPSE = treeActions.find(({ id }) => id === TREE_ACTIONS.collapseAll)!;

/**
 * Expand all and Collapse all, run through the registry so the buttons, the
 * palette and Mod+Shift+E share one handler and its row cap. Narrow, they
 * keep their names for screen readers and show a glyph.
 */
function ExpandButtons({
  doc,
  inline,
}: ViewProps & { readonly inline: boolean }) {
  const store = useAppStoreApi();
  const button = (action: Action, glyph: string) => {
    const tip = action.shortcut
      ? `${action.label} (${shortcutLabel(action.shortcut, IS_MAC)})`
      : action.label;
    return (
      <button
        type="button"
        className="tree-search-option"
        aria-label={inline ? undefined : action.label}
        title={tip}
        onClick={() =>
          void runAction(action, {
            state: store.getState(),
            doc,
            node: undefined,
          })
        }
      >
        {inline ? action.label : glyph}
      </button>
    );
  };
  return (
    <>
      {button(EXPAND, "⊞")}
      {button(COLLAPSE, "⊟")}
    </>
  );
}

/** The search inline when the toolbar has room for it, else a button for the search row under the toolbar. */
export function TreeToolbar({ doc }: ViewProps) {
  const { status } = doc;
  const index =
    status.kind === "ready" || status.kind === "indexing" ? status.index : null;
  const inline = useInlineSearch();
  const open = useSearch(index, (state) => state.open);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // The row closed (Escape or its Close button) and took focus with it: give it back here.
  useEffect(() => {
    if (wasOpen.current && !open && document.activeElement === document.body)
      button.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!index) return null;
  const expand = <ExpandButtons doc={doc} inline={inline} />;
  if (inline)
    return (
      <>
        <SearchBar index={index} layout="inline" />
        {expand}
      </>
    );
  return (
    <>
      {expand}
      <Button
        ref={button}
        aria-expanded={open}
        aria-controls={open ? SEARCH_ROW_ID : undefined}
        onClick={() =>
          open
            ? patchSearch(index, { open: false, onlyMatches: false })
            : focusSearch(index)
        }
      >
        Search
      </Button>
    </>
  );
}
