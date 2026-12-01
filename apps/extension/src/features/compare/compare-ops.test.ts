import {
  applyJsonPatch,
  compareJson,
  parseJsonValue,
} from "@json-workbench/core";
import { describe, expect, it, vi } from "vitest";
import { readBytes } from "../../platform/doc/read";
import { buildMemoryIndex } from "../../platform/doc/memory-index";
import { MiB, TooLargeError } from "../../platform/types";
import { createCompareHandlers, type SideArg } from "./compare-ops";
import { LEFT, RIGHT } from "./fixtures";

// Counted, to show the identical-only byte check reads nothing for a changed result.
vi.mock("../../platform/doc/read", async (original) => {
  const actual = await original<typeof import("../../platform/doc/read")>();
  return { ...actual, readBytes: vi.fn(actual.readBytes) };
});

const ctx = (progress: (value: { phase: string }) => void = () => {}) => ({
  signal: new AbortController().signal,
  progress,
  partial: () => undefined,
});

const side = (text: string, extra: Partial<SideArg> = {}): SideArg => ({
  source: new Blob([text]),
  format: "json",
  pointer: "",
  ...extra,
});

async function session(left = LEFT, right = RIGHT, maxBytes = 64 * MiB) {
  const handlers = createCompareHandlers();
  const result = await handlers.run(
    { left: side(left), right: side(right), maxBytes },
    ctx(),
  );
  return { handlers, result };
}

describe("compare worker: check", () => {
  it("gives the doc engine's issue for invalid text, so the wording is Raw's", async () => {
    const { check } = createCompareHandlers();
    expect(await check({ text: '{"a":1}', format: "json" }, ctx())).toEqual({
      ok: true,
    });
    for (const text of [
      '{\n  "id": 48213,\n  "status": "refunded"\n  "customer": {}\n}',
      "[1,2,",
      '{"a" 1}',
    ]) {
      const built = await buildMemoryIndex(
        new TextEncoder().encode(text),
        "json",
      );
      const issue = built.kind === "invalid" ? built.issues[0] : undefined;
      expect(issue).toBeDefined();
      expect(await check({ text, format: "json" }, ctx())).toEqual({
        ok: false,
        issue,
      });
    }
  });
});

describe("compare worker: run", () => {
  it("returns the summary, value counts and row counts, reporting each phase", async () => {
    const phases: string[] = [];
    const { run } = createCompareHandlers();
    const result = await run(
      { left: side(LEFT), right: side(RIGHT), maxBytes: 64 * MiB },
      ctx(({ phase }) => phases.push(phase)),
    );
    expect(result).toMatchObject({
      summary: { changed: 3, added: 1, removed: 1 },
      rows: { split: 15, unified: 13 },
      keyOrderDiffers: false,
      textDiffers: true,
    });
    expect(phases).toEqual(["left", "right", "diff"]);
  });

  it("says why identical values did not count", async () => {
    const same = await session('{"a":1,"b":2}', '{"a":1,"b":2}');
    expect(same.result).toMatchObject({
      textDiffers: false,
      keyOrderDiffers: false,
    });
    expect(same.result.values).toEqual({ left: 3, right: 3 });
    const reordered = await session('{"a":1,"b":2}', '{ "b": 2, "a": 1 }');
    expect(reordered.result).toMatchObject({
      textDiffers: true,
      keyOrderDiffers: true,
    });
  });

  it("does not claim a text difference for equal selected values it did not read as text", async () => {
    const source = new Blob(['{"a":{"x":1},"b":2}']);
    const { run } = createCompareHandlers();
    const result = await run(
      {
        left: side("", { source, pointer: "/a" }),
        right: side("", { source, pointer: "/a" }),
        maxBytes: 64 * MiB,
      },
      ctx(),
    );
    expect(result).toMatchObject({ textDiffers: null, keyOrderDiffers: false });
  });

  it("reads the two whole texts again only when nothing differs", async () => {
    const reads = vi.mocked(readBytes);
    reads.mockClear();
    await session('{"a":1}', '{"a":2}');
    const changed = reads.mock.calls.length;
    reads.mockClear();
    await session('{"a":1}', '{"a":1}');
    expect(reads.mock.calls.length).toBe(changed + 2);
  });

  it("compares a JSONL side as the array of its records", async () => {
    const { result } = await (async () => {
      const handlers = createCompareHandlers();
      return {
        result: await handlers.run(
          {
            left: side('{"a":1}\n{"a":2}\n', { format: "jsonl" }),
            right: side('[{"a":1},{"a":3}]'),
            maxBytes: 64 * MiB,
          },
          ctx(),
        ),
      };
    })();
    expect(result.summary).toEqual({ changed: 1, added: 0, removed: 0 });
  });

  it("gives each side a share of the limit by size and refuses one that does not fit", async () => {
    const { run } = createCompareHandlers();
    const many = `[${Array(3_000).fill("1").join(",")}]`;
    await expect(
      run({ left: side(many), right: side(many), maxBytes: 20_000 }, ctx()),
    ).rejects.toThrow(TooLargeError);
  });

  it("answers the other ops only for a comparison it holds", async () => {
    const { rows } = createCompareHandlers();
    expect(() => rows({ layout: "split", offset: 0, limit: 1 }, ctx())).toThrow(
      "Compare again",
    );
  });
});

