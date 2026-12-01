import { LosslessNumber } from "lossless-json";
import { comparisonSteps, compareJson } from "./compare";
import { jsonValueEqual } from "./json-equal";
import { decodeJsonPointerSegment, toJsonPointer } from "./paths";
import type { JsonObject, JsonValue } from "./types";

export type JsonDiffOperation = "add" | "remove" | "replace";

export interface JsonDiff {
  readonly op: JsonDiffOperation;
  readonly path: string;
  readonly value?: JsonValue;
  readonly from?: JsonValue;
}

export type JsonPatchOperation =
  | {
      readonly op: "add" | "replace";
      readonly path: string;
      readonly value: JsonValue;
    }
  | { readonly op: "remove"; readonly path: string }
  | { readonly op: "test"; readonly path: string; readonly value: JsonValue }
  | {
      readonly op: "copy" | "move";
      readonly from: string;
      readonly path: string;
    };

/**
 * The structural diff as patch-ordered steps; a flattening of compareJson, so
 * the CLI and VS Code report what Compare shows (array items matched in order).
 */
export function diffJson(
  left: JsonValue,
  right: JsonValue,
  root = "",
): readonly JsonDiff[] {
  return comparisonSteps(compareJson(left, right), root);
}

function segments(path: string): string[] {
  if (path === "") return [];
  if (!path.startsWith("/")) throw new Error(`Invalid JSON Pointer: ${path}`);
  return path.slice(1).split("/").map(decodeJsonPointerSegment);
}

/** Writes an own member; an assignment to "__proto__" would set the prototype and drop the member. */
function setMember(target: JsonObject, key: string, value: JsonValue) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function clone(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(clone);
  if (
    value !== null &&
    typeof value === "object" &&
    !(value instanceof LosslessNumber)
  ) {
    const result: JsonObject = {};
    for (const [key, child] of Object.entries(value))
      setMember(result, key, clone(child));
    return result;
  }
  return value;
}

/** An RFC 6901 array index: "0" or digits without a leading zero; anything else is NaN. */
function arrayIndex(token: string): number {
  return /^(0|[1-9]\d*)$/.test(token) ? Number(token) : NaN;
}

function read(value: JsonValue, path: string): JsonValue {
  let current = value;
  for (const segment of segments(path)) {
    if (Array.isArray(current)) {
      const index = arrayIndex(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length)
        throw new Error(`JSON Patch path not found: ${path}`);
      current = current[index]!;
    } else if (
      current !== null &&
      typeof current === "object" &&
      !(current instanceof LosslessNumber)
    ) {
      // Own members only: "toString" or "__proto__" must not resolve through the prototype.
      if (!Object.hasOwn(current, segment))
        throw new Error(`JSON Patch path not found: ${path}`);
      current = (current as JsonObject)[segment]!;
    } else throw new Error(`JSON Patch path not found: ${path}`);
  }
  return current;
}

function parent(
  value: JsonValue,
  path: string,
): { target: JsonValue; key: string } {
  const parts = segments(path);
  const key = parts.pop();
  if (key === undefined)
    throw new Error("JSON Patch path must not be empty here");
  return { target: read(value, toJsonPointer(parts)), key };
}

function addAt(value: JsonValue, path: string, next: JsonValue): JsonValue {
  const parts = segments(path);
  if (!parts.length) return clone(next);
  const { target, key } = parent(value, path);
  if (Array.isArray(target)) {
    if (key === "-") target.push(clone(next));
    else {
      const index = arrayIndex(key);
      if (!Number.isInteger(index) || index < 0 || index > target.length)
        throw new Error(`Invalid array index: ${key}`);
      target.splice(index, 0, clone(next));
    }
  } else if (
    target !== null &&
    typeof target === "object" &&
    !(target instanceof LosslessNumber)
  ) {
    setMember(target as JsonObject, key, clone(next));
  } else throw new Error(`Cannot add at ${path}`);
  return value;
}

/** RFC 6902 replace: the target must exist, and an array element is overwritten, not inserted before. */
function replaceAt(value: JsonValue, path: string, next: JsonValue): JsonValue {
  if (path === "") return clone(next);
  read(value, path);
  const { target, key } = parent(value, path);
  if (Array.isArray(target)) target[arrayIndex(key)] = clone(next);
  else setMember(target as JsonObject, key, clone(next));
  return value;
}

function removeAt(value: JsonValue, path: string): JsonValue {
  const { target, key } = parent(value, path);
  if (Array.isArray(target)) {
    const index = arrayIndex(key);
    if (!Number.isInteger(index) || index < 0 || index >= target.length)
      throw new Error(`Invalid array index: ${key}`);
    target.splice(index, 1);
  } else if (
    target !== null &&
    typeof target === "object" &&
    !(target instanceof LosslessNumber)
  ) {
    if (!Object.hasOwn(target, key))
      throw new Error(`JSON Patch path not found: ${path}`);
    delete (target as JsonObject)[key];
  } else throw new Error(`Cannot remove at ${path}`);
  return value;
}

export function applyJsonPatch(
  input: JsonValue,
  operations: readonly JsonPatchOperation[],
): JsonValue {
  let result = clone(input);
  for (const operation of operations) {
    if (operation.op === "test") {
      if (!jsonValueEqual(read(result, operation.path), operation.value))
        throw new Error(`JSON Patch test failed at ${operation.path}`);
      continue;
    }
    if (operation.op === "copy") {
      result = addAt(result, operation.path, read(result, operation.from));
      continue;
    }
    if (operation.op === "move") {
      const moved = read(result, operation.from);
      result = removeAt(result, operation.from);
      result = addAt(result, operation.path, moved);
      continue;
    }
    if (operation.op === "remove") result = removeAt(result, operation.path);
    else if (operation.op === "add")
      result = addAt(result, operation.path, operation.value);
    else if (operation.op === "replace")
      result = replaceAt(result, operation.path, operation.value);
  }
  return result;
}

/**
 * Convert the structural diff produced by {@link diffJson} into an
 * RFC 6902 JSON Patch document that can be applied with {@link applyJsonPatch}.
 */
export function toJsonPatch(
  diffs: readonly JsonDiff[],
): readonly JsonPatchOperation[] {
  return diffs.map((change) => {
    if (change.op === "remove")
      return { op: "remove", path: change.path } as const;
    return {
      op: change.op,
      path: change.path,
      value: change.value as JsonValue,
    } as const;
  });
}
