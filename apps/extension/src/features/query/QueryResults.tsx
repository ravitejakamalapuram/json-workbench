// The JSONPath results: a details section listing each result's path, and in
// the side panel a strip under the tree (mockups q1 and q7). Copy results and
// Open as new tab read the listed results' values in a worker and write them
// with the core's lossless serializer, so 79.0 stays 79.0.
import { useCallback, useEffect, useRef, useState } from "react";
import { useWidth } from "../../app/ui/use-width";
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

/** "orders.json" opens its results as "orders · $..price"; a capped list says it is the first part. */
const resultsName = (doc: DocumentModel, query: string, first: string) =>
  `${doc.name.replace(/\.[^.]+$/, "")} · ${query}${first ? ` (first ${first})` : ""}`;

/**
 * The one Copy or Open running per document: a second click replaces it, and
 * new results, closing the document or leaving the tree end it, so a slow
 * read never outlives what it was for.
 */
const reading = new WeakMap<DocumentIndex, AbortController>();

/** Copy results and Open as new tab for the results listed; each resolves with what to tell the user. */
export function useResultActions(doc: DocumentModel, index: DocumentIndex) {
  const store = useAppStoreApi();
  const matches = useSearch(index, (state) => state.matches);
  const ran = useSearch(index, (state) => state.ran ?? "");
  // Hits stop at LIMITS.searchHits: Copy and Open carry only those, and say so.
  const first = useSearch(index, (state) =>
    state.capped ? state.matches.length.toLocaleString("en-US") : "",
  );
  const limitMb = useAppStore((state) => state.materializeLimitMb);
  // Each caller (tree action, results strip) ends only the read it started.
  const own = useRef<AbortController | null>(null);
  useEffect(() => () => own.current?.abort(), [index, matches]);
  const values = useCallback(() => {
    reading.get(index)?.abort();
    const controller = new AbortController();
    reading.set(index, controller);
    own.current = controller;
    return queryValues(
      {
        source: doc.source,
        format: indexedFormat(doc.format),
        pointers: matches.map((match) => match.pointer),
        maxBytes: limitMb * MiB,
      },
      controller.signal,
    );
  }, [index, doc.source, doc.format, matches, limitMb]);
  const copy = useCallback(async () => {
    await navigator.clipboard.writeText(await values());
    return first ? `First ${first} results copied.` : "Results copied.";
  }, [values, first]);
  const open = useCallback(async () => {
    const text = await values();
    store.getState().openDocument({
      name: resultsName(doc, ran, first),
      origin: "transform",
      source: new Blob([text], { type: "application/json" }),
      format: "json",
    });
    return "";
  }, [values, store, doc, ran, first]);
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
  const [busy, setBusy] = useState(false);
  if (!jsonPath || phase !== "done") return null;

  const act = (run: () => Promise<string>) => {
    setBusy(true);
    return run()
      .then(setNotice, (error: unknown) => {
        // Replaced or ended on purpose: nothing to say.
        if (error instanceof Error && error.name === "AbortError") return;
        setNotice(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setBusy(false));
  };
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
          <Button disabled={busy} onClick={() => void act(copy)}>
            Copy results
          </Button>
          <Button disabled={busy} onClick={() => void act(open)}>
            Open as new tab
          </Button>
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

/** The section's heading: "Query results · 3" (mockup q1). */
export function QueryResultsTitle({ doc }: ViewProps) {
  const index = indexOf(doc);
  const total = useSearch(index, ({ matches, capped }) =>
    matches.length > 0 || capped
      ? `${matches.length.toLocaleString("en-US")}${capped ? "+" : ""}`
      : "0",
  );
  return <>Query results · {total}</>;
}

/** Below 640 px, where the shell's details panel becomes an overlay. */
export const useSidePanel = (): boolean => useWidth() === "narrow";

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
