import { describe, expect, it } from "vitest";
import {
  alignArrays,
  compareJson,
  comparisonToPatch,
  type DiffChild,
  type DiffNode,
  type JsonComparison,
} from "./compare";
import { applyJsonPatch, diffJson } from "./diff";
import { parseJsonValue } from "./parse-value";
import type { JsonValue } from "./types";

const parse = (text: string) => parseJsonValue(text);
const cmp = (left: string, right: string, dpCells?: number) =>
  compareJson(
    parse(left),
    parse(right),
    dpCells === undefined ? {} : { dpCells },
  );

/** The changes in pre-order as "kind path" lines, paths as JSON Pointers on the side that has the value. */
function changes(result: JsonComparison): string[] {
  const lines: string[] = [];
  const walk = (node: DiffNode, path: string) => {
    if (node.kind === "nested") {
      for (const child of node.children) {
        if (child.kind === "same") continue;
        const segment =
          child.key ??
          String(child.kind === "removed" ? child.leftIndex : child.rightIndex);
        walk(child, `${path}/${segment}`);
      }
      return;
    }
    lines.push(`${node.kind} ${path}`);
  };
  if (result.root) walk(result.root, "");
  return lines;
}

/** Each child as a short line, for asserting the shape of one level. */
function shape(children: readonly DiffChild[]): string[] {
  return children.map((child) => {
    if (child.kind === "same")
      return child.keys
        ? `same ${child.keys.join(",")}`
        : `same ${child.count}@${child.leftStart}/${child.rightStart}`;
    const at = child.key ?? `${child.leftIndex}/${child.rightIndex}`;
    return `${child.kind} ${at}`;
  });
}

function nested(node: DiffNode | null): Extract<DiffNode, { kind: "nested" }> {
  if (node?.kind !== "nested") throw new Error(`not nested: ${node?.kind}`);
  return node;
}