describe("compare worker: session ops", () => {
  it("reads windows of rows in both layouts", async () => {
    const { handlers } = await session();
    expect(
      await handlers.rows({ layout: "split", offset: 14, limit: 200 }, ctx()),
    ).toHaveLength(1);
    expect(
      (
        await handlers.rows({ layout: "unified", offset: 0, limit: 3 }, ctx())
      )[0],
    ).toMatchObject({ kind: "path", path: "$.status" });
    expect(
      await handlers.rows({ layout: "split", offset: 99, limit: 5 }, ctx()),
    ).toEqual([]);
  });

  it("folds, toggles Only changes, locates and steps with a new version each time", async () => {
    const { handlers, result } = await session();
    const [fold] = await handlers.rows(
      { layout: "split", offset: 1, limit: 1 },
      ctx(),
    );
    const opened = await handlers.setFold(
      { id: fold && "id" in fold ? fold.id : "", open: true },
      ctx(),
    );
    expect(opened).toMatchObject({ split: 16, row: 1 });
    expect(opened.version).toBeGreaterThan(result.rows.version);
    expect(
      (await handlers.setOnlyChanges({ on: false, keep: null }, ctx())).split,
    ).toBe(18);
    expect(
      (await handlers.locate({ change: 4, layout: "unified" }, ctx())).row,
    ).toBe(11);
    expect(
      await handlers.step({ layout: "split", row: 0, direction: 1 }, ctx()),
    ).toEqual({
      change: 0,
    });
    expect(
      await handlers.step({ layout: "split", row: 0, direction: -1 }, ctx()),
    ).toBeNull();
  });

  it("details a change and copies either side as pretty JSON", async () => {
    const { handlers } = await session();
    expect(await handlers.detail({ change: 0 }, ctx())).toMatchObject({
      kind: "changed",
      rightPath: "$.status",
      left: { text: '"paid"' },
    });
    expect(await handlers.value({ change: 4, side: "right" }, ctx())).toBe(
      '{\n  "sku": "GC-010",\n  "price": 25,\n  "qty": 1\n}',
    );
    expect(() => handlers.value({ change: 4, side: "left" }, ctx())).toThrow(
      "no left value",
    );
  });

  it("writes an RFC 6902 patch that turns the left value into the right", async () => {
    const { handlers } = await session();
    const patch = parseJsonValue(await handlers.patch({}, ctx()));
    const result = applyJsonPatch(
      parseJsonValue(LEFT),
      patch as unknown as Parameters<typeof applyJsonPatch>[1],
    );
    expect(compareJson(result, parseJsonValue(RIGHT)).root).toBeNull();
  });

  it("refuses to copy more text than the page holds, saying how large it is", async () => {
    const big = `"${"x".repeat(2 * MiB + 10)}"`;
    const { handlers } = await session('"a"', big);
    expect(() => handlers.value({ change: 0, side: "right" }, ctx())).toThrow(
      /2 MB as text, more than the 2 MB/,
    );
    expect(() => handlers.patch({}, ctx())).toThrow(TooLargeError);
  });

  it("sends only plain data", async () => {
    const { handlers } = await session();
    const rows = await handlers.rows(
      { layout: "split", offset: 0, limit: 200 },
      ctx(),
    );
    expect(JSON.stringify(rows)).not.toContain("isLosslessNumber");
    expect(structuredClone(rows)).toEqual(rows);
  });
});
