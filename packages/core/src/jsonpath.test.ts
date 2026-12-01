import { describe, expect, it } from "vitest";
import { LosslessNumber } from "lossless-json";
import { stringifyJsonValue } from "./input";
import { parseJsonValue } from "./parse-value";
import { toJsonPath } from "./paths";
import {
  JsonPathLimitError,
  JsonPathSyntaxError,
  parseJsonPath,
  queryJsonPath,
  type JsonPathQuery,
} from "./jsonpath";
import type { JsonValue } from "./types";

/** Values serialized losslessly, so 8.95 stays 8.95 and 79.0 stays 79.0. */
const values = (doc: JsonValue, query: string): string =>
  stringifyJsonValue(queryJsonPath(doc, query).matches.map((m) => m.value));
const json = (text: string): string => stringifyJsonValue(parseJsonValue(text));
const paths = (doc: JsonValue, query: string): string[] =>
  queryJsonPath(doc, query).matches.map((m) => toJsonPath(m.pointer));
const error = (query: string): string => {
  const result = parseJsonPath(query);
  if (result.ok) throw new Error(`${query} parsed`);
  expect(result.message).toContain(`at column ${result.column}.`);
  return result.message;
};
const column = (query: string): number => {
  const result = parseJsonPath(query);
  if (result.ok) throw new Error(`${query} parsed`);
  return result.column;
};

// RFC 9535, section 1.5.
const store = parseJsonValue(`{ "store": {
  "book": [
    { "category": "reference", "author": "Nigel Rees",
      "title": "Sayings of the Century", "price": 8.95 },
    { "category": "fiction", "author": "Evelyn Waugh",
      "title": "Sword of Honour", "price": 12.99 },
    { "category": "fiction", "author": "Herman Melville",
      "title": "Moby Dick", "isbn": "0-553-21311-3", "price": 8.99 },
    { "category": "fiction", "author": "J. R. R. Tolkien",
      "title": "The Lord of the Rings", "isbn": "0-395-19395-8", "price": 22.99 }
  ],
  "bicycle": { "color": "red", "price": 399 }
} }`);

describe("JSONPath: RFC 9535 bookstore (1.5)", () => {
  it("selects authors through wildcards and descendants", () => {
    const authors = json(
      `["Nigel Rees","Evelyn Waugh","Herman Melville","J. R. R. Tolkien"]`,
    );
    expect(values(store, "$.store.book[*].author")).toBe(authors);
    expect(values(store, "$..author")).toBe(authors);
  });

  it("selects all things in the store and their prices in document order", () => {
    expect(paths(store, "$.store.*")).toEqual([
      "$.store.book",
      "$.store.bicycle",
    ]);
    expect(values(store, "$.store..price")).toBe(
      json("[8.95, 12.99, 8.99, 22.99, 399]"),
    );
  });

  it("selects books by index, slice, union and filter", () => {
    expect(paths(store, "$..book[2]")).toEqual(["$.store.book[2]"]);
    expect(values(store, "$..book[2].author")).toBe(
      json(`["Herman Melville"]`),
    );
    expect(values(store, "$..book[2].publisher")).toBe("[]");
    expect(paths(store, "$..book[-1]")).toEqual(["$.store.book[3]"]);
    const firstTwo = ["$.store.book[0]", "$.store.book[1]"];
    expect(paths(store, "$..book[0,1]")).toEqual(firstTwo);
    expect(paths(store, "$..book[:2]")).toEqual(firstTwo);
    expect(paths(store, "$..book[?@.isbn]")).toEqual([
      "$.store.book[2]",
      "$.store.book[3]",
    ]);
    expect(paths(store, "$..book[?@.price<10]")).toEqual([
      "$.store.book[0]",
      "$.store.book[2]",
    ]);
  });

  it("selects every member and element with $..*", () => {
    expect(queryJsonPath(store, "$..*").matches).toHaveLength(27);
  });

  it("returns pointer segments that core paths understand", () => {
    const [match] = queryJsonPath(store, "$.store.book[0].title").matches;
    expect(match?.pointer).toEqual(["store", "book", 0, "title"]);
    expect(queryJsonPath(store, "$").matches[0]?.pointer).toEqual([]);
  });
});

