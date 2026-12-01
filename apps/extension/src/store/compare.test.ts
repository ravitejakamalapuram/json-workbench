import { describe, expect, it, vi } from "vitest";
import { createCompareHandlers } from "../features/compare/compare-ops";
import { LEFT, RIGHT } from "../features/compare/fixtures";
import { MiB } from "../platform/types";
import { fakeWorker } from "../testing/fake-worker";
import { createTestStore, openText } from "../testing/render";

const spawned: ReturnType<typeof createCompareHandlers>[] = [];
const workers: Worker[] = [];
vi.mock("./compare-spawn", () => ({
  spawnCompareSession: () => {
    const handlers = createCompareHandlers();
    const run = handlers.run;
    spawned.push(handlers);
    const worker = fakeWorker({ ...handlers, run: vi.fn(run) });
    workers.push(worker);
    return worker;
  },
}));

async function ready() {
  const store = createTestStore();
  const left = await openText(store, LEFT, { name: "orders.json" });
  store
    .getState()
    .setCompareSide("left", { kind: "doc", docId: left.id, pointer: "" });
  store.getState().setCompareSide("right", { kind: "text", text: RIGHT });
  return { store, left };
}

describe("compare slice", () => {
  it("compares a document with pasted text and keeps the session", async () => {
    const { store } = await ready();
    await store.getState().runCompare();
    const status = store.getState().compareStatus;
    expect(status.kind).toBe("done");
    if (status.kind !== "done") return;
    expect(status.summary).toEqual({ changed: 3, added: 1, removed: 1 });
    expect(await status.session.rows("split", 0, 1)).toHaveLength(1);
    expect(JSON.parse(await store.getState().comparePatch())).toHaveLength(5);
  });

  it("refuses two sides above the memory limit before starting a worker", async () => {
    const { store } = await ready();
    const before = workers.length;
    store.getState().setCompareSide("right", {
      kind: "text",
      text: "x".repeat(33 * MiB),
    });
    store.getState().setMaterializeLimitMb(32);
    await store.getState().runCompare();
    expect(store.getState().compareStatus).toMatchObject({
      kind: "error",
      tooLarge: true,
    });
    expect(workers.length).toBe(before);
  });

  /** The session of a done status; fails the test when the run did not finish. */
  function sessionOf(store: Awaited<ReturnType<typeof ready>>["store"]) {
    const status = store.getState().compareStatus;
    expect(status.kind).toBe("done");
    if (status.kind !== "done") throw new Error("not done");
    return status.session;
  }
  const ended = (session: ReturnType<typeof sessionOf>) =>
    expect(session.rows("split", 0, 1)).rejects.toThrow();

  it("ends the session on a new run, on Edit inputs and when a compared document closes", async () => {
    const { store, left } = await ready();
    await store.getState().runCompare();
    const first = sessionOf(store);
    await store.getState().runCompare();
    await ended(first);
    const second = sessionOf(store);
    store.getState().resetCompare();
    expect(store.getState().compareStatus.kind).toBe("idle");
    await ended(second);
    await store.getState().runCompare();
    const third = sessionOf(store);
    store.getState().closeDocument(left.id);
    expect(store.getState().compareStatus.kind).toBe("idle");
    await ended(third);
  });

  it("ends a run in flight when a compared document closes", async () => {
    const { store, left } = await ready();
    const running = store.getState().runCompare();
    expect(store.getState().compareStatus.kind).toBe("running");
    store.getState().closeDocument(left.id);
    await running;
    expect(store.getState().compareStatus.kind).toBe("idle");
  });

  it("ends the session when local data is cleared", async () => {
    const { store } = await ready();
    await store.getState().runCompare();
    const session = sessionOf(store);
    await store.getState().clearLocalData();
    expect(store.getState().compareStatus.kind).toBe("idle");
    await ended(session);
  });

  it("cancels a run in flight back to the inputs", async () => {
    const { store } = await ready();
    const running = store.getState().runCompare();
    expect(store.getState().compareStatus.kind).toBe("running");
    store.getState().cancelCompare();
    await running;
    expect(store.getState().compareStatus.kind).toBe("idle");
  });

  it("ends a run in flight when a side changes, so its result never shows", async () => {
    const { store } = await ready();
    const running = store.getState().runCompare();
    expect(store.getState().compareStatus.kind).toBe("running");
    store.getState().setCompareSide("right", { kind: "text", text: '{"v":2}' });
    await running;
    expect(store.getState().compareStatus.kind).toBe("idle");
    expect(store.getState().compareRight).toEqual({
      kind: "text",
      text: '{"v":2}',
    });
  });

  it("refuses calls on an ended session without starting another worker", async () => {
    const { store } = await ready();
    await store.getState().runCompare();
    const session = sessionOf(store);
    store.getState().resetCompare();
    const before = workers.length;
    await ended(session);
    await expect(session.patch()).rejects.toThrow();
    expect(workers.length).toBe(before);
  });

  it("swaps and compares again after a result", async () => {
    const { store } = await ready();
    await store.getState().runCompare();
    store.getState().swapCompareSides();
    await vi.waitFor(() => {
      const status = store.getState().compareStatus;
      expect(status.kind === "done" && status.summary).toEqual({
        changed: 3,
        added: 1,
        removed: 1,
      });
    });
    const status = store.getState().compareStatus;
    if (status.kind !== "done") return;
    const [first] = await status.session.rows("unified", 0, 1);
    expect(first).toMatchObject({ path: "$.status" });
    expect(store.getState().compareLeft.kind).toBe("text");
    const rows = await status.session.rows("unified", 0, 13);
    expect(
      rows.find((row) => row.kind === "path" && row.of === "added"),
    ).toMatchObject({
      path: "$.customer.tier",
    });
  });
});
