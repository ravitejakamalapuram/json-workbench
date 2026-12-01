// Semantic comparison of two parsed JSON values (docs/design/compare.md,
// sections 1 to 3). The result is a tree whose unchanged members are runs, so
// its size follows the changes and their ancestors, not the documents.
import { aligner, region, type CompareOptions } from "./align";
import type { JsonPatchOperation } from "./diff";
import { jsonEqual, kindOf, type Flags } from "./json-equal";
import { encodeJsonPointerSegment } from "./paths";
import type { JsonObject, JsonValue } from "./types";

export { alignArrays, type AlignOp, type CompareOptions } from "./align";
export { jsonEqual, kindOf, numberText, type ValueKind } from "./json-equal";

export type DiffEntry = {
  /** Member name under an object; null for array elements and the root. */
  readonly key: string | null;
  /** Position in the left and right array; null where that side has none, and under objects. */
  readonly leftIndex: number | null;
  readonly rightIndex: number | null;
  /** References into the compared values, never copies. Absent on the side that has nothing. */
  readonly left?: JsonValue;
  readonly right?: JsonValue;
};

export type DiffNode = DiffEntry &
  (
    | { readonly kind: "changed" | "added" | "removed" }
    | {
        readonly kind: "nested";
        readonly container: "object" | "array";
        readonly children: readonly DiffChild[];
        /** Changes below this node. */
        readonly changes: number;
      }
  );

/** Consecutive unchanged members of one container: names for an object, a range for an array. */
export type SameRun = {
  readonly kind: "same";
  readonly count: number;
  readonly keys?: readonly string[];
  readonly leftStart?: number;
  readonly rightStart?: number;
};

export type DiffChild = DiffNode | SameRun;

export type JsonComparison = {
  /** null when the two values are equal. */
  readonly root: DiffNode | null;
  readonly summary: {
    readonly changed: number;
    readonly added: number;
    readonly removed: number;
  };
  /** Values on each side (every scalar and container counts one). */
  readonly values: { readonly left: number; readonly right: number };
  /** Some object pair lists its shared names in a different order. */
  readonly keyOrderDiffers: boolean;
};

// --------------------------------------------------------------- comparison

type Context = { readonly options: CompareOptions; readonly flags: Flags };
type Position = {
  key: string | null;
  leftIndex: number | null;
  rightIndex: number | null;
};

function countChanges(children: readonly DiffChild[]): number {
  let total = 0;
  for (const child of children)
    if (child.kind === "nested") total += child.changes;
    else if (child.kind !== "same") total += 1;
  return total;
}

/** Object members in the left order; a right-only name goes right after its right-side neighbour, or first. */
function memberOrder(left: JsonObject, right: JsonObject): string[] {
  const head: string[] = [];
  const following = new Map<string, string[]>();
  const anchorOf = new Map<string, string | null>();
  let previous: string | null = null;
  for (const key of Object.keys(right)) {
    if (Object.hasOwn(left, key)) {
      previous = key;
      continue;
    }
    const anchor =
      previous === null
        ? null
        : Object.hasOwn(left, previous)
          ? previous
          : anchorOf.get(previous)!;
    anchorOf.set(key, anchor);
    if (anchor === null) head.push(key);
    else {
      // Append in place: copying the list per key made this quadratic.
      const list = following.get(anchor);
      if (list) list.push(key);
      else following.set(anchor, [key]);
    }
    previous = key;
  }
  const order = [...head];
  for (const key of Object.keys(left)) {
    order.push(key);
    // A loop, not a spread: spreading 200,000 keys into push overflows the stack.
    for (const added of following.get(key) ?? []) order.push(added);
  }
  return order;
}

function compareObjects(
  left: JsonObject,
  right: JsonObject,
  context: Context,
): DiffChild[] {
  const children: DiffChild[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length)
      children.push({ kind: "same", count: run.length, keys: run });
    run = [];
  };
  const leftKeys = Object.keys(left);
  const shared = leftKeys.filter((key) => Object.hasOwn(right, key));
  const rightShared = Object.keys(right).filter((key) =>
    Object.hasOwn(left, key),
  );
  if (shared.some((key, i) => rightShared[i] !== key))
    context.flags.keyOrderDiffers = true;
  for (const key of memberOrder(left, right)) {
    const at: Position = { key, leftIndex: null, rightIndex: null };
    const inLeft = Object.hasOwn(left, key);
    const inRight = Object.hasOwn(right, key);
    let node: DiffNode | null;
    if (inLeft && inRight)
      node = compareValues(left[key]!, right[key]!, at, context);
    else if (inLeft) node = { ...at, kind: "removed", left: left[key]! };
    else node = { ...at, kind: "added", right: right[key]! };
    if (node === null) run.push(key);
    else {
      flush();
      children.push(node);
    }
  }
  flush();
  return children;
}