describe("JSONPath: selectors", () => {
  it("reads quoted names with escapes (2.3.1.3)", () => {
    const doc = parseJsonValue(`{"o": {"j j": {"k.k": 3}}, "'": {"@": 2}}`);
    expect(values(doc, "$.o['j j']")).toBe(json(`[{"k.k": 3}]`));
    expect(values(doc, "$.o['j j']['k.k']")).toBe("[3]");
    expect(values(doc, `$.o["j j"]["k.k"]`)).toBe("[3]");
    expect(values(doc, `$["'"]["@"]`)).toBe("[2]");
  });

  it("selects with wildcards (2.3.2.3)", () => {
    const doc = parseJsonValue(`{"o": {"j": 1, "k": 2}, "a": [5, 3]}`);
    expect(values(doc, "$[*]")).toBe(json(`[{"j": 1, "k": 2}, [5, 3]]`));
    expect(values(doc, "$.o[*]")).toBe("[1,2]");
    expect(values(doc, "$.o[*, *]")).toBe("[1,2,1,2]");
    expect(values(doc, "$.a[*]")).toBe("[5,3]");
  });

  it("selects indexes, including negative ones (2.3.3.3)", () => {
    const doc = parseJsonValue(`["a", "b"]`);
    expect(values(doc, "$[1]")).toBe(`["b"]`);
    expect(values(doc, "$[-2]")).toBe(`["a"]`);
    expect(values(doc, "$[2]")).toBe("[]");
    expect(values(doc, "$[-3]")).toBe("[]");
  });

  it("selects slices (2.3.4.3)", () => {
    const doc = parseJsonValue(`["a", "b", "c", "d", "e", "f", "g"]`);
    expect(values(doc, "$[1:3]")).toBe(`["b","c"]`);
    expect(values(doc, "$[5:]")).toBe(`["f","g"]`);
    expect(values(doc, "$[1:5:2]")).toBe(`["b","d"]`);
    expect(values(doc, "$[5:1:-2]")).toBe(`["f","d"]`);
    expect(values(doc, "$[::-1]")).toBe(`["g","f","e","d","c","b","a"]`);
    expect(values(doc, "$[::0]")).toBe("[]");
    expect(values(doc, "$[-2:]")).toBe(`["f","g"]`);
    expect(values(doc, "$[-100:2]")).toBe(`["a","b"]`);
    expect(values(doc, "$[1:3:]")).toBe(`["b","c"]`);
    expect(values({ a: 1 }, "$[0:1]")).toBe("[]");
  });

  it("keeps union order and duplicates", () => {
    const doc = parseJsonValue(`{"a": [10, 20], "b": 2}`);
    expect(values(doc, "$.a[1, 0, 1]")).toBe("[20,10,20]");
    expect(values(doc, "$['b', 'a'][0]")).toBe("[10]");
    expect(values(doc, "$[ 'b' , 'a' ][ 1 ]")).toBe("[20]");
  });

  it("selects through descendant segments (2.5.2.3)", () => {
    const doc = parseJsonValue(
      `{"o": {"j": 1, "k": 2}, "a": [5, 3, [{"j": 4}, {"k": 6}]]}`,
    );
    expect(values(doc, "$..j")).toBe("[1,4]");
    expect(values(doc, "$..[0]")).toBe(json(`[5, {"j": 4}]`));
    const all = json(`[{"j": 1, "k": 2}, [5, 3, [{"j": 4}, {"k": 6}]], 1, 2,
      5, 3, [{"j": 4}, {"k": 6}], {"j": 4}, {"k": 6}, 4, 6]`);
    expect(values(doc, "$..[*]")).toBe(all);
    expect(values(doc, "$..*")).toBe(all);
    expect(values(doc, "$..o")).toBe(json(`[{"j": 1, "k": 2}]`));
    expect(values(doc, "$.o..[*, *]")).toBe("[1,2,1,2]");
    expect(values(doc, "$.a..[0, 1]")).toBe(json(`[5, 3, {"j": 4}, {"k": 6}]`));
  });

  it("treats null as a value (2.6.1)", () => {
    const doc = parseJsonValue(
      `{"a": null, "b": [null], "c": [{}], "null": 1}`,
    );
    expect(values(doc, "$.a")).toBe("[null]");
    expect(values(doc, "$.a[0]")).toBe("[]");
    expect(values(doc, "$.a.d")).toBe("[]");
    expect(values(doc, "$.b[0]")).toBe("[null]");
    expect(values(doc, "$.b[*]")).toBe("[null]");
    expect(values(doc, "$.b[?@]")).toBe("[null]");
    expect(values(doc, "$.b[?@==null]")).toBe("[null]");
    expect(values(doc, "$.c[?@.d==null]")).toBe("[]");
    expect(values(doc, "$.null")).toBe("[1]");
  });

  it("reads unicode and escaped names", () => {
    const doc = parseJsonValue(
      `{"café": 1, "☺": 2, "😀": 3, "a'b": 4, "a\\"b": 5, "\\n": 6, "/": 7, "__proto__": 8}`,
    );
    expect(values(doc, "$.café")).toBe("[1]");
    expect(values(doc, "$.☺")).toBe("[2]");
    expect(values(doc, `$["\\u263A"]`)).toBe("[2]");
    expect(values(doc, `$["\\uD83D\\uDE00"]`)).toBe("[3]");
    expect(values(doc, "$.😀")).toBe("[3]");
    expect(values(doc, `$['a\\'b']`)).toBe("[4]");
    expect(values(doc, `$["a\\"b"]`)).toBe("[5]");
    expect(values(doc, `$["\\n"]`)).toBe("[6]");
    expect(values(doc, `$['\\/']`)).toBe("[7]");
    expect(values(doc, "$.__proto__")).toBe("[8]");
    expect(values({}, "$.constructor")).toBe("[]");
  });
});

