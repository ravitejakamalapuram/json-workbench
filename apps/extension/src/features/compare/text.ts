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
      // Children are visited one by one, so a huge container costs only what is written.
      const inner = pretty ? `${indent}  ` : "";
      let count = 0;
      const child = (key: string | null, item: JsonValue) => {
        if (count++) out += ",";
        if (pretty) out += `\n${inner}`;
        if (key !== null) out += `${JSON.stringify(key)}:${pretty ? " " : ""}`;
        write(item, inner);
      };
      if (kind === "array") {
        out += "[";
        const items = current as JsonValue[];
        for (let at = 0; at < items.length && !full(); at += 1)
          child(null, items[at]!);
      } else {
        out += "{";
        const members = current as JsonObject;
        for (const key in members) {
          if (full()) break;
          if (Object.hasOwn(members, key)) child(key, members[key]!);
        }
      }
      if (full()) return;
      if (pretty && count) out += `\n${indent}`;
      out += kind === "array" ? "]" : "}";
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
    const members = value as JsonObject;
    let first: string | undefined;
    let count = 0;
    for (const key in members)
      if (Object.hasOwn(members, key)) {
        first ??= key;
        count += 1;
      }
    if (first === undefined) return "{0}";
    const member = boundedJson(members[first]!, 40).text;
    const text = `{${count}} ${JSON.stringify(first)}: ${member}${count > 1 ? "…" : ""}`;
    return text.length > LIMITS.previewChars
      ? `${text.slice(0, LIMITS.previewChars)}…`
      : text;
  }
  return boundedJson(value, LIMITS.previewChars).text;
}

/** Characters kept before the first difference of two long strings. */
const CONTEXT = 24;

/**
 * Where to start showing a changed pair of strings: past most of a shared
 * start that would fill `max`, so the cut never hides the difference and the
 * two sides never read the same. 0 for anything else.
 */
function differenceStart(
  left: JsonValue | undefined,
  right: JsonValue | undefined,
  max: number,
): number {
  if (typeof left !== "string" || typeof right !== "string") return 0;
  const end = Math.min(left.length, right.length);
  let k = 0;
  while (k < end && left.charCodeAt(k) === right.charCodeAt(k)) k += 1;
  // Escapes can lengthen the text, so measure the shown prefix as JSON.
  const shown = k + 1 > max ? max : JSON.stringify(left.slice(0, k + 1)).length;
  return shown < max / 2 ? 0 : k - CONTEXT;
}

/** Bounded text of one side of a changed pair, both sides windowed alike (see differenceStart). */
export function changedText(
  value: JsonValue,
  other: JsonValue | undefined,
  max: number,
  pretty = false,
): { readonly text: string; readonly cut: boolean } {
  const start = differenceStart(value, other, max);
  if (!start) return boundedJson(value, max, pretty);
  const rest = boundedJson((value as string).slice(start), max, pretty);
  return { text: `"…${rest.text.slice(1)}`, cut: true };
}

/** Lexeme in a canonical form (digits without leading or trailing zeros, and an exponent), so 79.0 and 79 meet and 1e400 and 2e400 do not. */
function canonicalNumber(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return text;
  const [, , whole, fraction = "", exponent = "0"] = match;
  const digits = `${whole}${fraction}`.replace(/^0+/, "");
  if (!digits) return "0";
  const trimmed = digits.replace(/0+$/, "");
  const power =
    BigInt(exponent) -
    BigInt(fraction.length) +
    BigInt(digits.length - trimmed.length);
  return `${match[1]}${trimmed}e${power}`;
}

/** True when two number lexemes name the same number exactly; doubles cannot tell 12345678901234567890 from …891. */
export function sameNumber(left: string, right: string): boolean {
  return canonicalNumber(left) === canonicalNumber(right);
}
