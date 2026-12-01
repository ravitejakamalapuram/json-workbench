// Tree search state, shared by the view's Toolbar and its Component through a
// module-local store (TARGET.md 3.4). Hits are byte offsets into one index, so
// the state belongs to that index; only the front document's tree is mounted,
// so one slot is enough, and it resets when another index asks.
import { parseJsonPath } from "@json-workbench/core";
import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { QueryMatch } from "../../features/query/query-ops";
import { runJsonPath } from "../../features/query/run";
import { indexedFormat } from "../../platform/formats";
import {
  MiB,
  TooLargeError,
  type DocumentIndex,
  type DocumentModel,
  type Pointer,
  type SearchHit,
  type SearchQuery,
} from "../../platform/types";
import { useAppStore } from "../../store";
import { ignoreAbort } from "./tree-model";

const DEBOUNCE_MS = 150;

export type SearchState = {
  readonly owner: DocumentIndex | null;
  readonly query: SearchQuery;
  /** The search row under the toolbar is shown (narrow windows). */
  readonly open: boolean;
  readonly hits: readonly SearchHit[];
  /** "stopped": the person ended a running search, so the hits are only those found so far. */
  readonly phase: "idle" | "running" | "done" | "stopped" | "error";
  readonly capped: boolean;
  /** Whole percent of the file read while running (never 100: the summary says when it is done). */
  readonly progress: number | null;
  /** Keys and strings too long to search, counted by the worker. */
  readonly skipped: number;
  readonly error: string | null;
  /** The hit shown, or -1. */
  readonly current: number;
  /** Bumped by every step, so stepping onto the same hit still reveals it. */
  readonly jumps: number;
  /** Set to move focus into the search input, which clears it once it has: a remount (a resize) must not take focus again. */
  readonly wantsFocus: boolean;
  /** "$" is on: the text is an RFC 9535 JSONPath, run over the whole value in a worker. */
  readonly jsonPath: boolean;
  /** Hide every branch without a hit (text or JSONPath). */
  readonly onlyMatches: boolean;
  /** JSONPath results, one per hit, for the results list. */
  readonly matches: readonly QueryMatch[];
  /** The JSONPath does not parse; checked as it is typed, and nothing runs. */
  readonly syntax: { readonly message: string; readonly column: number } | null;
  /**
   * JSONPath cannot load the document: its bytes, and the worker's reason when
   * the file is under the size limit but holds too many values (null: the
   * size itself is over the limit).
   */
  readonly tooLarge: {
    readonly bytes: number;
    readonly reason: string | null;
  } | null;
  /** The JSONPath whose results `matches` lists, which Copy and Open name. */
  readonly ran: string | null;
  /** The examples under an empty JSONPath box are showing. */
  readonly examples: boolean;
  /** The JSONPath reference panel is open; only ever on request. */
  readonly reference: boolean;
  /** The reference's filter text, kept across a Try so the next one starts where this one was. */
  readonly referenceFilter: string;
};

const IDLE: SearchState = {
  owner: null,
  query: { text: "", caseSensitive: false, regex: false, scope: "all" },
  open: false,
  hits: [],
  phase: "idle",
  capped: false,
  progress: null,
  skipped: 0,
  error: null,
  current: -1,
  jumps: 0,
  wantsFocus: false,
  jsonPath: false,
  onlyMatches: false,
  matches: [],
  syntax: null,
  tooLarge: null,
  ran: null,
  examples: false,
  reference: false,
  referenceFilter: "",
};

/** What a document keeps of its search while its tab is in the back. */
const KEPT = ["query", "open", "jsonPath", "onlyMatches"] as const;

const store = createStore<SearchState>(() => IDLE);

/**
 * What the person typed, per index, so a document's query is still there when
 * its tab comes back; its hits are not kept, they are searched again.
 */
const typed = new WeakMap<DocumentIndex, SearchState>();

// One object per remembered state, so a store selector sees the same value on every call.
const fallback = (owner: DocumentIndex): SearchState =>
  typed.get(owner) ?? IDLE;