describe("JSONPath: filters (2.3.5.3)", () => {
  const doc = parseJsonValue(`{
    "a": [3, 5, 1, 2, 4, 6, {"b": "j"}, {"b": "k"}, {"b": {}}, {"b": "kilo"}],
    "o": {"p": 1, "q": 2, "r": 3, "s": 5, "t": {"u": 6}},
    "e": "f"
  }`);

  it("compares, tests existence and nests filters", () => {
    expect(values(doc, "$.a[?@.b == 'kilo']")).toBe(json(`[{"b": "kilo"}]`));
    expect(values(doc, "$.a[?(@.b == 'kilo')]")).toBe(json(`[{"b": "kilo"}]`));
    expect(values(doc, "$.a[?@>3.5]")).toBe("[5,4,6]");
    expect(values(doc, "$.a[?@.b]")).toBe(
      json(`[{"b": "j"}, {"b": "k"}, {"b": {}}, {"b": "kilo"}]`),
    );
    expect(paths(doc, "$[?@.*]")).toEqual(["$.a", "$.o"]);
    expect(paths(doc, "$[?@[?@.b]]")).toEqual(["$.a"]);
    expect(values(doc, "$.o[?@<3, ?@<3]")).toBe("[1,2,1,2]");
  });

  it("combines with ||, && and !", () => {
    expect(values(doc, `$.a[?@<2 || @.b == "k"]`)).toBe(
      json(`[1, {"b": "k"}]`),
    );
    expect(values(doc, "$.o[?@>1 && @<4]")).toBe("[2,3]");
    expect(values(doc, "$.o[?@.u || @.x]")).toBe(json(`[{"u": 6}]`));
    // An object is not greater than 1, so it passes the negation.
    expect(values(doc, "$.o[?!(@ > 1)]")).toBe(json(`[1, {"u": 6}]`));
    expect(values(doc, "$.o[?!@.u]")).toBe("[1,2,3,5]");
    expect(values(doc, "$.o[?(@ == 1 || @ == 5) && !(@ == 5)]")).toBe("[1]");
  });

  it("compares two missing values as equal", () => {
    expect(values(doc, "$.a[?@.b == $.x]")).toBe("[3,5,1,2,4,6]");
    expect(values(doc, "$.a[?@ == @]")).toBe(
      json(
        `[3, 5, 1, 2, 4, 6, {"b": "j"}, {"b": "k"}, {"b": {}}, {"b": "kilo"}]`,
      ),
    );
  });

  it("follows the comparison table (2.3.5.2.2)", () => {
    const pair = parseJsonValue(`{"obj": {"x": "y"}, "arr": [2, 3]}`);
    const holds = (expr: string) =>
      queryJsonPath(pair, `$[?${expr}]`).matches.length === 2;
    const truths: [string, boolean][] = [
      ["$.absent1 == $.absent2", true],
      ["$.absent1 <= $.absent2", true],
      ["$.absent == 'g'", false],
      ["$.absent1 != $.absent2", false],
      ["$.absent != 'g'", true],
      ["1 <= 2", true],
      ["1 > 2", false],
      ["13 == '13'", false],
      ["'a' <= 'b'", true],
      ["'a' > 'b'", false],
      ["$.obj == $.arr", false],
      ["$.obj != $.arr", true],
      ["$.obj == $.obj", true],
      ["$.obj != $.obj", false],
      ["$.arr == $.arr", true],
      ["$.arr != $.arr", false],
      ["$.obj == 17", false],
      ["$.obj != 17", true],
      ["$.obj <= $.arr", false],
      ["$.obj < $.arr", false],
      ["$.obj <= $.obj", true],
      ["$.arr <= $.arr", true],
      ["1 <= $.arr", false],
      ["1 >= $.arr", false],
      ["1 > $.arr", false],
      ["1 < $.arr", false],
      ["true <= true", true],
      ["true > true", false],
      ["null == null", true],
      ["false != true", true],
    ];
    for (const [expr, expected] of truths)
      expect([expr, holds(expr)]).toEqual([expr, expected]);
  });

  it("compares strings by Unicode scalar value", () => {
    // U+FF61 sorts after U+1F600 in UTF-16 code units, but before it by code point.
    const doc2 = ["\u{FF61}", "\u{1F600}"];
    expect(values(doc2, "$[?@ < '😀']")).toBe(`["\u{FF61}"]`);
  });

  it("compares arrays and objects deeply with numeric equality", () => {
    const doc2 = parseJsonValue(
      `[{"v": [1, {"x": 2.0}]}, {"v": [1, {"x": 2}]}, {"v": [1, {"x": 3}]}]`,
    );
    expect(paths(doc2, "$[?@.v == $[0].v]")).toEqual(["$[0]", "$[1]"]);
    const doc3 = parseJsonValue(
      `{"a": {"x": 1, "y": 2}, "b": {"y": 2.0, "x": 1e0}}`,
    );
    expect(paths(doc3, "$[?$.a == $.b]")).toEqual(["$.a", "$.b"]);
  });
});