describe("compareJson semantics", () => {
  it("ignores key order and whitespace and says when key order differed", () => {
    const result = cmp('{"a":1,"b":[1,2]}', '{ "b" : [1, 2], "a": 1 }');
    expect(result.root).toBeNull();
    expect(result.keyOrderDiffers).toBe(true);
    expect(cmp('{"a":1,"b":2}', '{"a":1,"b":2}').keyOrderDiffers).toBe(false);
  });

  it("compares numbers by their exact text", () => {
    for (const [left, right] of [
      ["79.0", "79"],
      ["1e2", "100"],
      ["-0", "0"],
    ])
      expect(changes(cmp(`{"n":${left}}`, `{"n":${right}}`))).toEqual([
        "changed /n",
      ]);
  });

  it("never equates values of different types", () => {
    expect(changes(cmp('{"a":"79"}', '{"a":79}'))).toEqual(["changed /a"]);
    expect(changes(cmp("1", "[1]"))).toEqual(["changed "]);
    expect(changes(cmp("null", "false"))).toEqual(["changed "]);
    expect(changes(cmp('""', "null"))).toEqual(["changed "]);
    expect(changes(cmp("1", '{"a":1}'))).toEqual(["changed "]);
  });

  it("tells missing from null", () => {
    const removed = cmp('{"a":null}', "{}");
    expect(changes(removed)).toEqual(["removed /a"]);
    expect(nested(removed.root).children[0]).toMatchObject({
      kind: "removed",
      left: null,
    });
    expect(changes(cmp("{}", '{"a":null}'))).toEqual(["added /a"]);
    expect(cmp('{"a":null}', '{"a":null}').root).toBeNull();
  });

  it("makes a type change one changed entry without children", () => {
    for (const [left, right] of [
      ['{"a":{"x":1}}', '{"a":[1]}'],
      ['{"a":[1]}', '{"a":{"x":1}}'],
    ]) {
      const result = cmp(left!, right!);
      expect(changes(result)).toEqual(["changed /a"]);
      expect(nested(result.root).children[0]).not.toHaveProperty("children");
    }
    expect(cmp('{"x":1}', "[1]").root).toMatchObject({ kind: "changed" });
  });

  it("nests a deep change and keeps its siblings as runs", () => {
    const result = cmp(
      '{"p":1,"a":{"b":{"c":1,"d":2},"e":3},"q":2}',
      '{"p":1,"a":{"b":{"c":9,"d":2},"e":3},"q":2}',
    );
    const root = nested(result.root);
    expect(root.changes).toBe(1);
    expect(shape(root.children)).toEqual(["same p", "nested a", "same q"]);
    const a = nested(root.children[1] as DiffNode);
    expect(a.changes).toBe(1);
    expect(shape(a.children)).toEqual(["nested b", "same e"]);
    expect(shape(nested(a.children[0] as DiffNode).children)).toEqual([
      "changed c",
      "same d",
    ]);
  });

  it("orders many right-only members in linear time", () => {
    const right: Record<string, number> = { a: 1 };
    for (let k = 0; k < 200_000; k += 1) right[`k${k}`] = k;
    const started = performance.now();
    const result = compareJson({ a: 1 }, right);
    expect(performance.now() - started).toBeLessThan(3_000);
    expect(result.summary.added).toBe(200_000);
  });

  it("orders members by the left side, placing right-only names after their right neighbour", () => {
    expect(
      shape(nested(cmp('{"a":1,"c":1}', '{"a":2,"b":1,"c":2}').root).children),
    ).toEqual(["changed a", "added b", "changed c"]);
    expect(
      shape(nested(cmp('{"c":1}', '{"x":1,"y":1,"c":2}').root).children),
    ).toEqual(["added x", "added y", "changed c"]);
  });

  it("keeps a large array with one edit as three children", () => {
    const left = Array.from({ length: 10_000 }, (_, i) => i);
    const right = [...left];
    right[5_000] = -1;
    const root = nested(compareJson(left, right).root);
    expect(shape(root.children)).toEqual([
      "same 5000@0/0",
      "changed 5000/5000",
      "same 4999@5001/5001",
    ]);
  });

  it("counts the mockup's example", () => {
    const left = {
      id: 48213,
      status: "paid",
      customer: { name: "Ada", tier: null },
      items: [
        { sku: "A", qty: 1, price: parse("79.0") },
        { sku: "B", qty: 2, price: parse("12.5") },
      ],
      total: parse("104.0"),
    } as JsonValue;
    const right = {
      id: 48213,
      status: "refunded",
      customer: { name: "Ada" },
      items: [
        { sku: "A", qty: 1, price: parse("79") },
        { sku: "B", qty: 2, price: parse("12.5") },
        { sku: "C", qty: 1, price: parse("3") },
      ],
      total: parse("107.0"),
    } as JsonValue;
    const result = compareJson(left, right);
    expect(result.summary).toEqual({ changed: 3, added: 1, removed: 1 });
    expect(changes(result)).toEqual([
      "changed /status",
      "removed /customer/tier",
      "changed /items/0/price",
      "added /items/2",
      "changed /total",
    ]);
    expect(result.values).toEqual({ left: 16, right: 19 });
  });

  it("accepts plain numbers and lossless numbers alike", () => {
    expect(compareJson({ n: 1 }, parse('{"n":1}')).root).toBeNull();
    expect(changes(compareJson({ n: 1 }, parse('{"n":1.0}')))).toEqual([
      "changed /n",
    ]);
  });
});

/** Alignment as "=" same, "~" paired, "-" removed, "+" added, with indexes. */
function aligned(left: string, right: string, dpCells?: number): string[] {
  return alignArrays(
    parse(left) as JsonValue[],
    parse(right) as JsonValue[],
    dpCells === undefined ? {} : { dpCells },
  ).flatMap((op) => {
    if (op.kind === "same")
      return Array.from(
        { length: op.count },
        (_, i) => `=${op.left + i}/${op.right + i}`,
      );
    if (op.kind === "pair") return [`~${op.left}/${op.right}`];
    if (op.kind === "removed") return [`-${op.left}`];
    return [`+${op.right}`];
  });
}

const A = '{"id":1,"a":1,"b":1,"c":1}';
const A2 = '{"id":1,"a":1,"b":1,"c":2}';
const B = '{"id":2,"a":2,"b":2,"c":2}';
const C = '{"id":3,"a":3,"b":3,"c":3}';
const X = '{"id":0,"x":0}';