const read = (owner: DocumentIndex) => {
  const state = store.getState();
  return state.owner === owner ? state : fallback(owner);
};

export function useSearch<T>(
  owner: DocumentIndex | null,
  select: (state: SearchState) => T,
): T {
  return useStore(store, (state) =>
    select(state.owner === owner ? state : owner ? fallback(owner) : IDLE),
  );
}

export function patchSearch(
  owner: DocumentIndex,
  change: Partial<SearchState>,
) {
  const next = { ...read(owner), owner, ...change };
  store.setState(next);
  if (KEPT.some((key) => key in change))
    typed.set(owner, {
      ...IDLE,
      ...Object.fromEntries(KEPT.map((key) => [key, next[key]])),
    });
}

export function setQuery(owner: DocumentIndex, change: Partial<SearchQuery>) {
  patchSearch(owner, { query: { ...read(owner).query, ...change } });
}

export function stepMatch(owner: DocumentIndex, delta: 1 | -1) {
  const { hits, current, jumps, syntax } = read(owner);
  // Hits kept under a query being retyped belong to the last query that parsed.
  if (hits.length === 0 || syntax) return;
  const next = (current + delta + hits.length) % hits.length;
  patchSearch(owner, { current: next, jumps: jumps + 1 });
}

/** Mod+F: shows the row when the toolbar has no room for the search, and focuses the input. */
export function focusSearch(owner: DocumentIndex) {
  patchSearch(owner, { open: true, wantsFocus: true });
}

/** "$" on or off; turning it on with an empty box offers the examples. */
export function toggleJsonPath(owner: DocumentIndex) {
  const { jsonPath, query } = read(owner);
  patchSearch(owner, {
    jsonPath: !jsonPath,
    examples: !jsonPath && !query.text,
  });
}

/** Opens the JSONPath reference; the examples it would cover go. */
export function openReference(owner: DocumentIndex) {
  patchSearch(owner, { reference: true, examples: false });
}

export function closeReference(owner: DocumentIndex) {
  patchSearch(owner, { reference: false });
}

/** A reference entry's Try: the query in the box with $ on, run on this document. */
export function tryQuery(owner: DocumentIndex, text: string) {
  patchSearch(owner, {
    reference: false,
    jsonPath: true,
    examples: false,
    open: true,
    wantsFocus: true,
    query: { ...read(owner).query, text },
  });
}

/** Turning it on opens the search row, where its chip is: the filter is never on out of sight. */
export function toggleOnlyMatches(owner: DocumentIndex) {
  const on = !read(owner).onlyMatches;
  patchSearch(
    owner,
    on ? { onlyMatches: true, open: true } : { onlyMatches: false },
  );
}

/** The search running for each index, so the Stop button can end it. */
const running = new WeakMap<DocumentIndex, AbortController>();

/** Ends a running search and keeps the hits it has found. */
export function stopSearch(owner: DocumentIndex) {
  const controller = running.get(owner);
  if (!controller || read(owner).phase !== "running") return;
  running.delete(owner);
  controller.abort();
  patchSearch(owner, { phase: "stopped", progress: null });
}

export const hasMatches = () => store.getState().hits.length > 0;
/** Copy results: only while the listed results stand for the box (not under a syntax error). */
export const hasResults = () => {
  const { matches, phase, syntax } = store.getState();
  return matches.length > 0 && phase === "done" && !syntax;
};

const NO_RESULTS = {
  hits: [],
  phase: "idle",
  capped: false,
  progress: null,
  skipped: 0,
  error: null,
  current: -1,
  matches: [],
  syntax: null,
  tooLarge: null,
  ran: null,
} as const satisfies Partial<SearchState>;

/**
 * Runs the query as it changes and goes to the current hit; pass a stable
 * `goTo`. Text runs in the search worker; with "$" on, a JSONPath runs in the
 * query worker over the document's whole value (features/query/run.ts).
 */