describe("JSONPath: lossless numbers", () => {
  it("compares integers beyond 2^53 exactly", () => {
    const doc = parseJsonValue(
      `[{"id": 9007199254740993}, {"id": 9007199254740992}]`,
    );
    expect(paths(doc, "$[?@.id == 9007199254740993]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?@.id > 9007199254740992]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?@.id < 9007199254740993]")).toEqual(["$[1]"]);
    expect(paths(doc, "$[?@.id != 9007199254740992]")).toEqual(["$[0]"]);
  });

  it("treats numbers equal by value, whatever their spelling", () => {
    const doc = parseJsonValue(`[79.0, 79, 1e2, 100, 0.10, -0, 1E+2, 7.9e1]`);
    expect(values(doc, "$[?@ == 79]")).toBe("[79.0,79,7.9e1]");
    expect(values(doc, "$[?@ == 100]")).toBe("[1e2,100,1E+2]");
    expect(values(doc, "$[?@ == 0.1]")).toBe("[0.10]");
    expect(values(doc, "$[?@ == 0]")).toBe("[-0]");
    expect(values(doc, "$[?@ == -0.0]")).toBe("[-0]");
    expect(values(doc, "$[?@ < 0.2]")).toBe("[0.10,-0]");
  });

  it("orders very large, very small and negative numbers", () => {
    const doc = parseJsonValue(`[1e400, 1e399, -1e400, 1e-400, -5, -50]`);
    expect(values(doc, "$[?@ > 1e399]")).toBe("[1e400]");
    expect(values(doc, "$[?@ < -5]")).toBe("[-1e400,-50]");
    expect(values(doc, "$[?@ > 0 && @ < 1]")).toBe("[1e-400]");
  });

  it("accepts plain numbers and LosslessNumbers alike", () => {
    const doc: JsonValue = [1, 2.5, new LosslessNumber("2.50"), 1e21];
    expect(paths(doc, "$[?@ == 2.5]")).toEqual(["$[1]", "$[2]"]);
    expect(paths(doc, "$[?@ == 1000000000000000000000]")).toEqual(["$[3]"]);
  });
});

