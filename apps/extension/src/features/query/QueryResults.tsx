// The JSONPath results: a details section listing each result's path, and in
// the side panel a strip under the tree (mockups q1 and q7). Copy results and
// Open as new tab run the query again in the worker and write the values with
// the core's lossless serializer, so 79.0 stays 79.0.
import { useCallback, useState, useSyncExternalStore } from "react";
import { Button } from "../../app/ui/Button";
import { indexedFormat } from "../../platform/formats";
import {
  MiB,
  type DocumentIndex,
  type DocumentModel,
  type ViewProps,
} from "../../platform/types";
import { useAppStore, useAppStoreApi } from "../../store";
import { patchSearch, useSearch } from "../../views/tree/search";
import { queryValues } from "./run";

const indexOf = ({ status }: DocumentModel): DocumentIndex | null =>
  status.kind === "ready" || status.kind === "indexing" ? status.index : null;

/** "orders.json" opens its results as "orders · $..price". */
const resultsName = (doc: DocumentModel, query: string) =>
  `${doc.name.replace(/\.[^.]+$/, "")} · ${query}`;

/** Copy results and Open as new tab for the document's current query; each resolves with what to tell the user. */
export function useResultActions(doc: DocumentModel, index: DocumentIndex) {
  const store = useAppStoreApi();
  const query = useSearch(index, (state) => state.query.text.trim());
  const limitMb = useAppStore((state) => state.materializeLimitMb);
  const values = useCallback(
    () =>
      queryValues({
        source: doc.source,
        format: indexedFormat(doc.format),
        query,
        maxBytes: limitMb * MiB,
      }),
    [doc.source, doc.format, query, limitMb],
  );
  const copy = useCallback(async () => {
    await navigator.clipboard.writeText(await values());
    return "Results copied.";
  }, [values]);
  const open = useCallback(async () => {
    const text = await values();
    store.getState().openDocument({
      name: resultsName(doc, query),
      origin: "transform",
      source: new Blob([text], { type: "application/json" }),
      format: "json",
    });
    return "";
  }, [values, store, doc, query]);
  return { copy, open };
}

type ResultsProps = {
  readonly doc: DocumentModel;
  readonly index: DocumentIndex;
  /** The side panel's strip under the tree: the count and actions, no list. */
  readonly compact?: boolean;
};

function Results({ doc, index, compact = false }: ResultsProps) {
  const jsonPath = useSearch(index, (state) => state.jsonPath);
  const phase = useSearch(index, (state) => state.phase);
  const matches = useSearch(index, (state) => state.matches);
  const capped = useSearch(index, (state) => state.capped);
  const current = useSearch(index, (state) => state.current);
  const jumps = useSearch(index, (state) => state.jumps);
  const { copy, open } = useResultActions(doc, index);
  const [notice, setNotice] = useState("");
  if (!jsonPath || phase !== "done") return null;

  const act = (run: () => Promise<string>) =>
    run().then(setNotice, (error: unknown) =>
      setNotice(error instanceof Error ? error.message : String(error)),
    );
  const total = `${matches.length.toLocaleString("en-US")}${capped ? "+" : ""}`;
  const summary =
    matches.length === 0
      ? "No paths matched."
      : `${total} ${matches.length === 1 && !capped ? "result" : "results"}`;
  return (
    <>
      <p className="muted">{summary}</p>
      {!compact && matches.length > 0 && (
        <ul className="query-results">
          {matches.map((match, at) => (
            <li key={at}>
              <button
                type="button"
                className="query-result"
                aria-current={at === current || undefined}
                // Going to a result is stepping to its hit, so the tree reveals it.
                onClick={() =>
                  patchSearch(index, { current: at, jumps: jumps + 1 })
                }
              >
                <span className="mono">{match.path}</span>
                <span className="muted">{match.summary}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {matches.length > 0 && (
        <div className="details-actions">
          <Button onClick={() => void act(copy)}>Copy results</Button>
          <Button onClick={() => void act(open)}>Open as new tab</Button>
        </div>
      )}
      <p role="status" className="details-notice muted">
        {notice}
      </p>
    </>
  );
}

/** The registry's details section: renders nothing unless a JSONPath has run. */
export function QueryResultsDetails({ doc }: ViewProps) {
  const index = indexOf(doc);
  return index ? <Results doc={doc} index={index} /> : null;
}

function onResize(change: () => void) {
  addEventListener("resize", change);
  return () => removeEventListener("resize", change);
}

/** Below 640 px, where the shell's details panel becomes an overlay (app/shell/use-width.ts). */
export function useSidePanel(): boolean {
  return useSyncExternalStore(onResize, () => innerWidth < 640);
}

/** The side panel has no room for a details column: the results sit under the tree. */
export function QueryResultsStrip({
  doc,
  index,
}: Omit<ResultsProps, "compact">) {
  const shown = useSearch(
    index,
    (state) => state.jsonPath && state.phase === "done",
  );
  if (!shown) return null;
  return (
    <section className="query-strip" aria-label="Query results">
      <Results doc={doc} index={index} compact />
    </section>
  );
}
