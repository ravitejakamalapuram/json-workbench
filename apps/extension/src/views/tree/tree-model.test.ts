import { describe, expect, it } from "vitest";
import { buildMemoryIndex } from "../../platform/doc/memory-index";
import { onlyRows } from "./rows";
import { createTreeModel } from "./tree-model";

async function filteredModel() {
  const built = await buildMemoryIndex(
    new TextEncoder().encode('{"a":1,"b":2,"c":3}'),
    "json",
  );
  if (built.kind !== "ready") throw new Error("not indexed");
  const model = createTreeModel(built.index, {
    beforeDispose: () => undefined,
  });
  await model.load();
  const filtered = onlyRows(built.index, [
    [{ pointer: "", total: 3, final: true, position: 2 }],
  ]);
  model.setOnly(filtered);
  return model;
}

describe("tree model under Only matches", () => {
  it("gives no row index to a row the filter hid", async () => {
    const model = await filteredModel();
    expect(model.indexOf([0])).toBeNull();
    expect(model.indexOf([2])).toBe(1);
  });

  it("drops the filter when disposed, so a reload shows every row", async () => {
    const model = await filteredModel();
    model.dispose();
    await model.load();
    expect(model.indexOf([2])).toBe(3);
  });
});
