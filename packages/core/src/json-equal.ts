// Equality of two parsed JSON values: type first, then text, so a string
// never equals a number and numbers compare by their exact lexeme.
import { isLosslessNumber } from "lossless-json";
import type { JsonObject, JsonValue } from "./types";

export type ValueKind =
  "object" | "array" | "string" | "number" | "boolean" | "null";

export function kindOf(value: JsonValue): ValueKind {
  if (value === null) return "null";
  if (isLosslessNumber(value) || typeof value === "number") return "number";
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
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  const kind = kindOf(left);
  if (kind !== kindOf(right)) return false;
  if (kind === "number") return numberText(left) === numberText(right);
  if (kind === "array") {
    const a = left as JsonValue[];
    const b = right as JsonValue[];
    return (
      a.length === b.length &&
      a.every((item, i) => jsonEqual(item, b[i], flags))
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
      if (!Object.hasOwn(b, key) || !jsonEqual(a[key], b[key], flags))
        return false;
      if (other[i] !== key) ordered = false;
    }
    if (!ordered && flags) flags.keyOrderDiffers = true;
    return true;
  }
  return false;
}
