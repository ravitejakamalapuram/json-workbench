import { describe, expect, it } from "vitest";
import { applyJsonPatch, diffJson, toJsonPatch } from "./diff";
import { jsonEqual } from "./json-equal";
import { parseJsonValue } from "./parse-value";
import type { JsonValue } from "./types";

describe("JSON diff", () => {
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
