// RFC 9535 JSONPath evaluator over the core's lossless values. Nodes are
// produced lazily, in the RFC's document order, so a capped query stops early.
import { LosslessNumber } from "lossless-json";
import {
  JsonPathLimitError,
  JsonPathSyntaxError,
  MAX_SEGMENTS,
  parseJsonPathQuery,
  type JsonPathExpr,
  type JsonPathQuery,
  type JsonPathSelector,
} from "./jsonpath-parse";
import { iRegexpSource } from "./iregexp";
import type { JsonPathSegment } from "./paths";
import type { JsonNumber, JsonObject, JsonValue } from "./types";

export { JsonPathLimitError, JsonPathSyntaxError };
export type { JsonPathQuery };

export type JsonPathParseResult =
  | { readonly ok: true; readonly ast: JsonPathQuery }
  | { readonly ok: false; readonly message: string; readonly column: number };

export interface JsonPathMatch {
  readonly pointer: JsonPathSegment[];
  readonly value: JsonValue;
}

export interface JsonPathResult {
  readonly matches: JsonPathMatch[];
  /** True when more nodes matched than `limit`. */
  readonly capped: boolean;
}

export function parseJsonPath(text: string): JsonPathParseResult {
  try {
    return { ok: true, ast: parseJsonPathQuery(text) };
  } catch (error) {
    if (!(error instanceof JsonPathSyntaxError)) throw error;
    return { ok: false, message: error.message, column: error.column };
  }
}

/**
 * Throws JsonPathSyntaxError when `query` is text that does not parse, and
 * JsonPathLimitError when it is past a limit of this engine.
 */
export function queryJsonPath(
  value: JsonValue,
  query: string | JsonPathQuery,
  options: { readonly limit?: number } = {},
): JsonPathResult {
  const ast = typeof query === "string" ? parseJsonPathQuery(query) : query;
  if (typeof query !== "string") checkSegments(ast);
  const limit = options.limit ?? Infinity;
  const matches: JsonPathMatch[] = [];
  for (const node of evaluator(value)(ast, value)) {
    if (matches.length >= limit) return { matches, capped: true };
    matches.push({ pointer: pointerOf(node.path), value: node.value });
  }
  return { matches, capped: false };
}

/** The parser's segment limit, for an AST built without it; walked with a stack, not recursion. */
function checkSegments(ast: JsonPathQuery): void {
  const exprs: JsonPathExpr[] = [];
  const queries = [ast];
  for (let query = queries.pop(); query; query = queries.pop()) {
    if (query.segments.length > MAX_SEGMENTS)
      throw new JsonPathLimitError(`Too many segments (over ${MAX_SEGMENTS})`);
    for (const segment of query.segments)
      for (const selector of segment.selectors)
        if (selector.kind === "filter") exprs.push(selector.expr);
    for (let expr = exprs.pop(); expr; expr = exprs.pop()) {
      if (expr.kind === "query") queries.push(expr.query);
      else if (expr.kind === "call") exprs.push(...expr.args);
      else if (expr.kind === "not") exprs.push(expr.expr);
      else if (expr.kind !== "literal") exprs.push(expr.left, expr.right);
    }
  }
}

/** Paths are linked to their parent so that visiting a node costs no array copy. */
interface PathLink {
  readonly parent: PathLink | null;
  readonly key: JsonPathSegment;
}
interface Node {
  readonly value: JsonValue;
  readonly path: PathLink | null;
}
/** RFC 9535 "Nothing": an absent value, which only equals another Nothing. */
const NOTHING = Symbol("nothing");
type Value = JsonValue | typeof NOTHING;

function pointerOf(path: PathLink | null): JsonPathSegment[] {
  const out: JsonPathSegment[] = [];
  for (let link = path; link; link = link.parent) out.push(link.key);
  return out.reverse();
}

const isNumber = (value: Value): value is JsonNumber =>
  typeof value === "number" || value instanceof LosslessNumber;
const isObject = (value: Value): value is JsonObject =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  !(value instanceof LosslessNumber);

function* children(node: Node): Generator<Node> {
  const { value, path } = node;
  if (Array.isArray(value))
    for (let i = 0; i < value.length; i += 1)
      yield { value: value[i] as JsonValue, path: { parent: path, key: i } };
  else if (isObject(value))
    for (const key of Object.keys(value))
      yield { value: value[key] as JsonValue, path: { parent: path, key } };
}

