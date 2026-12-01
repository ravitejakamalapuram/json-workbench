import { compareJson, parseJsonValue } from "@json-workbench/core";
import { describe, expect, it } from "vitest";
import { CompareLayout } from "./layout";
import { LEFT, RIGHT } from "./fixtures";
import type { CompareCell, SplitRow, UnifiedRow } from "./rows";

const example = () =>
  new CompareLayout(compareJson(parseJsonValue(LEFT), parseJsonValue(RIGHT)));

/** A row as "depth kind text", for reading a layout at a glance. */
function line(row: SplitRow): string {
  const pad = "  ".repeat(row.depth);
  if (row.kind === "fold") return `${pad}fold ${row.count}: ${row.names}`;
  const side = (cell: CompareCell | null) =>
    cell ? `${cell.label ?? "$"} ${cell.text}` : "·";
  return `${pad}${row.kind} ${side(row.left)} | ${side(row.right)}`;
}

const all = (layout: CompareLayout) =>
  layout.splitRows(0, layout.counts().split);

function changedRow(layout: CompareLayout) {
  const row = all(layout).find((r) => r.kind === "changed");
  if (row?.kind !== "changed") throw new Error("no changed row");
  return row;
}

describe("CompareLayout split rows", () => {
  it("reads the example with Only changes on, folds where the members are", () => {
    expect(all(example()).map(line)).toEqual([
      'nested $ {7} "id": 48213… | $ {7} "id": 48213…',
      "  fold 1: id",
      '  changed "status" "paid" | "status" "refunded"',
      '  nested "customer" {3} "name": "Ada Lovelace"… | "customer" {2} "name": "Ada Lovelace"…',
      "    fold 1: name",
      '    changed "email" "ada@example.com" | "email" "ada@lovelace.dev"',
      '    removed "tier" null | ·',
      '  nested "items" [3] | "items" [4]',
      '    nested 0 {3} "sku": "KB-104"… | 0 {3} "sku": "KB-104"…',
      "      fold 1: sku",
      '      changed "price" 79.0 | "price" 79',
      "      fold 1: qty",
      "    fold 2: [1], [2]",
      '    added · | 3 {3} "sku": "GC-010"…',
      "  fold 3: payload, token, total",
    ]);
    const changes = all(example()).flatMap((row) =>
      "change" in row ? [row.change] : [],
    );
    expect(changes).toEqual([0, 1, 2, 3, 4]);
  });

  it("opens a fold in place with stable ids, and closes it again", () => {
    const layout = example();
    const fold = layout.splitRows(14, 1)[0]!;
    const { row, split } = layout.setFold(fold.id, true);
    expect(row).toBe(14);
    expect(split).toBe(18);
    expect(layout.splitRows(15, 3).map((r) => [r.kind, r.id])).toEqual([
      ["same", `${fold.id}:0`],
      ["same", `${fold.id}:1`],
      ["same", `${fold.id}:2`],
    ]);
    expect(layout.splitRows(15, 1)[0]).toMatchObject({
      left: { label: '"payload"', text: '"x"' },
    });
    expect(layout.setFold(fold.id, false).split).toBe(15);
    expect(all(layout).map(line)).toEqual(all(example()).map(line));
  });

  it("closes a container and reopens it to locate a change inside", () => {
    const layout = example();
    const customer = layout.splitRows(3, 1)[0]!;
    expect(layout.setFold(customer.id, false).split).toBe(12);
    expect(layout.splitRows(4, 1)[0]?.kind).toBe("nested");
    expect(layout.locate(2, "split").row).toBe(6);
    expect(layout.counts().split).toBe(15);
  });

  it("shows every member without fold rows when Only changes is off", () => {
    const layout = example();
    const status = layout.splitRows(2, 1)[0]!;
    const { split, row } = layout.setOnlyChanges(false, status.id);
    expect(split).toBe(18);
    expect(row).toBe(2);
    const rows = all(layout);
    expect(rows.some((r) => r.kind === "fold")).toBe(false);
    expect(rows[1]).toMatchObject({ kind: "same", left: { label: '"id"' } });
    expect(rows.filter((r) => r.kind === "same")).toHaveLength(9);
    // A member of a run is found again as the run's header once folded.
    const payload = rows[15]!;
    expect(layout.setOnlyChanges(true, payload.id).row).toBe(14);
  });

  it("locates every change at its row in both layouts", () => {
    const layout = example();
    const split = all(layout);
    const unified = layout.unifiedRows(0, layout.counts().unified);
    for (let change = 0; change < 5; change += 1) {
      const at = split.findIndex((r) => "change" in r && r.change === change);
      expect(layout.locate(change, "split").row).toBe(at);
      expect(layout.locate(change, "unified").row).toBe(
        unified.findIndex((r) => r.kind === "path" && r.change === change),
      );
    }
  });

  it("steps to the nearest change from rows that are not changes", () => {
    const layout = example();
    expect(layout.step("split", 1, 1)).toBe(0);
    expect(layout.step("split", 1, -1)).toBeNull();
    expect(layout.step("split", 7, 1)).toBe(3);
    expect(layout.step("split", 7, -1)).toBe(2);
    expect(layout.step("split", 14, 1)).toBeNull();
    expect(layout.step("split", 14, -1)).toBe(4);
    expect(layout.step("split", 2, 1)).toBe(1);
    expect(layout.step("unified", 4, 1)).toBe(2);
    expect(layout.step("unified", 0, -1)).toBeNull();
  });

  it("reads a member deep in a million-element run by arithmetic", () => {
    const left = Array.from({ length: 1_000_000 }, (_, i) => i);
    const right = [...left, -1];
    const layout = new CompareLayout(compareJson(left, right));
    layout.setOnlyChanges(false, null);
    expect(layout.counts().split).toBe(1_000_002);
    const rows = layout.splitRows(999_990, 20);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({
      kind: "same",
      left: { label: "999989", text: "999989" },
    });
    expect(rows.at(-1)).toMatchObject({
      kind: "added",
      right: { label: "1000000" },
    });
  });

  it("is one changed row for a changed root", () => {
    const layout = new CompareLayout(compareJson(1, [1]));
    expect(all(layout).map(line)).toEqual(["changed $ 1 | $ [1]"]);
    expect(layout.detail(0).note).toBe("type");
  });
});

