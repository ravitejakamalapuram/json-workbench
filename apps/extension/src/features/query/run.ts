// The main-thread side of a JSONPath query: one disposable worker per query,
// so the next keystroke or Escape ends it by aborting the signal. Results come
// back as pointers and become SearchHits through DocumentIndex.offsets, so
// the tree's search highlight, count and stepping serve them unchanged.
import type { DocumentIndex, SearchHit } from "../../platform/types";
import { createWorkerClient } from "../../platform/workers/client";
import type { QueryArgs, QueryMatch, QueryOps, ValuesArgs } from "./query-ops";
import { spawnQueryWorker } from "./spawn";

export type JsonPathRun = {
  /** One per match, in text order; `matches[n]` is the match of `hits[n]`. */
  readonly hits: readonly SearchHit[];
  readonly matches: readonly QueryMatch[];
  readonly capped: boolean;
};

async function call<K extends keyof QueryOps>(
  op: K,
  args: QueryOps[K]["args"],
  signal?: AbortSignal,
): Promise<QueryOps[K]["result"]> {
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
  const found: { hit: SearchHit; match: QueryMatch }[] = [];
  ranges.forEach((range, at) => {
    // offsets waits for the index pass, and both read the same text, so a
    // miss means the text changed under us.
    const match = matches[at];
    if (!range || !match) return;
    found.push({
      hit: { ...range, field: "value", pointer: match.pointer },
      match,
    });
  });
  // Text order, so Enter steps forward through the file: an object lists
  // integer-like keys first, whatever order the text has them in.
  found.sort((a, b) => a.hit.byteStart - b.hit.byteStart);
  return {
    hits: found.map(({ hit }) => hit),
    matches: found.map(({ match }) => match),
    capped,
  };
}

/** The values at the listed results' pointers as a pretty JSON array, for Copy results and Open as new tab. */
export function queryValues(
  args: ValuesArgs,
  signal?: AbortSignal,
): Promise<string> {
  return call("values", args, signal);
}
