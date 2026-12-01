// Equality of two parsed JSON values: type first, then text, so a string
// never equals a number and numbers compare by their exact lexeme.
import { LosslessNumber } from "lossless-json";
import type { JsonObject, JsonValue } from "./types";

export type ValueKind =
  "object" | "array" | "string" | "number" | "boolean" | "null";

export function kindOf(value: JsonValue): ValueKind {
  if (value === null) return "null";
  // instanceof, not isLosslessNumber: that accepts any object with a truthy "isLosslessNumber" member.
  if (value instanceof LosslessNumber || typeof value === "number")
    return "number";
  if (typeof value === "string") return "string";
  if (typeof value === "boolean") return "boolean";
  return Array.isArray(value) ? "array" : "object";
}

/** A number's exact text: lossless numbers keep their lexeme, so 79.0 and 79 differ. */
export function numberText(value: JsonValue): string {
  return String(value);
}

export type Flags = { keyOrderDiffers: boolean };

/**
 * Deep equality by type first, then text: a string never equals a number and
 * `1` never equals `[1]`. Member order does not count; `flags` notes it.
 */
export function jsonEqual(
  left: JsonValue | undefined,
  right: JsonValue | undefined,
  flags?: Flags,
): boolean {
  return equal(left, right, flags, numberText);
}

/**
 * A number's exact value as text, without going through a double: 1, 1.0 and
 * 10e-1 give the same key, 12345678901234567890 and ...891 do not.
 */
function numberValue(value: JsonValue): string {
  const text = numberText(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return text;
  const fraction = match[3] ?? "";
  const digits = (match[2]! + fraction).replace(/^0+/, "");
  const mantissa = digits.replace(/0+$/, "");
  if (!mantissa) return "0";
  const exponent =
    BigInt(match[4] ?? "0") -
    BigInt(fraction.length) +
    BigInt(digits.length - mantissa.length);
  return `${match[1]}${mantissa}e${exponent}`;
}

/** RFC 6902 `test` equality: as {@link jsonEqual}, but numbers compare by value, so 1 equals 1.0. */
export function jsonValueEqual(
  left: JsonValue | undefined,
  right: JsonValue | undefined,
): boolean {
  return equal(left, right, undefined, numberValue);
}

function equal(
  left: JsonValue | undefined,
  right: JsonValue | undefined,
  flags: Flags | undefined,
  number: (value: JsonValue) => string,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  const kind = kindOf(left);
  if (kind !== kindOf(right)) return false;
  if (kind === "number") return number(left) === number(right);
  if (kind === "array") {
    const a = left as JsonValue[];
    const b = right as JsonValue[];
    return (
      a.length === b.length &&
      a.every((item, i) => equal(item, b[i], flags, number))
    );
  }
  if (kind === "object") {
    const a = left as JsonObject;
    const b = right as JsonObject;
    const keys = Object.keys(a);
    const other = Object.keys(b);
    if (keys.length !== other.length) return false;
    let ordered = true;
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      if (!Object.hasOwn(b, key) || !equal(a[key], b[key], flags, number))
        return false;
      if (other[i] !== key) ordered = false;
    }
    if (!ordered && flags) flags.keyOrderDiffers = true;
    return true;
  }
  return false;
}
