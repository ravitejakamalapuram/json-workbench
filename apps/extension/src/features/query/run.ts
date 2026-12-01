// The main-thread side of a JSONPath query: one disposable worker per query,
// so the next keystroke or Escape ends it by aborting the signal. Results come
// back as pointers and become SearchHits through DocumentIndex.offsets, so
// the tree's search highlight, count and stepping serve them unchanged.
import {
  TooLargeError,
  type DocumentIndex,
  type SearchHit,
} from "../../platform/types";
import { createWorkerClient } from "../../platform/workers/client";
import type { QueryArgs, QueryMatch, QueryOps } from "./query-ops";
import { spawnQueryWorker } from "./spawn";

export type JsonPathRun = {
  /** One per match, in result order; `matches[n]` is the match of `hits[n]`. */
  readonly hits: readonly SearchHit[];
  readonly matches: readonly QueryMatch[];
  readonly capped: boolean;
};

async function call<K extends keyof QueryOps>(
  op: K,
  args: QueryArgs,
  signal?: AbortSignal,
): Promise<QueryOps[K]["result"]> {
  // Said before a worker starts: a file over the limit would only be refused there.
  if (args.source.size > args.maxBytes)
    throw new TooLargeError("The document is over the memory limit.");
  const worker = createWorkerClient<QueryOps>(spawnQueryWorker, {
    terminable: true,
  });
  try {
    return await worker.call(op, args, signal ? { signal } : {});
  } finally {
    worker.terminate();
  }
}

export async function runJsonPath(
  index: DocumentIndex,
  args: QueryArgs,
  signal: AbortSignal,
): Promise<JsonPathRun> {
  const { matches, capped } = await call("query", args, signal);
  const ranges = await index.offsets(matches.map((match) => match.pointer));
  const hits: SearchHit[] = [];
  const found: QueryMatch[] = [];
  ranges.forEach((range, at) => {
    // The index and the value come from the same text, so a miss means it changed under us.
    const match = matches[at];
    if (!range || !match) return;
    hits.push({ ...range, field: "value" });
    found.push(match);
  });
  return { hits, matches: found, capped };
}

/** The matched values as a pretty JSON array, for Copy results and Open as new tab. */
export function queryValues(
  args: QueryArgs,
  signal?: AbortSignal,
): Promise<string> {
  return call("values", args, signal);
}
