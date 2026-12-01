// Bounded JSON writers for row text and the details panel. A changed value can
// be a whole document, so nothing here serializes more than it shows.
import { kindOf, type JsonObject, type JsonValue } from "@json-workbench/core";
import { LIMITS, type NodeKind } from "../../platform/types";

export const nodeKind = (value: JsonValue): NodeKind => kindOf(value);

/** JSON text of `value`, stopped once it passes `max` characters. */
export function boundedJson(
  value: JsonValue,
  max: number,
  pretty = false,
): { readonly text: string; readonly cut: boolean } {
  let out = "";
  const full = () => out.length > max;
  const write = (current: JsonValue, indent: string) => {
    if (full()) return;
    const kind = kindOf(current);
    if (kind === "string") {
      const text = current as string;
      out += JSON.stringify(text.length > max ? text.slice(0, max) : text);
    } else if (kind === "array" || kind === "object") {
      const entries: [string | null, JsonValue][] =
        kind === "array"
          ? (current as JsonValue[]).map((item) => [null, item])
          : Object.entries(current as JsonObject);
      const open = kind === "array" ? "[" : "{";
      const close = kind === "array" ? "]" : "}";
      if (!entries.length) {
        out += open + close;
        return;
      }
      const inner = pretty ? `${indent}  ` : "";
      out += open;
      for (const [at, [key, child]] of entries.entries()) {
        if (full()) return;
        if (at) out += ",";
        if (pretty) out += `\n${inner}`;
        if (key !== null) out += `${JSON.stringify(key)}:${pretty ? " " : ""}`;
        write(child, inner);
      }
      if (pretty) out += `\n${indent}`;
      out += close;
    } else out += String(current);
  };
  write(value, "");
  return full()
    ? { text: `${out.slice(0, max)}…`, cut: true }
    : { text: out, cut: false };
}

/** One line for a split cell: a scalar's JSON, or `{3} "sku": "GC-010"…` and `[4]` for containers. */
export function summary(value: JsonValue): string {
  const kind = kindOf(value);
  if (kind === "array") return `[${(value as JsonValue[]).length}]`;
  if (kind === "object") {
    const entries = Object.entries(value as JsonObject);
    const first = entries[0];
    if (!first) return "{0}";
    const member = boundedJson(first[1], 40).text;
    return `{${entries.length}} ${JSON.stringify(first[0])}: ${member}${entries.length > 1 ? "…" : ""}`;
  }
  return boundedJson(value, LIMITS.previewChars).text;
}
