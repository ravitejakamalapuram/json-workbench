// Array alignment for compareJson (docs/design/compare.md, section 2): trim
// the equal ends, then a weighted longest common subsequence on small regions
// and unique-hash anchors on large ones. Pairs never cross, so a moved element
// is one removed and one added.
import type { JsonObject, JsonValue } from "./types";
import {
  jsonEqual,
  kindOf,
  numberText,
  type Flags,
  type ValueKind,
} from "./json-equal";

export type CompareOptions = {
  /** Largest weighted-LCS table (left × right elements after trimming); larger regions use anchors. */
  readonly dpCells?: number;
  /** Table cells one array may spend in all; past it, regions use anchors. Bounds many small regions as dpCells bounds one. */
  readonly dpBudget?: number;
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

const DP_CELLS = 65_536;
/** About a second of table work on wide records; past it, many small regions between anchors stop being a table each. */
const DP_BUDGET = 8 * DP_CELLS;
/** Members of the first element tried as a record identity (an "id") when no element is unchanged. */
const IDENTITY_MEMBERS = 8;
/** Similarity reads at most this many direct members of each element, so one table cell costs a bounded amount. */
const SIMILARITY_MEMBERS = 64;
const EXACT = 1_000;
/**
 * Anchor scans may read each element this many times in all; past it, regions pair by position.
 * Identity scans are not charged: each follows a charged anchor scan and reads its region at most IDENTITY_MEMBERS times.
 */
const SCAN_PASSES = 4;
/** Nested anchor scans deeper than this pair by position, so a chain of one-anchor regions cannot overflow the stack. */
const SCAN_DEPTH = 256;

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
  /** Table cells this array may still spend. */
  budget: number;
  /** Elements anchor scans may still read, and how deeply they are nested now. */
  scan: number;
  depth: number;
  readonly flags: Flags;
  readonly out: AlignOp[];
};