describe("alignArrays", () => {
  it("finds one inserted record at the head", () => {
    expect(aligned(`[${A},${B},${C}]`, `[${X},${A},${B},${C}]`)).toEqual([
      "+0",
      "=0/1",
      "=1/2",
      "=2/3",
    ]);
    expect(
      diffJson(parse(`[${A},${B},${C}]`), parse(`[${X},${A},${B},${C}]`)),
    ).toEqual([{ op: "add", path: "/0", value: parse(X) }]);
  });

  it("handles inserts, removals, appends and truncation", () => {
    expect(aligned("[1,2,3]", "[1,9,2,3]")).toEqual([
      "=0/0",
      "+1",
      "=1/2",
      "=2/3",
    ]);
    expect(aligned("[1,2,3]", "[2,3]")).toEqual(["-0", "=1/0", "=2/1"]);
    expect(aligned("[1,2,3]", "[1,3]")).toEqual(["=0/0", "-1", "=2/1"]);
    expect(aligned("[1,2]", "[1,2,3]")).toEqual(["=0/0", "=1/1", "+2"]);
    expect(aligned("[1,2,3]", "[1]")).toEqual(["=0/0", "-1", "-2"]);
  });

  it("pairs a record edited in place", () => {
    expect(aligned(`[${A},${B}]`, `[${A2},${B}]`)).toEqual(["~0/0", "=1/1"]);
  });

  it("keeps an edited record paired next to an insert", () => {
    expect(aligned(`[${A},${B}]`, `[${X},${A2},${B}]`)).toEqual([
      "+0",
      "~0/1",
      "=1/2",
    ]);
    expect(aligned(`[${A},${B}]`, `[${X},${A2}]`)).toEqual([
      "+0",
      "~0/1",
      "-1",
    ]);
  });

  it("pairs dissimilar records by position only when the counts match", () => {
    const D = '{"id":1,"a":9,"b":9,"c":9}';
    expect(aligned(`[${A}]`, `[${D}]`)).toEqual(["~0/0"]);
    expect(aligned(`[${A}]`, `[${D},${X}]`)).toEqual(["-0", "+0", "+1"]);
  });

  it("never ignores order: a moved element is removed and added", () => {
    expect(aligned("[1,2,3]", "[2,3,1]")).toEqual(["-0", "=1/0", "=2/1", "+2"]);
    expect(cmp("[1,2,3]", "[3,2,1]").root).not.toBeNull();
  });

  it("breaks ties among duplicates the same way every time", () => {
    expect(aligned(`[${A},${A},${B}]`, `[${A},${B}]`)).toEqual([
      "=0/0",
      "-1",
      "=2/1",
    ]);
    expect(aligned("[1,1,1]", "[1,1]")).toEqual(["=0/0", "=1/1", "-2"]);
    expect(aligned(`[${A},${B},${A}]`, `[${A},${A}]`)).toEqual([
      "=0/0",
      "-1",
      "=2/1",
    ]);
  });

  it("pairs scalars in place and splits unrelated ones", () => {
    expect(aligned('["a","b"]', '["a","c"]')).toEqual(["=0/0", "~1/1"]);
    expect(aligned('["x","b"]', '["b","y"]')).toEqual(["-0", "=1/0", "+1"]);
    expect(changes(cmp("[1,{}]", "[1,[]]"))).toEqual(["changed /1"]);
  });

  it("pairs an edited inner array", () => {
    expect(aligned("[[1,2,3],[4]]", "[[1,2,9],[4]]")).toEqual(["~0/0", "=1/1"]);
  });

  it("uses anchors above the table cap", () => {
    const records = Array.from({ length: 1_000 }, (_, i) => ({
      id: i,
      v: `r${i}`,
    }));
    const inserted = [
      ...records.slice(0, 500),
      { id: -1 },
      ...records.slice(500),
    ];
    const result = compareJson(records, inserted, { dpCells: 0 });
    expect(changes(result)).toEqual(["added /500"]);
    // Reordered too, so trimming alone cannot settle it.
    const left = [{ id: "z" }, ...records, { id: "y" }];
    const right = [{ id: "y" }, ...inserted, { id: "z" }];
    expect(changes(compareJson(left, right, { dpCells: 0 }))).toEqual([
      "changed /0/id",
      "added /501",
      "changed /1002/id",
    ]);
  });

  it("falls back to position for a large gap without anchors and stays a correct patch", () => {
    // Neither end trims and every shared value repeats, so no anchor exists.
    const left = [0, 1, 0, 1];
    const right = [9, 0, 1, 0, 1, 8];
    expect(alignArrays(left, right, { dpCells: 16 })).toEqual([
      { kind: "pair", left: 0, right: 0 },
      { kind: "pair", left: 1, right: 1 },
      { kind: "pair", left: 2, right: 2 },
      { kind: "pair", left: 3, right: 3 },
      { kind: "added", right: 4 },
      { kind: "added", right: 5 },
    ]);
    const result = compareJson(left, right, { dpCells: 16 });
    expect(applyJsonPatch(left, comparisonToPatch(result))).toEqual(right);
  });

  it("bounds anchor rescans when each gap exposes only one more anchor", () => {
    // x1 is the only unique match; each trailing gap makes the next x unique.
    const n = 4_000;
    const left = Array.from({ length: n }, (_, i) => `x${i}`);
    const right: string[] = [];
    for (let k = 1; k < n; k += 1) right.push(left[k]!, left[k - 1]!);
    right.push(left[n - 1]!, "!");
    const started = performance.now();
    const result = compareJson(left, right);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(applyJsonPatch(left, comparisonToPatch(result))).toEqual(right);
  });

  it("still pairs records by a late identity member within the scan budget", () => {
    const record = (id: number, v: number) => ({
      a: 0,
      b: 0,
      c: 0,
      d: 0,
      id,
      v,
    });
    const left = Array.from({ length: 2_000 }, (_, i) => record(i, 0));
    const right = [record(-1, 1), ...left.map((_, i) => record(i, 1))];
    const added = alignArrays(left, right).filter((op) => op.kind === "added");
    expect(added).toEqual([{ kind: "added", right: 0 }]);
  });

  it("notes key order only for pairs the alignment keeps", () => {
    const left = '[{"a":1,"b":2},2,3]';
    const right = '[2,3,{"b":2,"a":1}]';
    expect(cmp(left, right).keyOrderDiffers).toBe(false);
    expect(cmp(left, right, 0).keyOrderDiffers).toBe(false);
    expect(cmp('[{"a":1,"b":2},2]', '[{"b":2,"a":1},2]').keyOrderDiffers).toBe(
      true,
    );
  });

  it("treats a member named isLosslessNumber as an ordinary member", () => {
    const result = cmp(
      '{"isLosslessNumber":true,"x":1}',
      '{"isLosslessNumber":true,"x":2}',
    );
    expect(changes(result)).toEqual(["changed /x"]);
  });

  it("never calls a hash collision equal", () => {
    const result = compareJson([{ a: 1 }, { b: 2 }], [{ a: 1 }, { b: 3 }], {
      hash: () => 7,
    });
    expect(changes(result)).toEqual(["changed /1/b"]);
    expect(
      compareJson([1, 2], [1, 3], { hash: () => 7, dpCells: 0 }).root,
    ).not.toBeNull();
  });

  it("prefers exact matches over any number of similar pairs", () => {
    const record = (id: number, fields: number) =>
      Object.fromEntries([
        ["id", id],
        ...Array.from({ length: fields }, (_, k) => [`f${k}`, "x"]),
      ]);
    // A window of records shifted by one: one removed, the rest unchanged, one added.
    for (const [n, fields] of [
      [2, 2],
      [9, 9],
      [15, 19],
    ] as const) {
      const left = Array.from({ length: n }, (_, i) => record(i, fields));
      const right = Array.from({ length: n }, (_, i) => record(i + 1, fields));
      expect(changes(compareJson(left, right))).toEqual([
        "removed /0",
        `added /${n - 1}`,
      ]);
    }
  });

  it("anchors edited records on a unique member above the table cap", () => {
    for (const n of [257, 1_000]) {
      const left = Array.from({ length: n }, (_, i) => ({
        id: i,
        name: `n${i}`,
        email: `e${i}@x`,
        active: true,
        updatedAt: "old",
      }));
      const right = [
        { id: -1, name: "new", email: "new@x", active: true, updatedAt: "new" },
        ...left.map((record) => ({ ...record, updatedAt: "new" })),
      ];
      const result = compareJson(left, right);
      expect(result.summary).toEqual({ changed: n, added: 1, removed: 0 });
      expect(changes(result)[0]).toBe("added /0");
      expect(changes(result)[1]).toBe("changed /1/updatedAt");
    }
  });

  it("caps the table work per array and anchors the rest", () => {
    // Every 50th record unchanged, the others edited, one inserted: many small regions.
    const left = Array.from({ length: 2_000 }, (_, i) => ({
      id: i,
      v: "a",
      w: i % 50 === 0 ? "same" : "old",
    }));
    const right = left.map((record) =>
      record.w === "same" ? record : { ...record, w: "new" },
    );
    right.splice(1_000, 0, { id: -1, v: "b", w: "z" });
    const result = compareJson(left, right, { dpBudget: 0 });
    expect(result.summary).toEqual({ changed: 1_960, added: 1, removed: 0 });
    expect(applyJsonPatch(left, comparisonToPatch(result))).toEqual(right);
    // Wide records between sparse anchors: a table per region took seconds.
    const wide = (i: number, v: string) =>
      Object.fromEntries([
        ["id", i],
        ["v", v],
        ...Array.from({ length: 60 }, (_, k) => [`f${k}`, k]),
      ]);
    const many = Array.from({ length: 10_000 }, (_, i) => wide(i, "a"));
    const edited = many.map((record, i) => (i % 250 ? wide(i, "b") : record));
    const started = performance.now();
    const ops = alignArrays(many, edited, { dpBudget: 0 });
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(ops.filter((op) => op.kind === "pair")).toHaveLength(9_960);
  });

  it("handles empty arrays", () => {
    expect(aligned("[]", "[1,2]")).toEqual(["+0", "+1"]);
    expect(aligned("[1,2]", "[]")).toEqual(["-0", "-1"]);
    expect(aligned("[]", "[]")).toEqual([]);
  });
});

