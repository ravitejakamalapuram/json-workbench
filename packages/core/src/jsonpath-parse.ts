// RFC 9535 JSONPath parser. It checks well-typedness (RFC 9535, 2.4.3) while
// parsing, so a query that parses can always be evaluated without a type error.
import { LosslessNumber } from "lossless-json";

export type JsonPathCompareOp = "==" | "!=" | "<=" | ">=" | "<" | ">";
export type JsonPathFunctionName =
  "length" | "count" | "match" | "search" | "value";

export interface JsonPathQuery {
  readonly root: "$" | "@";
  readonly segments: readonly JsonPathSegmentNode[];
  /** Only names and indexes, no descendants: selects at most one node. */
  readonly singular: boolean;
}

export interface JsonPathSegmentNode {
  readonly descendant: boolean;
  readonly selectors: readonly JsonPathSelector[];
}

export type JsonPathSelector =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "wildcard" }
  | { readonly kind: "index"; readonly index: number }
  | {
      readonly kind: "slice";
      readonly start: number | null;
      readonly end: number | null;
      readonly step: number | null;
    }
  | { readonly kind: "filter"; readonly expr: JsonPathExpr };

/** `offset` is where the expression starts in the query text, for errors. */
export type JsonPathExpr = { readonly offset: number } & (
  | {
      readonly kind: "literal";
      readonly value: string | LosslessNumber | boolean | null;
    }
  | { readonly kind: "query"; readonly query: JsonPathQuery }
  | {
      readonly kind: "call";
      readonly name: JsonPathFunctionName;
      readonly args: readonly JsonPathExpr[];
    }
  | {
      readonly kind: "compare";
      readonly op: JsonPathCompareOp;
      readonly left: JsonPathExpr;
      readonly right: JsonPathExpr;
    }
  | {
      readonly kind: "and" | "or";
      readonly left: JsonPathExpr;
      readonly right: JsonPathExpr;
    }
  | { readonly kind: "not"; readonly expr: JsonPathExpr }
);

type ParamType = "value" | "nodes";
/** RFC 9535, 2.4.4 to 2.4.8: parameter types and result type of each function. */
export const JSONPATH_FUNCTIONS: Readonly<
  Record<
    JsonPathFunctionName,
    { params: readonly ParamType[]; result: "value" | "logical" }
  >
> = {
  length: { params: ["value"], result: "value" },
  count: { params: ["nodes"], result: "value" },
  match: { params: ["value", "value"], result: "logical" },
  search: { params: ["value", "value"], result: "logical" },
  value: { params: ["nodes"], result: "value" },
};

/** A query or pattern past a resource limit of this engine (RFC 9535, 2.1), not a wrong one. */
export class JsonPathLimitError extends Error {
  override name = "JsonPathLimitError";
}

export class JsonPathSyntaxError extends Error {
  /** 1-based, in UTF-16 code units of the query text. */
  readonly column: number;
  constructor(problem: string, offset: number, hint = "") {
    super(`${problem} at column ${offset + 1}.${hint && ` ${hint}`}`);
    this.name = "JsonPathSyntaxError";
    this.column = offset + 1;
  }
}

const COMPARE_OPS: readonly JsonPathCompareOp[] = [
  "==",
  "!=",
  "<=",
  ">=",
  "<",
  ">",
];
const ESCAPES: Readonly<Record<string, string>> = {
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  "/": "/",
  "\\": "\\",
};
const INT = /-?(?:0|[1-9]\d*)/y;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const FUNCTION_NAME = /[a-z][a-z0-9_]*/y;
/** Nested expressions allowed; far beyond any hand-written query, far below the stack. */
const MAX_DEPTH = 128;
export const MAX_SEGMENTS = 256;

const isDigit = (c: string | undefined) =>
  c !== undefined && c >= "0" && c <= "9";
const isBlank = (c: string | undefined) =>
  c === " " || c === "\t" || c === "\n" || c === "\r";
/** name-first of RFC 9535 member-name-shorthand: ALPHA, "_" or non-ASCII outside surrogates. */
const isNameStart = (cp: number) =>
  (cp >= 0x41 && cp <= 0x5a) ||
  (cp >= 0x61 && cp <= 0x7a) ||
  cp === 0x5f ||
  (cp >= 0x80 && cp <= 0xd7ff) ||
  cp >= 0xe000;

/**
 * Syntax other JSONPath dialects accept, named with the RFC 9535 way to write
 * it: people bring queries from those dialects, and "Unexpected '='" alone
 * does not tell them what to write instead. Only called once parsing failed.
 */
