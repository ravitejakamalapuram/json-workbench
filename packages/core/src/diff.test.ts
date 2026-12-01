import { describe, expect, it } from "vitest";
import { applyJsonPatch, diffJson, toJsonPatch } from "./diff";
import { jsonEqual } from "./json-equal";
import { parseJsonValue } from "./parse-value";
import type { JsonValue } from "./types";

describe("JSON diff", () => {
  it("compares numbers by value in a JSON Patch test", () => {
    const doc = parseJsonValue('{"n":1.0,"a":[1e2],"b":{"c":-0},"s":"1"}');
    const result = applyJsonPatch(doc, [
      { op: "test", path: "/n", value: parseJsonValue("1") },
      { op: "test", path: "/a", value: [parseJsonValue("100.00")] },
      { op: "test", path: "/b", value: { c: 0 } },
      { op: "replace", path: "/n", value: 2 },
    ]);
    expect(result).toMatchObject({ n: 2 });
    expect(() =>
      applyJsonPatch(doc, [{ op: "test", path: "/s", value: 1 }]),
    ).toThrow("test failed");
    const big = parseJsonValue("12345678901234567890");
    expect(() =>
      applyJsonPatch(big, [
        { op: "test", path: "", value: parseJsonValue("12345678901234567891") },
      ]),
    ).toThrow("test failed");
  });

  it("rejects array indexes with a leading zero", () => {
    const doc: JsonValue = [10];
    expect(() =>
      applyJsonPatch(doc, [{ op: "replace", path: "/00", value: 1 }]),
    ).toThrow("not found");
    expect(doc).toEqual([10]);
    expect(
      applyJsonPatch({ "00": 1 }, [{ op: "replace", path: "/00", value: 2 }]),
    ).toEqual({ "00": 2 });
    expect(
      applyJsonPatch([10], [{ op: "replace", path: "/0", value: 1 }]),
    ).toEqual([1]);
  });

  it("round-trips a diff as a JSON Patch that reproduces the target", () => {
    const left = { user: { id: 1, tags: ["a"] }, drop: true };
    const right = { user: { id: 2, tags: ["a", "b"] } };
    const patch = toJsonPatch(diffJson(left, right));
    expect(patch).toContainEqual({ op: "remove", path: "/drop" });
    expect(applyJsonPatch(left, patch)).toEqual(right);
  });

  it("emits structural paths and preserves changed values", () => {
    expect(
      diffJson({ user: { id: 1 } }, { user: { id: 2 }, ok: true }),
    ).toEqual([
      { op: "replace", path: "/user/id", from: 1, value: 2 },
      { op: "add", path: "/ok", value: true },
    ]);
  });

  it("applies lossless JSON Patch operations", () => {
    const result = applyJsonPatch(
      { users: [{ id: 1 }, { id: 2 }], active: false },
      [
        { op: "replace", path: "/active", value: true },
        { op: "add", path: "/users/2", value: { id: 3 } },
        { op: "test", path: "/users/0/id", value: 1 },
        { op: "copy", from: "/users/1", path: "/backup" },
      ],
    );
    expect(result).toEqual({
      users: [{ id: 1 }, { id: 2 }, { id: 3 }],
      active: true,
      backup: { id: 2 },
    });
  });

  it("compares types before text", () => {
    expect(
      diffJson({ a: "79" }, parseJsonValue('{"a":79}') as JsonValue),
    ).toHaveLength(1);
    expect(diffJson(1, [1])).toEqual([
      { op: "replace", path: "", from: 1, value: [1] },
    ]);
    expect(() =>
      applyJsonPatch({ a: "1" }, [{ op: "test", path: "/a", value: 1 }]),
    ).toThrow("JSON Patch test failed");
  });

  it("replaces in arrays and at the root instead of inserting", () => {
    expect(
      applyJsonPatch([1, 2, 3], [{ op: "replace", path: "/1", value: 9 }]),
    ).toEqual([1, 9, 3]);
    expect(
      applyJsonPatch({ a: 1 }, [{ op: "replace", path: "", value: 2 }]),
    ).toBe(2);
    expect(() =>
      applyJsonPatch([1], [{ op: "replace", path: "/1", value: 2 }]),
    ).toThrow();
    expect(() =>
      applyJsonPatch({}, [{ op: "replace", path: "/a", value: 2 }]),
    ).toThrow();
    const left = [1, 2, 3, 4];
    const right = [1, 4];
    expect(applyJsonPatch(left, toJsonPatch(diffJson(left, right)))).toEqual(
      right,
    );
  });

  it("keeps a __proto__ member as an own member", () => {
    const pairs = [
      ['{"a":2}', '{"__proto__":{"x":1},"a":2}'],
      ['{"__proto__":{"x":1},"a":2}', '{"__proto__":{"x":1},"a":3}'],
      ['{"__proto__":{"x":1}}', '{"__proto__":{"x":2}}'],
      ['{"__proto__":{"x":1},"a":1}', '{"a":1}'],
    ];
    for (const [l, r] of pairs) {
      const left = parseJsonValue(l!);
      const right = parseJsonValue(r!);
      const out = applyJsonPatch(left, toJsonPatch(diffJson(left, right)));
      expect(Object.keys(out as object).sort()).toEqual(
        Object.keys(right as object).sort(),
      );
      expect(jsonEqual(out, right)).toBe(true);
    }
    expect(() =>
      applyJsonPatch({}, [{ op: "remove", path: "/toString" }]),
    ).toThrow();
    expect(() =>
      applyJsonPatch({}, [{ op: "replace", path: "/constructor", value: 1 }]),
    ).toThrow();
  });
});