/** RFC 9535, 2.3.4.2.2. */
function* slice(
  node: Node,
  items: readonly JsonValue[],
  selector: Extract<JsonPathSelector, { kind: "slice" }>,
): Generator<Node> {
  const step = selector.step ?? 1;
  const len = items.length;
  if (step === 0) return;
  const normal = (i: number) => (i >= 0 ? i : len + i);
  const start =
    selector.start === null ? (step > 0 ? 0 : len - 1) : normal(selector.start);
  const end =
    selector.end === null ? (step > 0 ? len : -len - 1) : normal(selector.end);
  const at = (i: number): Node => ({
    value: items[i] as JsonValue,
    path: { parent: node.path, key: i },
  });
  if (step > 0)
    for (
      let i = Math.min(Math.max(start, 0), len);
      i < Math.min(Math.max(end, 0), len);
      i += step
    )
      yield at(i);
  else
    for (
      let i = Math.min(Math.max(start, -1), len - 1);
      Math.min(Math.max(end, -1), len - 1) < i;
      i += step
    )
      yield at(i);
}

function evaluator(root: JsonValue) {
  const regexps = new Map<string, RegExp | null>();

  function* select(node: Node, selector: JsonPathSelector): Generator<Node> {
    const { value } = node;
    switch (selector.kind) {
      case "name":
        if (isObject(value) && Object.hasOwn(value, selector.name))
          yield {
            value: value[selector.name] as JsonValue,
            path: { parent: node.path, key: selector.name },
          };
        return;
      case "wildcard":
        yield* children(node);
        return;
      case "index": {
        if (!Array.isArray(value)) return;
        const i =
          selector.index < 0 ? value.length + selector.index : selector.index;
        if (i >= 0 && i < value.length)
          yield {
            value: value[i] as JsonValue,
            path: { parent: node.path, key: i },
          };
        return;
      }
      case "slice":
        if (Array.isArray(value)) yield* slice(node, value, selector);
        return;
      case "filter":
        for (const child of children(node))
          if (test(selector.expr, child.value)) yield child;
    }
  }

  function* descend(
    node: Node,
    selectors: readonly JsonPathSelector[],
  ): Generator<Node> {
    for (const selector of selectors) yield* select(node, selector);
    for (const child of children(node)) yield* descend(child, selectors);
  }

  function run(query: JsonPathQuery, current: JsonValue): Iterable<Node> {
    let nodes: Iterable<Node> = [
      { value: query.root === "$" ? root : current, path: null },
    ];
    for (const segment of query.segments) {
      const input = nodes;
      nodes = (function* () {
        for (const node of input)
          if (segment.descendant) yield* descend(node, segment.selectors);
          else
            for (const selector of segment.selectors)
              yield* select(node, selector);
      })();
    }
    return nodes;
  }

  const first = (query: JsonPathQuery, current: JsonValue): Value => {
    for (const node of run(query, current)) return node.value;
    return NOTHING;
  };

  function valueOf(expr: JsonPathExpr, current: JsonValue): Value {
    if (expr.kind === "literal") return expr.value;
    if (expr.kind === "query") return first(expr.query, current);
    if (expr.kind !== "call") return NOTHING; // the parser allows no other value here
    const [arg] = expr.args;
    if (!arg) return NOTHING;
    if (expr.name === "length") {
      const value = valueOf(arg, current);
      if (typeof value === "string") return [...value].length;
      if (Array.isArray(value)) return value.length;
      return isObject(value) ? Object.keys(value).length : NOTHING;
    }
    if (arg.kind !== "query") return NOTHING;
    let seen = 0;
    let only: Value = NOTHING;
    for (const node of run(arg.query, current)) {
      seen += 1;
      if (expr.name === "count") continue;
      if (seen > 1) return NOTHING; // value() of more than one node
      only = node.value;
    }
    return expr.name === "count" ? seen : only;
  }

  /** An I-Regexp (RFC 9485) as a JS RegExp, or null when it is not one. */
  function regexp(pattern: string, anchored: boolean): RegExp | null {
    // The mode is part of the key: '^' is a plain character in I-Regexp, so
    // match('ab') and search('^ab') must not share an entry.
    const key = `${anchored ? "m" : "s"}:${pattern}`;
    if (regexps.has(key)) return regexps.get(key) ?? null;
    const source = iRegexpSource(pattern);
    let compiled: RegExp | null = null;
    try {
      if (source !== null)
        compiled = new RegExp(anchored ? `^(?:${source})$` : source, "u");
    } catch {
      compiled = null; // RFC 9535, 2.4.6: an invalid pattern makes the result false
    }
    regexps.set(key, compiled);
    return compiled;
  }

  function test(expr: JsonPathExpr, current: JsonValue): boolean {
    switch (expr.kind) {
      case "or":
      case "and": {
        // A long a && b && c chain nests down the left side: walk it in a loop,
        // left to right, so the chain's length cannot overflow the stack.
        const kind = expr.kind;
        const rights: JsonPathExpr[] = [];
        let node: JsonPathExpr = expr;
        while (node.kind === kind) {
          rights.push(node.right);
          node = node.left;
        }
        const stop = kind === "or";
        if (test(node, current) === stop) return stop;
        for (let i = rights.length - 1; i >= 0; i -= 1)
          if (test(rights[i] as JsonPathExpr, current) === stop) return stop;
        return !stop;
      }
      case "not":
        return !test(expr.expr, current);
      case "compare":
        return compare(
          expr.op,
          valueOf(expr.left, current),
          valueOf(expr.right, current),
        );
      case "query":
        return first(expr.query, current) !== NOTHING;
      case "call": {
        const [subject, pattern] = expr.args.map((arg) =>
          valueOf(arg, current),
        );
        if (typeof subject !== "string" || typeof pattern !== "string")
          return false;
        return regexp(pattern, expr.name === "match")?.test(subject) ?? false;
      }
      default:
        return false;
    }
  }

  return run;
}

