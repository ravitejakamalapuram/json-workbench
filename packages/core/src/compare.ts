// Semantic comparison of two parsed JSON values (docs/design/compare.md,
// sections 1 to 3). The result is a tree whose unchanged members are runs, so
// its size follows the changes and their ancestors, not the documents.
import { isLosslessNumber } from "lossless-json";
import type { JsonPatchOperation } from "./diff";
import { encodeJsonPointerSegment } from "./paths";
import type { JsonObject, JsonValue } from "./types";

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

export type CompareOptions = {
  /** Largest weighted-LCS table (left × right elements after trimming); larger regions use anchors. */
  readonly dpCells?: number;
  /** Replaces the structural hash; tests use it to force collisions. */
  readonly hash?: (value: JsonValue) => number;
};

/** One step of an array alignment, in order. */
export type AlignOp =
  | {
      readonly kind: "same";
      readonly left: number;
      readonly right: number;
      readonly count: number;
    }
  | { readonly kind: "pair"; readonly left: number; readonly right: number }
  | { readonly kind: "removed"; readonly left: number }
  | { readonly kind: "added"; readonly right: number };

export type ValueKind =
  "object" | "array" | "string" | "number" | "boolean" | "null";

const DP_CELLS = 65_536;
/** Similarity reads at most this many direct members of each element, so one table cell costs a bounded amount. */
const SIMILARITY_MEMBERS = 64;
const EXACT = 1_000;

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

type Flags = { keyOrderDiffers: boolean };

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

// ------------------------------------------------------------------ hashing

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function hashString(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1)
    h = Math.imul(h ^ text.charCodeAt(i), 16_777_619);
  return fmix(h);
}

/** 32-bit hash of the canonical form: member order does not enter it, numbers enter by their text. Only a filter: jsonEqual judges. */
function hashValue(value: JsonValue): number {
  switch (kindOf(value)) {
    case "null":
      return 0x9e3779b9;
    case "boolean":
      return value ? 0x7f4a7c15 : 0x1b873593;
    case "number":
      return hashString(numberText(value), 0x811c9dc5);
    case "string":
      return hashString(value as string, 0x01000193);
    case "array": {
      let h = 0x2545f491;
      for (const item of value as JsonValue[])
        h = Math.imul(h ^ hashValue(item), 16_777_619);
      return fmix(h ^ (value as JsonValue[]).length);
    }
    default: {
      let sum = 0;
      for (const [key, child] of Object.entries(value as JsonObject))
        sum =
          (sum +
            fmix(
              hashString(key, 0x27d4eb2f) ^
                Math.imul(hashValue(child), 0x165667b1),
            )) >>>
          0;
      return fmix(sum ^ 0x6a09e667);
    }
  }
}

/** What one element of an aligned array contributes: its hash and, for containers, its first members' hashes. */
type Element = {
  readonly hash: number;
  readonly kind: ValueKind;
  readonly names?: Map<string, number>;
  readonly items?: readonly number[];
  readonly size: number;
};

function describe(
  value: JsonValue,
  hash: (value: JsonValue) => number,
): Element {
  const kind = kindOf(value);
  if (kind === "object") {
    const entries = Object.entries(value as JsonObject);
    const names = new Map<string, number>();
    for (const [key, child] of entries.slice(0, SIMILARITY_MEMBERS))
      names.set(key, hash(child));
    return { hash: hash(value), kind, names, size: entries.length };
  }
  if (kind === "array") {
    const array = value as JsonValue[];
    const items = array.slice(0, SIMILARITY_MEMBERS).map(hash);
    return { hash: hash(value), kind, items, size: array.length };
  }
  return { hash: hash(value), kind, size: 0 };
}

/** Share of equal direct members, 0 to 1; 0 for anything but two objects or two arrays. */
function similarity(a: Element, b: Element): number {
  if (a.names && b.names) {
    let shared = 0;
    let equal = 0;
    for (const [key, h] of a.names) {
      const other = b.names.get(key);
      if (other === undefined) continue;
      shared += 1;
      if (other === h) equal += 1;
    }
    const union = a.names.size + b.names.size - shared;
    return union ? equal / union : 0;
  }
  if (a.items && b.items) {
    const longer = Math.max(a.items.length, b.items.length);
    let equal = 0;
    for (let i = 0; i < Math.min(a.items.length, b.items.length); i += 1)
      if (a.items[i] === b.items[i]) equal += 1;
    return longer ? equal / longer : 0;
  }
  return 0;
}