function dialectHint(text: string, offset: number): string {
  const head = text.slice(0, offset);
  const rest = text.slice(offset);
  const before = head.trimEnd().at(-1) ?? "";
  // The shorthand name the failing character directly follows, as in $.content-type.
  const name = /\.([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)$/.exec(head)?.[1];
  if (rest.startsWith("=~"))
    return "Regex literals (=~) are not JSONPath: use match() for the whole string or search() for any part, e.g. search(@.name, 'a').";
  if (rest.startsWith("=>") || rest.startsWith("=<")) return "Write >= or <=.";
  if (rest.startsWith("=") && head.endsWith("=="))
    return "Write == (JSONPath has no ===).";
  if (rest.startsWith("=") && !rest.startsWith("==")) return "Compare with ==.";
  if (rest.startsWith("(") && before === "[")
    return "Script expressions (...) are not JSONPath: write [-1] for the last item, or a filter [?...].";
  if (rest.startsWith("(") && name !== undefined)
    return "Methods such as .length() and .sum() are not JSONPath: a query selects values; use length() inside a filter.";
  if (/^(?:and|or)(?![\w])/.test(rest))
    return "The words and, or are not JSONPath: write && and ||.";
  if (before === "." && isDigit(rest[0]))
    return "A name starting with a digit needs brackets: [0] for an index, ['0'] for a name.";
  // A hyphen joining two name characters is part of the name, not a minus.
  if (
    rest.startsWith("-") &&
    name !== undefined &&
    /^-[A-Za-z_\u0080-\uffff]/.test(rest)
  )
    return `A name with a hyphen needs brackets: ['${name}${/^[-\w\u0080-\uffff]+/.exec(rest)?.[0] ?? ""}'].`;
  // After a value (a name, a number, a closing bracket), not a negative index.
  if ("+-*/".includes(rest[0] ?? "x") && /[\w)\]'"]/.test(before))
    return "Arithmetic (+ - * /) is not JSONPath: compare the value itself.";
  return "";
}

/** Parse a whole query; throws JsonPathSyntaxError. */
export function parseJsonPathQuery(text: string): JsonPathQuery {
  let at = 0;
  const fail = (problem: string, offset = at): never => {
    throw new JsonPathSyntaxError(problem, offset, dialectHint(text, offset));
  };
  const charAt = (offset: number) => {
    const cp = text.codePointAt(offset);
    return cp === undefined ? "" : String.fromCodePoint(cp);
  };
  const skip = () => {
    while (isBlank(text[at])) at += 1;
  };
  const sticky = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    return pattern.exec(text)?.[0] ?? null;
  };

  const shorthandName = (): string | null => {
    const start = at;
    for (;;) {
      const cp = text.codePointAt(at);
      if (
        cp === undefined ||
        !(isNameStart(cp) || (at > start && isDigit(text[at])))
      )
        return at > start ? text.slice(start, at) : null;
      at += cp > 0xffff ? 2 : 1;
    }
  };

  const escape = (quote: string): string => {
    const start = at;
    const c = text[at + 1] ?? "";
    if (c === quote || Object.hasOwn(ESCAPES, c)) {
      at += 2;
      return c === quote ? quote : (ESCAPES[c] ?? "");
    }
    if (c !== "u") return fail(`Unknown escape '\\${c}'`, start);
    const hex = (from: number) => {
      const digits = text.slice(from, from + 4);
      return /^[0-9a-fA-F]{4}$/.test(digits)
        ? parseInt(digits, 16)
        : fail("Expected four hex digits after '\\u'", start);
    };
    const high = hex(at + 2);
    at += 6;
    if (high < 0xd800 || high > 0xdfff) return String.fromCharCode(high);
    if (high <= 0xdbff && text.startsWith("\\u", at)) {
      const low = hex(at + 2);
      if (low >= 0xdc00 && low <= 0xdfff) {
        at += 6;
        return String.fromCharCode(high, low);
      }
    }
    return fail("A '\\u' escape is half of a surrogate pair", start);
  };

  const string = (): string => {
    const quote = text[at] ?? "";
    at += 1;
    let out = "";
    for (;;) {
      const c = text[at];
      if (c === undefined) return fail(`Expected a closing ${quote}`);
      if (c === quote) {
        at += 1;
        return out;
      }
      if (c === "\\") out += escape(quote);
      else if (c < " ") return fail("Control characters must be escaped");
      else {
        // A valid pair reads as one code point above U+FFFF; a lone half does not.
        const code = text.codePointAt(at) ?? 0;
        if (code >= 0xd800 && code <= 0xdfff)
          return fail("An unpaired surrogate is not allowed in a string");
        const ch = String.fromCodePoint(code);
        out += ch;
        at += ch.length;
      }
    }
  };

  const int = (): number | null => {
    const start = at;
    const lexeme = sticky(INT);
    if (lexeme === null) return null;
    if (lexeme === "-0") fail("-0 is not a valid index", start);
    if (
      lexeme.endsWith("0") &&
      lexeme.length <= 2 &&
      isDigit(text[at + lexeme.length])
    )
      fail("Leading zeros are not allowed", start);
    const value = Number(lexeme);
    if (!Number.isSafeInteger(value)) fail("This index is out of range", start);
    at += lexeme.length;
    return value;
  };

  const indexOrSlice = (): JsonPathSelector => {
    const start = int();
    skip();
    if (text[at] !== ":") {
      if (start === null) return fail("Expected a selector");
      return { kind: "index", index: start };
    }
    at += 1;
    skip();
    const end = int();
    skip();
    let step: number | null = null;
    if (text[at] === ":") {
      at += 1;
      skip();
      step = int();
    }
    return { kind: "slice", start, end, step };
  };

  /** Expressions written in parentheses: RFC 9535 types a paren-expr as logical, never as a value or a nodelist. */
  const parenthesised = new WeakSet<JsonPathExpr>();

  /** RFC 9535, 2.4.3: where a single value is needed, nodelists and logical results are not allowed. */
  const valueOnly = (expr: JsonPathExpr, problem: string): JsonPathExpr => {
    const ok =
      !parenthesised.has(expr) &&
      (expr.kind === "literal" ||
        (expr.kind === "query" && expr.query.singular) ||
        (expr.kind === "call" &&
          JSONPATH_FUNCTIONS[expr.name].result === "value"));
    return ok ? expr : fail(problem, expr.offset);
  };
  const comparedValue = (expr: JsonPathExpr): JsonPathExpr =>
    expr.kind === "call"
      ? valueOnly(
          expr,
          `${expr.name}() gives true or false and cannot be compared`,
        )
      : valueOnly(
          expr,
          "A query that can select several nodes cannot be compared",
        );
  /** A filter, an operand of &&, || or !, must be true or false. */
  const logical = (expr: JsonPathExpr): JsonPathExpr => {
    if (expr.kind === "literal")
      fail("Expected a comparison after the value", expr.offset);
    if (
      expr.kind === "call" &&
      JSONPATH_FUNCTIONS[expr.name].result === "value"
    )
      fail(
        `${expr.name}() gives a value; compare it with something`,
        expr.offset,
      );
    return expr;
  };

  const call = (name: JsonPathFunctionName, offset: number): JsonPathExpr => {
    at += 1;
    skip();
    const args: JsonPathExpr[] = [];
    while (text[at] !== ")") {
      if (args.length) {
        if (text[at] !== ",") return fail("Expected ',' or ')'");
        at += 1;
        skip();
      }
      args.push(or(true));
      skip();
    }
    at += 1;
    const { params } = JSONPATH_FUNCTIONS[name];
    if (args.length !== params.length)
      fail(
        `${name}() takes ${params.length} argument${params.length === 1 ? "" : "s"}`,
        offset,
      );
    params.forEach((type, i) => {
      const arg = args[i];
      if (!arg) return;
      if (type === "value")
        valueOnly(arg, `Argument ${i + 1} of ${name}() must be a single value`);
      else if (arg.kind !== "query" || parenthesised.has(arg))
        fail(`Argument ${i + 1} of ${name}() must be a query`, arg.offset);
    });
    return { kind: "call", name, args, offset };
  };

  /** A literal, a query or a function call. */
  const comparable = (expected: string): JsonPathExpr => {
    const offset = at;
    const c = text[at];
    if (c === "'" || c === '"')
      return { kind: "literal", value: string(), offset };
    if (c === "$" || c === "@")
      return { kind: "query", query: query(), offset };
    if (c === "-" || isDigit(c)) {
      const lexeme = sticky(NUMBER);
      if (lexeme === null || /[\d.eE]/.test(text[at + lexeme.length] ?? ""))
        return fail("This is not a valid number", offset);
      at += lexeme.length;
      return { kind: "literal", value: new LosslessNumber(lexeme), offset };
    }
    const word = sticky(FUNCTION_NAME);
    if (word === null) return fail(expected);
    at += word.length;
    if (text[at] === "(") {
      if (!Object.hasOwn(JSONPATH_FUNCTIONS, word))
        return fail(`Unknown function ${word}()`, offset);
      return call(word as JsonPathFunctionName, offset);
    }
    if (word === "true" || word === "false" || word === "null")
      return {
        kind: "literal",
        value: word === "null" ? null : word === "true",
        offset,
      };
    return fail(expected, offset);
  };

  const paren = (): JsonPathExpr => {
    at += 1;
    skip();
    const expr = or(false);
    skip();
    if (text[at] !== ")") fail("Expected ')'");
    at += 1;
    parenthesised.add(expr);
    return expr;
  };

  /** In a function argument (`bare`), a lone value is allowed; elsewhere it must be compared. */
  const basic = (bare: boolean): JsonPathExpr => {
    const offset = at;
    if (text[at] === "(") return paren();
    if (text[at] === "!") {
      at += 1;
      skip();
      const operand =
        text[at] === "("
          ? paren()
          : comparable("Expected a filter expression after '!'");
      return { kind: "not", expr: logical(operand), offset };
    }
    const left = comparable("Expected a filter expression");
    const save = at;
    skip();
    const op = COMPARE_OPS.find((candidate) => text.startsWith(candidate, at));
    if (op) {
      comparedValue(left);
      at += op.length;
      skip();
      const right = comparedValue(comparable(`Expected a value after '${op}'`));
      return { kind: "compare", op, left, right, offset };
    }
    at = save;
    if (!bare && left.kind === "literal")
      fail("Expected a comparison after the value");
    return bare ? left : logical(left);
  };

  const binary =
    (
      kind: "and" | "or",
      token: string,
      operand: (bare: boolean) => JsonPathExpr,
    ) =>
    (bare: boolean): JsonPathExpr => {
      let left = operand(bare);
      for (;;) {
        const save = at;
        skip();
        if (!text.startsWith(token, at)) {
          at = save;
          return left;
        }
        at += token.length;
        skip();
        left = {
          kind,
          left: logical(left),
          right: logical(operand(bare)),
          offset: left.offset,
        };
      }
    };
  const and = binary("and", "&&", basic);
  const or_ = binary("or", "||", and);
  // Every nested expression (parentheses, filters, function arguments) comes
  // through here, so one bound keeps a pasted query from overflowing the stack
  // of the thread that checks it as it is typed.
  let depth = 0;
  const or = (bare: boolean): JsonPathExpr => {
    if (depth >= MAX_DEPTH)
      fail(`Too deeply nested (over ${MAX_DEPTH} levels)`);
    depth += 1;
    try {
      return or_(bare);
    } finally {
      depth -= 1;
    }
  };

  const selector = (): JsonPathSelector => {
    const c = text[at];
    if (c === "'" || c === '"') return { kind: "name", name: string() };
    if (c === "*") {
      at += 1;
      return { kind: "wildcard" };
    }
    if (c === "?") {
      at += 1;
      skip();
      if (at >= text.length || text[at] === "]" || text[at] === ",")
        fail("Expected a filter expression after '?'");
      return { kind: "filter", expr: logical(or(false)) };
    }
    return indexOrSlice();
  };

  const bracket = (): JsonPathSelector[] => {
    at += 1;
    skip();
    const selectors = [selector()];
    for (;;) {
      skip();
      if (text[at] === "]") {
        at += 1;
        return selectors;
      }
      if (text[at] !== ",")
        fail(
          at >= text.length
            ? "Expected ',' or ']'"
            : `Unexpected '${charAt(at)}'`,
        );
      at += 1;
      skip();
      selectors.push(selector());
    }
  };

  const nameOrWildcard = (problem: string): JsonPathSelector => {
    if (text[at] === "*") {
      at += 1;
      return { kind: "wildcard" };
    }
    const name = shorthandName();
    return name === null ? fail(problem) : { kind: "name", name };
  };

  function query(): JsonPathQuery {
    const root = text[at] === "$" ? "$" : "@";
    at += 1;
    const segments: JsonPathSegmentNode[] = [];
    for (;;) {
      const save = at;
      skip();
      // Each segment adds a generator level when the query runs.
      if (
        segments.length >= MAX_SEGMENTS &&
        (text[at] === "." || text[at] === "[")
      )
        fail(`Too many segments (over ${MAX_SEGMENTS})`);
      if (text.startsWith("..", at)) {
        at += 2;
        const selectors =
          text[at] === "["
            ? bracket()
            : [nameOrWildcard("Expected a name, '*' or '[' after '..'")];
        segments.push({ descendant: true, selectors });
      } else if (text[at] === ".") {
        at += 1;
        segments.push({
          descendant: false,
          selectors: [nameOrWildcard("Expected a name after '.'")],
        });
      } else if (text[at] === "[") {
        segments.push({ descendant: false, selectors: bracket() });
      } else {
        at = save;
        const singular = segments.every(
          (s) =>
            !s.descendant &&
            s.selectors.length === 1 &&
            (s.selectors[0]?.kind === "name" ||
              s.selectors[0]?.kind === "index"),
        );
        return { root, segments, singular };
      }
    }
  }

  if (text[0] !== "$") fail("Expected '$'", 0);
  const result = query();
  if (at < text.length) {
    const blankAt = at;
    skip();
    if (at < text.length) fail(`Unexpected '${charAt(at)}'`);
    fail("Unexpected space at the end", blankAt);
  }
  return result;
}
