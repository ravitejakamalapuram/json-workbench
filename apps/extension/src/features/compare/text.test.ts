import type { JsonValue } from "@json-workbench/core";
import { describe, expect, it } from "vitest";
import { LIMITS } from "../../platform/types";
import { boundedJson, summary } from "./text";

/** `target` behind a proxy that counts the members read. */
function counted<T extends object>(target: T) {
  const reads = { count: 0 };
  const proxy = new Proxy(target, {
    get(object, key, receiver) {
      if (typeof key === "string" && Object.hasOwn(object, key))
        reads.count += 1;
      return Reflect.get(object, key, receiver);
    },
  });
  return { proxy: proxy as unknown as JsonValue, reads };
}

describe("bounded previews", () => {
  it("reads only the array items it writes", () => {
    const { proxy, reads } = counted(
      Array.from({ length: 100_000 }, (_, i) => i),
    );
    expect(boundedJson(proxy, 40).cut).toBe(true);
    expect(reads.count).toBeLessThan(100);
  });

  it("reads only the object members it writes", () => {
    const { proxy, reads } = counted(
      Object.fromEntries(
        Array.from({ length: 100_000 }, (_, i) => [`k${i}`, i]),
      ),
    );
    expect(boundedJson(proxy, 40).cut).toBe(true);
    expect(reads.count).toBeLessThan(100);
    reads.count = 0;
    expect(summary(proxy)).toBe('{100000} "k0": 0…');
    expect(reads.count).toBeLessThan(5);
  });

  it("cuts a summary whose first key is long, keeping the count", () => {
    const key = "x".repeat(5_000);
    const text = summary({ [key]: 1 });
    expect(text.length).toBeLessThanOrEqual(LIMITS.previewChars + 1);
    expect(text.startsWith(`{1} "xxx`)).toBe(true);
    expect(text.endsWith("…")).toBe(true);
  });
});