function compare(op: string, left: Value, right: Value): boolean {
  switch (op) {
    case "==":
      return equal(left, right);
    case "!=":
      return !equal(left, right);
    case "<":
      return less(left, right);
    case ">":
      return less(right, left);
    case "<=":
      return less(left, right) || equal(left, right);
    default:
      return less(right, left) || equal(left, right);
  }
}

function equal(a: Value, b: Value): boolean {
  if (isNumber(a) && isNumber(b)) return compareNumbers(a, b) === 0;
  if (Array.isArray(a))
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => equal(item, b[i] as JsonValue))
    );
  if (isObject(a)) {
    if (!isObject(b)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(
        (key) =>
          Object.hasOwn(b, key) &&
          equal(a[key] as JsonValue, b[key] as JsonValue),
      )
    );
  }
  return a === b;
}

function less(a: Value, b: Value): boolean {
  if (isNumber(a) && isNumber(b)) return compareNumbers(a, b) < 0;
  if (typeof a === "string" && typeof b === "string")
    return compareScalars(a, b) < 0;
  return false;
}

/**
 * Strings compare by Unicode scalar value, not UTF-16 unit: moving surrogates
 * above U+E000..U+FFFF makes unit order agree with code point order.
 */
function compareScalars(a: string, b: string): number {
  const fix = (unit: number) =>
    unit >= 0xe000 ? unit - 0x800 : unit >= 0xd800 ? unit + 0x2000 : unit;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return fix(x) - fix(y);
  }
  return a.length - b.length;
}

/** A number as sign × 0.digits × 10^exp, with no leading or trailing zero digits. */
function decimal(n: JsonNumber): { sign: number; digits: string; exp: bigint } {
  const text = typeof n === "number" ? String(n) : n.value;
  const [, minus = "", int = "", frac = "", exp = "0"] =
    /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text) ?? [];
  const all = int + frac;
  const lead = all.search(/[1-9]/);
  if (lead < 0) return { sign: 0, digits: "", exp: 0n };
  return {
    sign: minus ? -1 : 1,
    digits: all.slice(lead).replace(/0+$/, ""),
    exp: BigInt(exp) + BigInt(int.length - lead), // exact beyond 2^53
  };
}

/** Exact: 79.0 equals 79, and integers beyond 2^53 keep every digit. */
function compareNumbers(a: JsonNumber, b: JsonNumber): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const x = decimal(a);
  const y = decimal(b);
  if (x.sign !== y.sign) return x.sign - y.sign;
  const magnitude =
    x.exp !== y.exp
      ? x.exp < y.exp
        ? -1
        : 1
      : x.digits === y.digits
        ? 0
        : x.digits < y.digits
          ? -1
          : 1;
  return Math.sign(magnitude) * x.sign;
}