// ---------------------------------------------------------------- alignment

type Aligner = {
  readonly left: readonly JsonValue[];
  readonly right: readonly JsonValue[];
  readonly l: readonly Element[];
  readonly r: readonly Element[];
  readonly cells: number;
  readonly flags: Flags;
  readonly out: AlignOp[];
};

function equalAt(a: Aligner, i: number, j: number): boolean {
  return (
    a.l[i]!.hash === a.r[j]!.hash && jsonEqual(a.left[i], a.right[j], a.flags)
  );
}

function pushSame(out: AlignOp[], left: number, right: number, count: number) {
  if (count <= 0) return;
  const last = out.at(-1);
  if (
    last?.kind === "same" &&
    last.left + last.count === left &&
    last.right + last.count === right
  )
    out[out.length - 1] = { ...last, count: last.count + count };
  else out.push({ kind: "same", left, right, count });
}

/** Unpaired elements between two pairs: in place when the counts match, otherwise removed then added. */
function gap(a: Aligner, l0: number, l1: number, r0: number, r1: number) {
  if (l1 - l0 === r1 - r0) {
    for (let k = 0; k < l1 - l0; k += 1)
      a.out.push({ kind: "pair", left: l0 + k, right: r0 + k });
    return;
  }
  for (let i = l0; i < l1; i += 1) a.out.push({ kind: "removed", left: i });
  for (let j = r0; j < r1; j += 1) a.out.push({ kind: "added", right: j });
}

/** Aligns left[l0, l1) with right[r0, r1) in order (section 2 of the design). */
function region(a: Aligner, l0: number, l1: number, r0: number, r1: number) {
  let head = 0;
  while (l0 + head < l1 && r0 + head < r1 && equalAt(a, l0 + head, r0 + head))
    head += 1;
  let tail = 0;
  while (
    l1 - tail > l0 + head &&
    r1 - tail > r0 + head &&
    equalAt(a, l1 - tail - 1, r1 - tail - 1)
  )
    tail += 1;
  pushSame(a.out, l0, r0, head);
  const [ls, le, rs, re] = [l0 + head, l1 - tail, r0 + head, r1 - tail];
  if (ls === le || rs === re) gap(a, ls, le, rs, re);
  else if ((le - ls) * (re - rs) <= a.cells) table(a, ls, le, rs, re);
  else anchored(a, ls, le, rs, re);
  pushSame(a.out, le, re, tail);
}

function weight(a: Aligner, i: number, j: number): number {
  if (equalAt(a, i, j)) return EXACT;
  const score = similarity(a.l[i]!, a.r[j]!);
  if (score < 0.5) return 0;
  // 500 to 999: a similar pair never outweighs an exact one.
  return 500 + Math.min(499, Math.floor((score - 0.5) * 2 * 499));
}

/** Weighted longest common subsequence over a small region. */
function table(a: Aligner, l0: number, l1: number, r0: number, r1: number) {
  const n = l1 - l0;
  const m = r1 - r0;
  const width = m + 1;
  const score = new Int32Array((n + 1) * width);
  const weights = new Int16Array(n * m);
  for (let i = 1; i <= n; i += 1)
    for (let j = 1; j <= m; j += 1) {
      const w = weight(a, l0 + i - 1, r0 + j - 1);
      weights[(i - 1) * m + j - 1] = w;
      const skip = Math.max(
        score[(i - 1) * width + j]!,
        score[i * width + j - 1]!,
      );
      score[i * width + j] =
        w > 0 ? Math.max(skip, score[(i - 1) * width + j - 1]! + w) : skip;
    }
  // Walk back from the end, preferring a pair on ties, then dropping a left element.
  const pairs: [number, number, boolean][] = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const w = weights[(i - 1) * m + j - 1]!;
    const here = score[i * width + j]!;
    if (w > 0 && here === score[(i - 1) * width + j - 1]! + w) {
      pairs.push([l0 + i - 1, r0 + j - 1, w === EXACT]);
      i -= 1;
      j -= 1;
    } else if (here === score[(i - 1) * width + j]!) i -= 1;
    else j -= 1;
  }
  pairs.reverse();
  let li = l0;
  let rj = r0;
  for (const [pl, pr, exact] of pairs) {
    gap(a, li, pl, rj, pr);
    if (exact) pushSame(a.out, pl, pr, 1);
    else a.out.push({ kind: "pair", left: pl, right: pr });
    li = pl + 1;
    rj = pr + 1;
  }
  gap(a, li, l1, rj, r1);
}