function compareArrays(
  left: JsonValue[],
  right: JsonValue[],
  context: Context,
): DiffChild[] {
  const a = aligner(left, right, context.options, context.flags);
  region(a, 0, left.length, 0, right.length);
  const children: DiffChild[] = [];
  const same = (leftStart: number, rightStart: number, count: number) => {
    const last = children.at(-1);
    if (
      last?.kind === "same" &&
      last.leftStart! + last.count === leftStart &&
      last.rightStart! + last.count === rightStart
    )
      children[children.length - 1] = { ...last, count: last.count + count };
    else children.push({ kind: "same", count, leftStart, rightStart });
  };
  for (const op of a.out) {
    if (op.kind === "same") same(op.left, op.right, op.count);
    else if (op.kind === "removed")
      children.push({
        key: null,
        leftIndex: op.left,
        rightIndex: null,
        kind: "removed",
        left: left[op.left]!,
      });
    else if (op.kind === "added")
      children.push({
        key: null,
        leftIndex: null,
        rightIndex: op.right,
        kind: "added",
        right: right[op.right]!,
      });
    else {
      const at = { key: null, leftIndex: op.left, rightIndex: op.right };
      const node = compareValues(left[op.left]!, right[op.right]!, at, context);
      if (node) children.push(node);
      else same(op.left, op.right, 1);
    }
  }
  return children;
}

function compareValues(
  left: JsonValue,
  right: JsonValue,
  at: Position,
  context: Context,
): DiffNode | null {
  const kind = kindOf(left);
  if (kind !== kindOf(right)) return { ...at, kind: "changed", left, right };
  if (kind !== "object" && kind !== "array")
    return jsonEqual(left, right)
      ? null
      : { ...at, kind: "changed", left, right };
  const children =
    kind === "object"
      ? compareObjects(left as JsonObject, right as JsonObject, context)
      : compareArrays(left as JsonValue[], right as JsonValue[], context);
  const changes = countChanges(children);
  if (!changes) return null;
  return {
    ...at,
    kind: "nested",
    container: kind,
    children,
    changes,
    left,
    right,
  };
}

function countValues(value: JsonValue): number {
  const kind = kindOf(value);
  if (kind === "array") {
    let total = 1;
    for (const item of value as JsonValue[]) total += countValues(item);
    return total;
  }
  if (kind === "object") {
    let total = 1;
    for (const child of Object.values(value as JsonObject))
      total += countValues(child);
    return total;
  }
  return 1;
}

export function compareJson(
  left: JsonValue,
  right: JsonValue,
  options: CompareOptions = {},
): JsonComparison {
  const flags: Flags = { keyOrderDiffers: false };
  const root = compareValues(
    left,
    right,
    { key: null, leftIndex: null, rightIndex: null },
    { options, flags },
  );
  const summary = { changed: 0, added: 0, removed: 0 };
  const tally = (node: DiffNode) => {
    if (node.kind === "nested") {
      for (const child of node.children)
        if (child.kind !== "same") tally(child);
    } else summary[node.kind] += 1;
  };
  if (root) tally(root);
  return {
    root,
    summary,
    values: { left: countValues(left), right: countValues(right) },
    keyOrderDiffers: flags.keyOrderDiffers,
  };
}

// -------------------------------------------------------------------- patch

/** One patch step with the value it replaces or removes, for diffJson. */
export type PatchStep = {
  readonly op: "add" | "remove" | "replace";
  readonly path: string;
  readonly value?: JsonValue;
  readonly from?: JsonValue;
};

/**
 * Patch steps in an order that applies: in an array, removes from the highest
 * left index, then adds from the lowest right index, then the paired children
 * at their right indexes, which is where they are once the array has the
 * right side's layout.
 */
export function comparisonSteps(
  comparison: JsonComparison,
  root = "",
): PatchStep[] {
  const steps: PatchStep[] = [];
  const emit = (node: DiffNode, path: string) => {
    if (node.kind !== "nested") {
      if (node.kind === "changed")
        steps.push({
          op: "replace",
          path,
          from: node.left!,
          value: node.right!,
        });
      else if (node.kind === "added")
        steps.push({ op: "add", path, value: node.right! });
      else steps.push({ op: "remove", path, from: node.left! });
    } else if (node.container === "object") {
      for (const child of node.children)
        if (child.kind !== "same")
          emit(child, `${path}/${encodeJsonPointerSegment(child.key!)}`);
    } else {
      const nodes = node.children.filter(
        (child): child is DiffNode => child.kind !== "same",
      );
      const removed = nodes.filter((child) => child.kind === "removed");
      for (let k = removed.length - 1; k >= 0; k -= 1)
        emit(removed[k]!, `${path}/${removed[k]!.leftIndex}`);
      for (const child of nodes)
        if (child.kind === "added") emit(child, `${path}/${child.rightIndex}`);
      for (const child of nodes)
        if (child.kind === "changed" || child.kind === "nested")
          emit(child, `${path}/${child.rightIndex}`);
    }
  };
  if (comparison.root) emit(comparison.root, root);
  return steps;
}

/** RFC 6902 operations that turn the left value into the right one. */
export function comparisonToPatch(
  comparison: JsonComparison,
): readonly JsonPatchOperation[] {
  return comparisonSteps(comparison).map((step) =>
    step.op === "remove"
      ? { op: "remove", path: step.path }
      : { op: step.op, path: step.path, value: step.value! },
  );
}