describe("JSONPath: functions (2.4)", () => {
  const doc = parseJsonValue(`[
    {"name": "ab", "tags": [1, 2], "tz": "Europe/Paris", "c": {"color": "red"}},
    {"name": "😀", "tags": [], "tz": "Europe\\nX", "c": {"color": "blue"}},
    {"name": 5, "tags": {"a": 1}, "tz": "America/Lima", "c": {"x": {"color": "red"}, "y": {"color": "red"}}}
  ]`);

  it("measures length in code points, elements and members", () => {
    expect(paths(doc, "$[?length(@.name) == 2]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?length(@.name) == 1]")).toEqual(["$[1]"]);
    expect(paths(doc, "$[?length(@.tags) == 1]")).toEqual(["$[2]"]);
    expect(paths(doc, "$[?length(@.tags) == 0]")).toEqual(["$[1]"]);
    // A number has no length, so the result is Nothing and equals another Nothing.
    expect(paths(doc, "$[?length(@.name) == $.none]")).toEqual(["$[2]"]);
    expect(paths(doc, "$[?length('abc') == 3]")).toHaveLength(3);
  });

  it("counts nodes", () => {
    expect(paths(doc, "$[?count(@.tags[*]) == 2]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?count(@..color) > 1]")).toEqual(["$[2]"]);
  });

  it("matches and searches with I-Regexp", () => {
    expect(paths(doc, "$[?match(@.tz, 'Europe/.*')]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?search(@.tz, 'rope')]")).toEqual(["$[0]", "$[1]"]);
    // '.' does not match a line break in I-Regexp.
    expect(paths(doc, "$[?match(@.tz, 'Europe.X')]")).toEqual([]);
    expect(paths(doc, "$[?match(@.tz, 'Europe[.\\n]X')]")).toEqual(["$[1]"]);
    // match() is anchored as a whole, including alternation.
    expect(paths(doc, "$[?match(@.name, 'a|ab')]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?match(@.name, 'a')]")).toEqual([]);
    expect(paths(doc, "$[?match(@.name, '.')]")).toEqual(["$[1]"]);
    // Not a string, or not a valid pattern: false, no error.
    expect(paths(doc, "$[?match(@.name, 5)]")).toEqual([]);
    expect(paths(doc, "$[?search(@.name, '[')]")).toEqual([]);
    expect(paths(doc, "$[?!search(@.name, 'b')]")).toEqual(["$[1]", "$[2]"]);
  });

  it("reads ^ and $ outside a class as plain characters (RFC 9485)", () => {
    const doc = parseJsonValue(`[{"s":"x^ab"},{"s":"ab$"}]`);
    expect(paths(doc, "$[?search(@.s, '^ab')]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?match(@.s, 'ab$')]")).toEqual(["$[1]"]);
    // Inside a class, a leading ^ still negates.
    expect(paths(doc, "$[?match(@.s, '[^x]b[$]')]")).toEqual(["$[1]"]);
  });

  it("keeps match() and search() of one pattern apart in one query", () => {
    const doc = parseJsonValue(`["ab","xaby"]`);
    // A shared anchored entry would drop $[1].
    expect(paths(doc, "$[?match(@,'ab') || search(@,'ab')]")).toEqual([
      "$[0]",
      "$[1]",
    ]);
    // A shared unanchored entry would keep $[1] out of !match().
    expect(paths(doc, "$[?search(@,'ab') && !match(@,'ab')]")).toEqual([
      "$[1]",
    ]);
  });

  it("runs patterns nested 256 groups deep and refuses deeper ones with a limit error (RFC 9535, 2.1)", () => {
    const nested = (n: number) => "(".repeat(n) + "a" + ")".repeat(n);
    for (const fn of ["match", "search"]) {
      const query = `$[?${fn}(@.s, @.p)]`;
      expect(paths([{ s: "a", p: nested(256) }], query)).toEqual(["$[0]"]);
      for (const depth of [257, 5000])
        expect(() =>
          queryJsonPath([{ s: "a", p: nested(depth) }], query),
        ).toThrow(JsonPathLimitError);
    }
  });

  it("treats a pattern that is not I-Regexp as false (RFC 9535, 2.4.6)", () => {
    const doc = parseJsonValue(`["ab","abc","xaby","a\\nb","1","a b","[","a"]`);
    for (const query of [
      "$[?match(@,'\\\\d')]",
      "$[?search(@,'a(?=b)')]",
      "$[?search(@,'\\\\bab\\\\b')]",
      "$[?match(@,'\\\\w+')]",
      "$[?match(@,'(?:ab)')]",
      "$[?match(@,'a.+?')]",
      "$[?match(@,'(a)b|x\\\\1')]",
      "$[?match(@,'\\\\u0061b')]",
      "$[?match(@,'a\\\\sb')]",
      "$[?match(@,'[[a]')]",
      "$[?match(@,'a{2')]",
      "$[?match(@,'ab)')]",
    ]) {
      expect(paths(doc, query), query).toEqual([]);
    }
  });

  it("accepts the whole I-Regexp grammar", () => {
    const doc = parseJsonValue(`["ab","aab","A-1","x|y","é","{}"]`);
    expect(paths(doc, "$[?match(@,'a{1,2}b')]")).toEqual(["$[0]", "$[1]"]);
    expect(paths(doc, "$[?match(@,'(a)+b')]")).toEqual(["$[0]", "$[1]"]);
    expect(paths(doc, "$[?match(@,'\\\\p{Lu}-\\\\P{L}')]")).toEqual(["$[2]"]);
    expect(paths(doc, "$[?match(@,'[A-Z][-][0-9]')]")).toEqual(["$[2]"]);
    expect(paths(doc, "$[?match(@,'x\\\\|y')]")).toEqual(["$[3]"]);
    expect(paths(doc, "$[?match(@,'\\\\p{Ll}')]")).toEqual(["$[4]"]);
    expect(paths(doc, "$[?match(@,'\\\\{\\\\}')]")).toEqual(["$[5]"]);
    expect(paths(doc, "$[?match(@,'[^a-z]+')]")).toEqual([
      "$[2]",
      "$[4]",
      "$[5]",
    ]);
  });

  it("accepts I-Regexp escapes that a JS 'u' pattern rejects", () => {
    const doc = parseJsonValue(`[{"s":"a-b"}]`);
    expect(paths(doc, "$[?match(@.s, 'a\\\\-b')]")).toEqual(["$[0]"]);
    expect(paths(doc, "$[?search(@.s, '[\\\\-]')]")).toEqual(["$[0]"]);
  });

  it("takes the value of a single node", () => {
    expect(paths(doc, `$[?value(@..color) == "red"]`)).toEqual(["$[0]"]);
    expect(paths(doc, `$[?value(@.c.color) == "blue"]`)).toEqual(["$[1]"]);
  });

  it("nests functions", () => {
    expect(paths(doc, "$[?length(value(@.name)) == 2]")).toEqual(["$[0]"]);
  });
});