/** Equal elements; `note` records key order, so only pairs the alignment emits set the flag. */
function equalAt(a: Aligner, i: number, j: number, note = true): boolean {
  return (
    a.l[i]!.hash === a.r[j]!.hash &&
    jsonEqual(a.left[i], a.right[j], note ? a.flags : undefined)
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
export function region(
  a: Aligner,
  l0: number,
  l1: number,
  r0: number,
  r1: number,
) {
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
  else if ((le - ls) * (re - rs) <= Math.min(a.cells, a.budget)) {
    a.budget -= (le - ls) * (re - rs);
    table(a, ls, le, rs, re);
  } else anchored(a, ls, le, rs, re);
  pushSame(a.out, le, re, tail);
}

/** EXACT for an equal pair, 500 to 999 for a similar one, 0 otherwise. */
function weight(a: Aligner, i: number, j: number): number {
  if (equalAt(a, i, j, false)) return EXACT;
  const score = similarity(a.l[i]!, a.r[j]!);
  if (score < 0.5) return 0;
  return 500 + Math.min(499, Math.floor((score - 0.5) * 2 * 499));
}

/** Weighted longest common subsequence over a small region. */
function table(a: Aligner, l0: number, l1: number, r0: number, r1: number) {
  const n = l1 - l0;
  const m = r1 - r0;
  const width = m + 1;
  const score = new Float64Array((n + 1) * width);
  const weights = new Int32Array(n * m);
  // Exact pairs come first (section 2): an exact pair outweighs every similar
  // pair the region could hold together, so the sum is lexicographic. With
  // 1,000, two similar pairs beat one exact pair and a shifted list read as all changed.
  const exact = (Math.min(n, m) + 1) * EXACT;
  for (let i = 1; i <= n; i += 1)
    for (let j = 1; j <= m; j += 1) {
      const found = weight(a, l0 + i - 1, r0 + j - 1);
      const w = found === EXACT ? exact : found;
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
      pairs.push([l0 + i - 1, r0 + j - 1, w === exact]);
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
    if (exact) {
      equalAt(a, pl, pr);
      pushSame(a.out, pl, pr, 1);
    } else a.out.push({ kind: "pair", left: pl, right: pr });
    li = pl + 1;
    rj = pr + 1;
  }
  gap(a, li, l1, rj, r1);
}

/** Large region: split on elements unique on both sides and equal, in increasing order on both. */
function anchored(a: Aligner, l0: number, l1: number, r0: number, r1: number) {
  const size = l1 - l0 + r1 - r0;
  if (a.scan < size || a.depth >= SCAN_DEPTH) {
    positional(a, l0, l1, r0, r1);
    return;
  }
  a.scan -= size;
  a.depth += 1;
  scanAnchors(a, l0, l1, r0, r1);
  a.depth -= 1;
}

/** The stated fallback: pair by position, then the rest added or removed. */
function positional(
  a: Aligner,
  l0: number,
  l1: number,
  r0: number,
  r1: number,
) {
  const shared = Math.min(l1 - l0, r1 - r0);
  for (let k = 0; k < shared; k += 1)
    if (equalAt(a, l0 + k, r0 + k)) pushSame(a.out, l0 + k, r0 + k, 1);
    else a.out.push({ kind: "pair", left: l0 + k, right: r0 + k });
  gap(a, l0 + shared, l1, r0 + shared, r1);
}

function scanAnchors(
  a: Aligner,
  l0: number,
  l1: number,
  r0: number,
  r1: number,
) {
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
    if (i >= 0 && j !== undefined && j >= 0 && jsonEqual(a.left[i], a.right[j]))
      candidates.push([i, j]);
  }
  candidates.sort((x, y) => x[0] - y[0]);
  const anchors = increasing(candidates);
  if (!anchors.length) {
    if (!identityAnchored(a, l0, l1, r0, r1)) positional(a, l0, l1, r0, r1);
    return;
  }
  let li = l0;
  let rj = r0;
  for (const [i, j] of anchors) {
    region(a, li, i, rj, j);
    equalAt(a, i, j);
    pushSame(a.out, i, j, 1);
    li = i + 1;
    rj = j + 1;
  }
  region(a, li, l1, rj, r1);
}

/**
 * No element is unchanged, as when every record of a page was edited: pair
 * records by a member whose value is unique on each side (an "id"), so an
 * insert does not shift every later pair. False when no member works.
 */
function identityAnchored(
  a: Aligner,
  l0: number,
  l1: number,
  r0: number,
  r1: number,
): boolean {
  const first = a.l[l0]!.names;
  if (!first) return false;
  const counts = (
    elements: readonly Element[],
    from: number,
    to: number,
    name: string,
  ) => {
    const seen = new Map<number, number>();
    for (let k = from; k < to; k += 1) {
      const h = elements[k]!.names?.get(name);
      if (h !== undefined) seen.set(h, seen.has(h) ? -1 : k);
    }
    return seen;
  };
  const shorter = Math.min(l1 - l0, r1 - r0);
  for (const name of [...first.keys()].slice(0, IDENTITY_MEMBERS)) {
    const left = counts(a.l, l0, l1, name);
    const right = counts(a.r, r0, r1, name);
    const candidates: [number, number][] = [];
    for (const [h, i] of left) {
      const j = right.get(h);
      if (i >= 0 && j !== undefined && j >= 0) candidates.push([i, j]);
    }
    // A member that pairs fewer than half the records is not an identity.
    if (candidates.length * 2 < shorter) continue;
    candidates.sort((x, y) => x[0] - y[0]);
    const anchors = increasing(candidates);
    let li = l0;
    let rj = r0;
    for (const [i, j] of anchors) {
      region(a, li, i, rj, j);
      if (equalAt(a, i, j)) pushSame(a.out, i, j, 1);
      else a.out.push({ kind: "pair", left: i, right: j });
      li = i + 1;
      rj = j + 1;
    }
    region(a, li, l1, rj, r1);
    return true;
  }
  return false;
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

export function aligner(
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
    budget: options.dpBudget ?? DP_BUDGET,
    scan: SCAN_PASSES * (left.length + right.length),
    depth: 0,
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
