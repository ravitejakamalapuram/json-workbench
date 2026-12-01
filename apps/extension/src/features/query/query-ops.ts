// What the query worker does: load the whole document with loadValue (which
// enforces the memory limit) and run the core JSONPath evaluator over it.
// `query` returns pointers and short summaries only, so highlighting a match
// never sends its value across; `values` writes the values at the listed
// results' pointers as text when the person copies or opens them, so what is
// copied is what is listed and the query is not evaluated again.
import {
  fromJsonPointer,
  queryJsonPath,
  stringifyJsonValue,
  toJsonPath,
  toJsonPointer,
  type JsonObject,
  type JsonPathMatch,
  type JsonValue,
} from "@json-workbench/core";
import { loadValue } from "../../platform/doc/load-value";
import { sizeText } from "../../platform/doc/size-text";
import {
  LIMITS,
  TooLargeError,
  type IndexedFormat,
  type Pointer,
} from "../../platform/types";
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

export type ValuesArgs = Omit<QueryArgs, "query"> & {
  readonly pointers: readonly Pointer[];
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
  /** The values at `pointers` as one pretty-printed JSON array. */
  values: Op<ValuesArgs, string>;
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
  async values({ source, format, maxBytes, pointers }) {
    const root = await loadValue(source, "", { format, maxBytes });
    // Written one value at a time, so overlapping results ($..*) are refused
    // at the limit instead of growing a string past what memory can hold.
    // size is the UTF-8 length of the text returned: each part's own bytes,
    // 4 for its "[\n  " or ",\n  " and 2 for the closing "\n]".
    const encoder = new TextEncoder();
    const parts: string[] = [];
    let size = 2;
    for (const pointer of pointers) {
      const part = stringifyJsonValue(valueAt(root, pointer), true).replaceAll(
        "\n",
        "\n  ",
      );
      size += encoder.encode(part).length + 4;
      if (size > maxBytes)
        throw new TooLargeError(
          `The results come to more than ${sizeText(maxBytes)}, the memory limit. Narrow the query.`,
        );
      parts.push(part);
    }
    // The layout JSON.stringify(values, null, 2) gives.
    return parts.length ? `[\n  ${parts.join(",\n  ")}\n]` : "[]";
  },
};

function valueAt(root: JsonValue, pointer: Pointer): JsonValue {
  let value = root;
  for (const segment of fromJsonPointer(pointer)) {
    const next: JsonValue | undefined = Array.isArray(value)
      ? value[Number(segment)]
      : value !== null &&
          typeof value === "object" &&
          Object.hasOwn(value, segment)
        ? (value as JsonObject)[segment]
        : undefined;
    // The pointers come from a query over this same text, so a miss means it changed.
    if (next === undefined)
      throw new Error("The document changed; run the query again.");
    value = next;
  }
  return value;
}