describe("JSONPath: syntax errors", () => {
  it("says what was expected and where", () => {
    expect(error("$.items[?@.price >]")).toBe(
      "Expected a value after '>' at column 19.",
    );
    expect(error("")).toBe("Expected '$' at column 1.");
    expect(error("a")).toBe("Expected '$' at column 1.");
    expect(error("$.")).toBe("Expected a name after '.' at column 3.");
    expect(error("$.a.")).toBe("Expected a name after '.' at column 5.");
    expect(error("$..")).toBe(
      "Expected a name, '*' or '[' after '..' at column 4.",
    );
    expect(error("$[?]")).toBe(
      "Expected a filter expression after '?' at column 4.",
    );
  });

  it("points at unclosed brackets and stray characters", () => {
    expect(error("$['a'")).toBe("Expected ',' or ']' at column 6.");
    expect(column("$.a[0")).toBe(6);
    expect(column("$[")).toBe(3);
    expect(column("$[?@.a == 1")).toBe(12);
    expect(error("$[?@.a = 1]")).toBe(
      "Unexpected '=' at column 8. Compare with ==.",
    );
    expect(error("$.a b")).toBe("Unexpected 'b' at column 5.");
    expect(column("$['a]")).toBe(6);
    expect(column("$[?(@.a == 1]")).toBe(13);
  });

  it("rejects malformed names, indexes and literals", () => {
    expect(column("$['\\a']")).toBe(4);
    expect(column(`$["\\uD800"]`)).toBe(4);
    expect(column("$['a\nb']")).toBe(5);
    expect(column("$.1a")).toBe(3);
    expect(error("$[01]")).toBe("Leading zeros are not allowed at column 3.");
    expect(column("$[-0]")).toBe(3);
    expect(column("$[9007199254740992]")).toBe(3);
    expect(column("$[?@ == 01]")).toBe(9);
    expect(column("$[?@ == 1.]")).toBe(9);
    expect(column("$[?@ == tru]")).toBe(9);
    expect(column(" $")).toBe(1);
    expect(column("$ ")).toBe(2);
  });

  it("rejects unknown functions and wrong arity", () => {
    expect(error("$[?foo(@)]")).toBe("Unknown function foo() at column 4.");
    expect(error("$[?count(@.*, @) == 1]")).toBe(
      "count() takes 1 argument at column 4.",
    );
    expect(error("$[?match(@.a) == 1]")).toBe(
      "match() takes 2 arguments at column 4.",
    );
  });

  it("enforces well-typedness (2.4.3, 2.4.9)", () => {
    expect(error("$[?length(@.*) < 3]")).toBe(
      "Argument 1 of length() must be a single value at column 11.",
    );
    expect(error("$[?count(1) == 1]")).toBe(
      "Argument 1 of count() must be a query at column 10.",
    );
    expect(error("$[?match(@.timezone, 'Europe/.*') == true]")).toBe(
      "match() gives true or false and cannot be compared at column 4.",
    );
    expect(error("$[?value(@..color)]")).toBe(
      "value() gives a value; compare it with something at column 4.",
    );
    expect(error("$[?length(@)]")).toBe(
      "length() gives a value; compare it with something at column 4.",
    );
    expect(error("$[?@.* == 1]")).toBe(
      "A query that can select several nodes cannot be compared at column 4.",
    );
    expect(error("$[?@..a == 1]")).toBe(
      "A query that can select several nodes cannot be compared at column 4.",
    );
    expect(error("$[?1]")).toBe(
      "Expected a comparison after the value at column 5.",
    );
    expect(column("$[?match(@.*, 'a')]")).toBe(10);
    expect(column("$[?length(@.a == 1) > 0]")).toBe(11);
    expect(column("$[?@.a == 1 == 2]")).toBe(13);
    expect(column("$[?!@.a == 1]")).toBe(9);
  });

  it("accepts well-typed queries", () => {
    for (const query of [
      "$[?length(@) < 3]",
      "$[?count(@.*) == 1]",
      "$[?match(@.timezone, 'Europe/.*')]",
      "$[?value(@..color) == 'red']",
      "$[?@.a==1&&@.b!=2||!(@.c<=3)]",
      "$[?@['a'][0] >= -1.5e-3]",
      "$[?$.x == @.y]",
      "$ .a",
    ])
      expect([query, parseJsonPath(query).ok]).toEqual([query, true]);
  });

  it("rejects a parenthesised expression where a value or nodelist is needed (2.4.3)", () => {
    expect(error("$[?length((@.a))==2]")).toBe(
      "Argument 1 of length() must be a single value at column 12.",
    );
    expect(error("$[?count((@.*))==2]")).toBe(
      "Argument 1 of count() must be a query at column 11.",
    );
    expect(parseJsonPath("$[?(@.a)]").ok).toBe(true);
  });

  it("throws a syntax error with its column when queried with bad text", () => {
    expect(() => queryJsonPath({}, "$.")).toThrow(JsonPathSyntaxError);
    try {
      queryJsonPath({}, "$.");
    } catch (thrown) {
      expect((thrown as JsonPathSyntaxError).column).toBe(3);
    }
  });
});