export function useSearchRunner(
  doc: DocumentModel,
  index: DocumentIndex,
  goTo: (pointer: Pointer) => void,
) {
  const owner = index;
  const query = useSearch(owner, (state) => state.query);
  const jsonPath = useSearch(owner, (state) => state.jsonPath);
  const maxBytes = useAppStore((state) => state.materializeLimitMb) * MiB;
  const { source, format } = doc;
  useEffect(() => {
    // Leading and trailing spaces are not JSONPath, but nobody means them.
    const text = jsonPath ? query.text.trim() : query.text;
    // Columns count from the box as typed, leading spaces included.
    const lead = query.text.length - query.text.trimStart().length;
    // A state that explained the last query must not stand for this one.
    const { syntax, tooLarge } = read(owner);
    if (syntax || tooLarge)
      patchSearch(owner, { syntax: null, tooLarge: null });
    if (!text) {
      patchSearch(owner, NO_RESULTS);
      return;
    }
    if (jsonPath) {
      const parsed = parseJsonPath(text);
      // The tree stays as it was while the query is being retyped.
      if (!parsed.ok) {
        const column = parsed.column + lead;
        const message = parsed.message.replace(
          /at column \d+\./,
          `at column ${column}.`,
        );
        patchSearch(owner, { syntax: { message, column }, phase: "idle" });
        return;
      }
      // Said before a worker starts: the worker would only refuse it.
      if (source.size > maxBytes) {
        patchSearch(owner, {
          ...NO_RESULTS,
          tooLarge: { bytes: source.size, reason: null },
        });
        return;
      }
    }
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    const fail = (error: unknown) => {
      if (!live()) return;
      // Past the size check, the worker refuses a file with too many values.
      if (error instanceof TooLargeError)
        patchSearch(owner, {
          ...NO_RESULTS,
          tooLarge: { bytes: source.size, reason: error.message },
        });
      else
        patchSearch(owner, {
          phase: "error",
          error: describe(error),
          progress: null,
        });
    };
    const timer = setTimeout(() => {
      patchSearch(owner, { ...NO_RESULTS, phase: "running" });
      running.set(owner, controller);
      if (jsonPath) {
        runJsonPath(
          index,
          { source, format: indexedFormat(format), query: text, maxBytes },
          controller.signal,
        ).then(
          ({ hits, matches, capped }) =>
            live() &&
            patchSearch(owner, {
              phase: "done",
              hits,
              matches,
              capped,
              ran: text,
              current: hits.length > 0 ? 0 : -1,
            }),
          fail,
        );
        return;
      }
      index
        .search(
          query,
          (batch) => {
            const { hits, current } = read(owner);
            if (live())
              patchSearch(owner, {
                hits: [...hits, ...batch],
                current: Math.max(current, 0),
              });
          },
          controller.signal,
          // The worker sends a few a second; the label changes only when the whole percent does.
          ({ scannedBytes, totalBytes }) => {
            const percent = Math.min(
              99,
              Math.floor((scannedBytes / Math.max(totalBytes, 1)) * 100),
            );
            if (live() && percent !== read(owner).progress)
              patchSearch(owner, { progress: percent });
          },
        )
        .then(
          ({ capped, skipped = 0 }) =>
            live() &&
            patchSearch(owner, {
              phase: "done",
              capped,
              skipped,
              progress: null,
            }),
          fail,
        );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      if (running.get(owner) === controller) running.delete(owner);
      controller.abort();
    };
  }, [owner, index, query, jsonPath, source, format, maxBytes]);

  const hit = useSearch(owner, (state) => state.hits[state.current]);
  const jumps = useSearch(owner, (state) => state.jumps);
  useEffect(() => {
    if (!hit) return;
    let live = true;
    (hit.pointer !== undefined
      ? Promise.resolve(hit.pointer)
      : index.pointerAt(hit.byteStart)
    ).then((pointer) => live && goTo(pointer), ignoreAbort);
    return () => {
      live = false;
    };
  }, [index, hit, jumps, goTo]);
}

function describe(error: unknown): string {
  if (error instanceof Error && error.name === "SyntaxError")
    return "Invalid pattern";
  return error instanceof Error ? error.message : String(error);
}
