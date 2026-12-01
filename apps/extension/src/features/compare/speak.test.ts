import { describe, expect, it } from "vitest";
import { rowLabel } from "./speak";
import type { CompareCell } from "./rows";

const cell = (text: string, type: CompareCell["type"]): CompareCell => ({
  label: '"k1000"',
  text,
  type,
});
const changed = (left: CompareCell, right: CompareCell) =>
  rowLabel({ kind: "changed", id: "1", depth: 0, change: 0, left, right });

describe("rowLabel", () => {
  it("speaks both values of a type change, then the types", () => {
    expect(changed(cell("1000", "number"), cell('"x"', "string"))).toBe(
      "changed, k1000, 1000 to x, number to string",
    );
    expect(changed(cell('"79"', "string"), cell("79", "number"))).toBe(
      "changed, k1000, 79 to 79, string to number",
    );
    expect(changed(cell("null", "null"), cell("[2]", "array"))).toBe(
      "changed, k1000, null to array with 2 items",
    );
    expect(
      changed(cell('"paid"', "string"), cell('"refunded"', "string")),
    ).toBe("changed, k1000, paid to refunded");
  });
});
