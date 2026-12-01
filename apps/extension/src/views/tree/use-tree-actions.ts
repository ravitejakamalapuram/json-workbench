// Binds the registry actions that act on the mounted tree. actions.ts and
// features/embedded declare them without a `run`; while no tree is mounted
// they are unavailable everywhere.
import { useCallback, type RefObject } from "react";
import { useActionHandler } from "../../app/ui/action-handlers";
import { EXPAND_ALL_JSON, EXPAND_JSON } from "../../features/embedded";
import { useResultActions } from "../../features/query/QueryResults";
import {
  LIMITS,
  type DocumentIndex,
  type DocumentModel,
} from "../../platform/types";
import { TREE_ACTIONS } from "./actions";
import {
  focusSearch,
  openReference,
  stepMatch,
  toggleJsonPath,
  toggleOnlyMatches,
} from "./search";
import type { Path } from "./rows";
import {
  MAX_EXPAND_ALL_MOUNTS,
  type ExpandStop,
  type TreeModel,
} from "./tree-model";
import { setNotice } from "./tree-state";

const ROWS = LIMITS.expandAllRows.toLocaleString("en-US");
const STOPPED: Record<ExpandStop, string> = {
  complete: "",
  capped: `Expand all stopped at ${ROWS} rows.`,
  blocked: `Nothing expanded: the next level would pass the ${ROWS}-row limit.`,
};
const MOUNTS_STOPPED = `Expanded the first ${MAX_EXPAND_ALL_MOUNTS} JSON strings; there may be more.`;

export function useTreeActions(
  index: DocumentIndex,
  model: TreeModel,
  /** The active row's path, read when an action runs, and what a collapse hands the selection over with. */
  active: { activeRef: RefObject<Path | null>; settle: () => void },
  doc: DocumentModel,
) {
  const { activeRef, settle } = active;
  const { copy } = useResultActions(doc, index);
  useActionHandler(
    TREE_ACTIONS.copyResults,
    useCallback(
      () =>
        copy().then(setNotice, (error: unknown) =>
          setNotice(error instanceof Error ? error.message : String(error)),
        ),
      [copy],
    ),
  );
  useActionHandler(
    TREE_ACTIONS.search,
    useCallback(() => focusSearch(index), [index]),
  );
  useActionHandler(
    TREE_ACTIONS.jsonPath,
    useCallback(() => {
      toggleJsonPath(index);
      focusSearch(index);
    }, [index]),
  );
  useActionHandler(
    TREE_ACTIONS.jsonPathReference,
    useCallback(() => openReference(index), [index]),
  );
  useActionHandler(
    TREE_ACTIONS.onlyMatches,
    useCallback(() => toggleOnlyMatches(index), [index]),
  );
  useActionHandler(
    TREE_ACTIONS.nextMatch,
    useCallback(() => stepMatch(index, 1), [index]),
  );
  useActionHandler(
    TREE_ACTIONS.previousMatch,
    useCallback(() => stepMatch(index, -1), [index]),
  );
  useActionHandler(
    TREE_ACTIONS.expandAll,
    useCallback(
      async () => setNotice(STOPPED[await model.expandAll()]),
      [model],
    ),
  );
  useActionHandler(
    TREE_ACTIONS.collapseAll,
    useCallback(() => {
      setNotice("");
      model.collapseAll();
      settle();
    }, [model, settle]),
  );
  useActionHandler(
    EXPAND_JSON,
    useCallback(() => {
      const path = activeRef.current;
      if (path) void model.mount(path);
    }, [model, activeRef]),
  );
  useActionHandler(
    EXPAND_ALL_JSON,
    useCallback(async () => {
      try {
        setNotice((await model.expandAllEmbedded()) ? MOUNTS_STOPPED : "");
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      }
    }, [model]),
  );
}