describe("CompareLayout unified rows and details", () => {
  it("lists each change as a path and its values", () => {
    const layout = example();
    const rows = layout.unifiedRows(0, layout.counts().unified);
    const text = (row: UnifiedRow) =>
      row.kind === "path"
        ? `${row.path} ${row.of}`
        : `${row.kind === "left" ? "−" : "+"} ${row.text}${row.last ? " ." : ""}`;
    expect(rows.map(text)).toEqual([
      "$.status changed",
      '− "paid"',
      '+ "refunded" .',
      "$.customer.email changed",
      '− "ada@example.com"',
      '+ "ada@lovelace.dev" .',
      "$.customer.tier removed",
      "− null .",
      "$.items[0].price changed",
      "− 79.0",
      "+ 79 .",
      "$.items[3] added",
      '+ {"sku":"GC-010","price":25,"qty":1} .',
    ]);
  });

  it("describes a change with both paths, values and a note", () => {
    const layout = example();
    expect(layout.detail(3)).toEqual({
      change: 3,
      kind: "changed",
      leftPath: "$.items[0].price",
      rightPath: "$.items[0].price",
      left: { text: "79.0", cut: false },
      right: { text: "79", cut: false },
      leftType: "number",
      rightType: "number",
      note: "number-text",
    });
    expect(layout.detail(4)).toMatchObject({
      leftPath: null,
      rightPath: "$.items[3]",
      left: null,
      right: { text: '{\n  "sku": "GC-010",\n  "price": 25,\n  "qty": 1\n}' },
    });
    const shifted = new CompareLayout(
      compareJson(
        parseJsonValue('[{"a":1,"b":1,"c":1}]'),
        parseJsonValue('[0,{"a":1,"b":1,"c":2}]'),
      ),
    );
    expect(shifted.detail(1)).toMatchObject({
      leftPath: "$[0].c",
      rightPath: "$[1].c",
    });
    const long = new CompareLayout(compareJson("a", "b".repeat(20_000)));
    expect(long.detail(0).right?.cut).toBe(true);
  });

  it("notes different text only for the same number", () => {
    const layout = new CompareLayout(
      compareJson(
        parseJsonValue(
          '{"a":12345678901234567890,"b":1e400,"c":0.1000000000000000001,"d":79.0,"e":1.5e2,"f":-0}',
        ),
        parseJsonValue(
          '{"a":12345678901234567891,"b":2e400,"c":0.1000000000000000002,"d":79,"e":150,"f":0}',
        ),
      ),
    );
    const notes = [0, 1, 2, 3, 4, 5].map((k) => layout.detail(k).note);
    expect(notes).toEqual([
      undefined,
      undefined,
      undefined,
      "number-text",
      "number-text",
      "number-text",
    ]);
  });

  it("shows two long strings from just before their first difference", () => {
    for (const n of [5_000, 9_000]) {
      const layout = new CompareLayout(
        compareJson(
          parseJsonValue(`{"a":"${"x".repeat(n)}1"}`),
          parseJsonValue(`{"a":"${"x".repeat(n)}2"}`),
        ),
      );
      const row = changedRow(layout);
      expect(row.left!.text).not.toBe(row.right!.text);
      expect(row.left!.text).toMatch(/^"…x+1"$/);
      const lines = layout.unifiedRows(0, layout.counts().unified);
      expect(lines.map((r) => (r.kind === "path" ? r.path : r.text))).toEqual([
        "$.a",
        expect.stringMatching(/^"…x+1"$/),
        expect.stringMatching(/^"…x+2"$/),
      ]);
      const detail = layout.detail(0);
      expect(detail.left!.text).toMatch(/^"…x+1"$/);
      expect(detail.right!.text).toMatch(/^"…x+2"$/);
    }
    // A short shared start is shown as it is.
    const short = new CompareLayout(compareJson({ a: "ab" }, { a: "ac" }));
    expect(changedRow(short).left!.text).toBe('"ab"');
  });
});
