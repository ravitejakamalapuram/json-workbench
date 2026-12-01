// What the query worker does: load the whole document with loadValue (which
// enforces the memory limit) and run the core JSONPath evaluator over it.
// `query` returns pointers and short summaries only, so highlighting a match
// never sends its value across; `values` writes the matched values as text
// when the person copies or opens them.
import {
  queryJsonPath,
  stringifyJsonValue,
  toJsonPath,
  toJsonPointer,
  type JsonPathMatch,
  type JsonValue,
} from "@json-workbench/core";
import { loadValue } from "../../platform/doc/load-value";
import { LIMITS, type IndexedFormat, type Pointer } from "../../platform/types";
import type { Handlers, Op } from "../../platform/workers/protocol";

export type QueryArgs = {
  readonly source: Blob;
  /** The format of `source`: JSONL is queried as the array of its records. */
  readonly format: IndexedFormat;
  /** RFC 9535 JSONPath, already trimmed. */
  readonly query: string;
  /** materializeLimitMb in bytes. */
  readonly maxBytes: number;
};

export type QueryMatch = {
  readonly pointer: Pointer;
  /** "$.items[0]", as the results list shows it. */
  readonly path: string;
  /** "{3}", "[2]", "79.0" or a cut string. */
  readonly summary: string;
};

export type QueryResult = {
  readonly matches: readonly QueryMatch[];
  /** More than LIMITS.searchHits matched; the list says "1,000+". */
  readonly capped: boolean;
};

export type QueryOps = {
  query: Op<QueryArgs, QueryResult>;
  /** The matched values as one pretty-printed JSON array. */
  values: Op<QueryArgs, string>;
};

const SUMMARY_CHARS = 40;

function summary(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.length}]`;
  if (typeof value === "string")
    return value.length > SUMMARY_CHARS
      ? `${JSON.stringify(value.slice(0, SUMMARY_CHARS)).slice(0, -1)}…"`
      : JSON.stringify(value);
  // A LosslessNumber is an object with its own prototype; plain objects are members.
  if (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  )
    return `{${Object.keys(value).length}}`;
  return stringifyJsonValue(value);
}

async function run({
  source,
  format,
  query,
  maxBytes,
}: QueryArgs): Promise<{ matches: JsonPathMatch[]; capped: boolean }> {
  const value = await loadValue(source, "", { format, maxBytes });
  return queryJsonPath(value, query, { limit: LIMITS.searchHits });
}

export const queryHandlers: Handlers<QueryOps> = {
  async query(args) {
    const { matches, capped } = await run(args);
    return {
      matches: matches.map((match) => ({
        pointer: toJsonPointer(match.pointer),
        path: toJsonPath(match.pointer),
        summary: summary(match.value),
      })),
      capped,
    };
  },
  async values(args) {
    const { matches } = await run(args);
    return stringifyJsonValue(
      matches.map((match) => match.value),
      true,
    );
  },
};