describe("JSONPath: limits", () => {
  const big = Array.from({ length: 1_500 }, (_, at) => at);

  it("caps results and says so", () => {
    const capped = queryJsonPath(big, "$[*]", { limit: 1_000 });
    expect(capped.matches).toHaveLength(1_000);
    expect(capped.capped).toBe(true);
    expect(capped.matches[999]?.pointer).toEqual([999]);
    const exact = queryJsonPath(big.slice(0, 1_000), "$[*]", { limit: 1_000 });
    expect(exact.capped).toBe(false);
    expect(queryJsonPath(big, "$..*").matches).toHaveLength(1_500);
  });

  it("refuses deep nesting with a syntax error, not a stack overflow", () => {
    const deep = `$[?${"(".repeat(5_000)}@${")".repeat(5_000)}]`;
    const result = parseJsonPath(deep);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/^Too deeply nested/);
    const filters = `$${"[?@".repeat(3_000)}${"]".repeat(3_000)}`;
    expect(parseJsonPath(filters).ok).toBe(false);
    const shallow = `$[?${"(".repeat(50)}@${")".repeat(50)}]`;
    expect(parseJsonPath(shallow).ok).toBe(true);
  });

  it("reuses a parsed query", () => {
    const parsed = parseJsonPath("$[?@ > 1497]");
    if (!parsed.ok) throw new Error(parsed.message);
    expect(values(big, "$[?@ > 1497]")).toBe("[1498,1499]");
    expect(
      queryJsonPath(big, parsed.ast).matches.map((m) => m.pointer),
    ).toEqual([[1498], [1499]]);
  });
});