describe("comparisonToPatch", () => {
  const roundTrip = (left: JsonValue, right: JsonValue, dpCells?: number) => {
    const result = compareJson(
      left,
      right,
      dpCells === undefined ? {} : { dpCells },
    );
    const patched = applyJsonPatch(left, comparisonToPatch(result));
    expect(patched).toEqual(right);
    expect(compareJson(patched, right).root).toBeNull();
  };

  it("orders array operations: removes high to low, adds low to high, then nested at right indexes", () => {
    const left = parse(`[${A},1,2,3,${B}]`);
    const right = parse(`[9,${A2},2,8,${B},7]`);
    const ops = comparisonToPatch(compareJson(left, right));
    // 3 against 8 sits between two pairs with one element each side, so it is an in-place change.
    expect(ops.map((op) => `${op.op} ${op.path}`)).toEqual([
      "remove /1",
      "add /0",
      "add /5",
      "replace /1/c",
      "replace /3",
    ]);
    roundTrip(left, right);
  });

  it("writes the root as an empty path and escapes names", () => {
    expect(comparisonToPatch(cmp("1", "2"))).toEqual([
      { op: "replace", path: "", value: parse("2") },
    ]);
    expect(
      comparisonToPatch(cmp('{"a/b":1,"c~d":1}', '{"a/b":2}')).map(
        (op) => op.path,
      ),
    ).toEqual(["/a~1b", "/c~0d"]);
  });

  it("reproduces the right side on generated pairs", () => {
    let seed = 42;
    const random = () => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return seed / 2 ** 32;
    };
    const scalar = (): JsonValue =>
      [null, true, 1, parse("1.0"), "s", "t", 2][Math.floor(random() * 7)]!;
    const value = (depth: number): JsonValue => {
      const roll = random();
      if (depth > 3 || roll < 0.4) return scalar();
      if (roll < 0.7)
        return Array.from({ length: Math.floor(random() * 6) }, () =>
          value(depth + 1),
        );
      const object: Record<string, JsonValue> = {};
      for (let i = Math.floor(random() * 5); i > 0; i -= 1)
        object[`k${Math.floor(random() * 6)}`] = value(depth + 1);
      return object;
    };
    const mutate = (input: JsonValue, depth: number): JsonValue => {
      if (random() < 0.15) return value(depth);
      if (Array.isArray(input)) {
        const out = input.map((item) => mutate(item, depth + 1));
        if (random() < 0.3)
          out.splice(
            Math.floor(random() * (out.length + 1)),
            0,
            value(depth + 1),
          );
        if (random() < 0.3 && out.length)
          out.splice(Math.floor(random() * out.length), 1);
        return out;
      }
      if (
        input !== null &&
        typeof input === "object" &&
        !("isLosslessNumber" in input)
      ) {
        const out: Record<string, JsonValue> = {};
        for (const [key, child] of Object.entries(input))
          if (random() > 0.15) out[key] = mutate(child, depth + 1);
        if (random() < 0.3)
          out[`n${Math.floor(random() * 3)}`] = value(depth + 1);
        return out;
      }
      return input;
    };
    for (let i = 0; i < 300; i += 1) {
      const left = value(0);
      const right = mutate(left, 0);
      roundTrip(left, right);
      roundTrip(left, right, 0);
    }
  });
});