/** Large region: split on elements unique on both sides and equal, in increasing order on both. */
function anchored(a: Aligner, l0: number, l1: number, r0: number, r1: number) {
  const counts = (elements: readonly Element[], from: number, to: number) => {
    const seen = new Map<number, number>();
    for (let k = from; k < to; k += 1) {
      const h = elements[k]!.hash;
      seen.set(h, seen.has(h) ? -1 : k);
    }
    return seen;
  };
  const left = counts(a.l, l0, l1);
  const right = counts(a.r, r0, r1);
  const candidates: [number, number][] = [];
  for (const [h, i] of left) {
    const j = right.get(h);
    if (
      i >= 0 &&
      j !== undefined &&
      j >= 0 &&
      jsonEqual(a.left[i], a.right[j], a.flags)
    )
      candidates.push([i, j]);
  }
  candidates.sort((x, y) => x[0] - y[0]);
  const anchors = increasing(candidates);
  if (!anchors.length) {
    // The stated fallback: pair by position, then the rest added or removed.
    const shared = Math.min(l1 - l0, r1 - r0);
    for (let k = 0; k < shared; k += 1)
      if (equalAt(a, l0 + k, r0 + k)) pushSame(a.out, l0 + k, r0 + k, 1);
      else a.out.push({ kind: "pair", left: l0 + k, right: r0 + k });
    gap(a, l0 + shared, l1, r0 + shared, r1);
    return;
  }
  let li = l0;
  let rj = r0;
  for (const [i, j] of anchors) {
    region(a, li, i, rj, j);
    pushSame(a.out, i, j, 1);
    li = i + 1;
    rj = j + 1;
  }
  region(a, li, l1, rj, r1);
}

/** Longest subsequence of pairs (sorted by left) whose right indexes increase; n log n. */
function increasing(pairs: readonly [number, number][]): [number, number][] {
  const tails: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k += 1) {
    const value = pairs[k]![1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]![1] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) previous[k] = tails[lo - 1]!;
    tails[lo] = k;
  }
  const result: [number, number][] = [];
  for (let k = tails.at(-1) ?? -1; k >= 0; k = previous[k]!)
    result.push(pairs[k]!);
  return result.reverse();
}

function aligner(
  left: readonly JsonValue[],
  right: readonly JsonValue[],
  options: CompareOptions,
  flags: Flags,
): Aligner {
  // Hashes live for this alignment only: a map of every container to its hash could pass the memory budget.
  const hash = options.hash ?? hashValue;
  return {
    left,
    right,
    l: left.map((value) => describe(value, hash)),
    r: right.map((value) => describe(value, hash)),
    cells: options.dpCells ?? DP_CELLS,
    flags,
    out: [],
  };
}

/** Aligns two arrays in order; exported for the tests. */
export function alignArrays(
  left: readonly JsonValue[],
  right: readonly JsonValue[],
  options: CompareOptions = {},
): readonly AlignOp[] {
  const a = aligner(left, right, options, { keyOrderDiffers: false });
  region(a, 0, left.length, 0, right.length);
  return a.out;
}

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
    else following.set(anchor, [...(following.get(anchor) ?? []), key]);
    previous = key;
  }
  const order = [...head];
  for (const key of Object.keys(left))
    order.push(key, ...(following.get(key) ?? []));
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