// Syntax that other JSONPath dialects accept: the message names the RFC 9535
// way to write it, which the reference panel shows too.
describe("JSONPath: other dialects' syntax", () => {
  it("names the RFC way for a script expression", () => {
    expect(error("$.items[(@.length-1)]")).toBe(
      "Expected a selector at column 9. Script expressions (...) are not JSONPath: write [-1] for the last item, or a filter [?...].",
    );
  });

  it("names match() and search() for a regex literal", () => {
    expect(error("$.items[?@.name =~ /^a/]")).toBe(
      "Unexpected '=' at column 17. Regex literals (=~) are not JSONPath: use match() for the whole string or search() for any part, e.g. search(@.name, 'a').",
    );
  });

  it("names brackets for a hyphenated name, not arithmetic", () => {
    expect(error("$.content-type")).toBe(
      "Unexpected '-' at column 10. A name with a hyphen needs brackets: ['content-type'].",
    );
    expect(error("$.x[?@.first-name == 'A']")).toContain(
      "A name with a hyphen needs brackets: ['first-name'].",
    );
  });

  it("names brackets for a name that starts with a digit", () => {
    expect(error("$.items.0")).toBe(
      "Expected a name after '.' at column 9. A name starting with a digit needs brackets: [0] for an index, ['0'] for a name.",
    );
  });

  it("names && and || for the words and, or", () => {
    expect(error("$.items[?@.price > 1 and @.price < 3]")).toContain(
      "The words and, or are not JSONPath: write && and ||.",
    );
    expect(error("$.items[?@.a == 1 or @.b]")).toContain("write && and ||");
  });

  it("says methods such as .length() are not JSONPath", () => {
    expect(error("$.items.length()")).toBe(
      "Unexpected '(' at column 15. Methods such as .length() and .sum() are not JSONPath: a query selects values; use length() inside a filter.",
    );
  });

  it("names >= and <= for => and =<, and == for ===", () => {
    expect(error("$.items[?@.price => 3]")).toContain("Write >= or <=.");
    expect(error("$.items[?@.price =< 3]")).toContain("Write >= or <=.");
    expect(error("$.items[?@.name === 'bread']")).toContain(
      "Write == (JSONPath has no ===).",
    );
  });

  it("says arithmetic is not JSONPath", () => {
    expect(error("$.items[?@.price-1 > 1]")).toBe(
      "Unexpected '-' at column 17. Arithmetic (+ - * /) is not JSONPath: compare the value itself.",
    );
    expect(error("$.items[?@.price * 2 > 1]")).toContain("Arithmetic");
  });

  it("gives no hint to a negative index or slice", () => {
    expect(error("$[-x]")).toBe("Expected a selector at column 3.");
  });
});

describe("JSONPath: review fixes", () => {
  it("queries an object whose member is named isLosslessNumber", () => {
    const doc = parseJsonValue(`{"item":{"isLosslessNumber":true,"n":7}}`);
    expect(values(doc, "$.item.n")).toBe("[7]");
    expect(paths(doc, "$.item.*")).toEqual([
      "$.item.isLosslessNumber",
      "$.item.n",
    ]);
    expect(paths(doc, "$[?length(@) == 2]")).toEqual(["$.item"]);
  });

  it("compares numbers whose exponents differ beyond 2^53", () => {
    const doc = parseJsonValue("[1e9007199254740992]");
    expect(paths(doc, "$[?@ == 1e9007199254740993]")).toEqual([]);
    expect(paths(doc, "$[?@ < 1e9007199254740993]")).toEqual(["$[0]"]);
    expect(paths(parseJsonValue("[79.0]"), "$[?@ == 79]")).toEqual(["$[0]"]);
  });

  it("refuses an unpaired surrogate written raw in a string", () => {
    expect(parseJsonPath("$['a\uD800b']").ok).toBe(false);
    expect(parseJsonPath("$['a\uDC00b']").ok).toBe(false);
    expect(parseJsonPath("$[?@.a == '\uD800']").ok).toBe(false);
    expect(parseJsonPath("$['\u{1F600}']").ok).toBe(true);
  });

  it("refuses too many segments with a syntax error", () => {
    expect(parseJsonPath("$" + ".a".repeat(256)).ok).toBe(true);
    const result = parseJsonPath("$" + ".a".repeat(257));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("Too many segments");
  });

  it("refuses a prebuilt AST with too many segments, in a nested filter query too", () => {
    const names = (n: number): JsonPathQuery => ({
      root: "$",
      singular: true,
      segments: Array.from({ length: n }, () => ({
        descendant: false,
        selectors: [{ kind: "name" as const, name: "a" }],
      })),
    });
    expect(queryJsonPath({}, names(256)).matches).toEqual([]);
    expect(() => queryJsonPath({}, names(257))).toThrow(JsonPathLimitError);
    const filtered: JsonPathQuery = {
      root: "$",
      singular: false,
      segments: [
        {
          descendant: false,
          selectors: [
            {
              kind: "filter",
              expr: {
                kind: "not",
                offset: 0,
                expr: { kind: "query", offset: 0, query: names(257) },
              },
            },
          ],
        },
      ],
    };
    expect(() => queryJsonPath([1], filtered)).toThrow(JsonPathLimitError);
  });

  it("runs a long chain of && and || without a stack overflow", () => {
    for (const op of ["&&", "||"]) {
      const query = "$[?" + Array(5000).fill("@").join(op) + "]";
      expect(paths([0], query)).toEqual(["$[0]"]);
    }
    expect(paths([0, 1], "$[?@ == 0 || @ == 1 && @ == 0]")).toEqual(["$[0]"]);
  });
});
