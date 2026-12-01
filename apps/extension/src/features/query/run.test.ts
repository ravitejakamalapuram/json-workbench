// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooLargeError, type DocumentIndex } from "../../platform/types";
import type { Handlers } from "../../platform/workers/protocol";
import { fakeWorker } from "../../testing/fake-worker";
import { createTestStore, openText } from "../../testing/render";
import { queryHandlers, type QueryArgs, type QueryOps } from "./query-ops";
import { queryValues, runJsonPath } from "./run";
import { spawnQueryWorker } from "./spawn";

// No global Worker in tests: the runner's worker runs the real handlers in-process.
vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

let workers: Worker[] = [];
function useHandlers(handlers: Handlers<QueryOps>) {
  vi.mocked(spawnQueryWorker).mockImplementation(() => {
    const worker = fakeWorker(handlers);
    vi.spyOn(worker, "terminate");
    workers.push(worker);
    return worker;
  });
}

beforeEach(() => {
  workers = [];
  vi.mocked(spawnQueryWorker).mockClear();
  useHandlers(queryHandlers);
});

const ORDER = '{"items":[{"price":79.0},{"price":9.5}]}';

async function indexOf(text: string): Promise<DocumentIndex> {
  const doc = await openText(createTestStore(), text);
  if (doc.status.kind !== "ready") throw new Error("Not ready.");
  return doc.status.index;
}

const args = (query: string, extra: Partial<QueryArgs> = {}): QueryArgs => ({
  source: new Blob([ORDER]),
  format: "json",
  query,
  maxBytes: 64 * 1024 * 1024,
  ...extra,
});

describe("runJsonPath", () => {
  it("turns each match into the byte range of its value, as a search hit", async () => {
    const index = await indexOf(ORDER);
    const run = await runJsonPath(
      index,
      args("$..price"),
      new AbortController().signal,
    );
    expect(run.hits).toEqual([
      { byteStart: 19, byteEnd: 23, field: "value" },
      { byteStart: 34, byteEnd: 37, field: "value" },
    ]);
    expect(run.matches.map((match) => match.path)).toEqual([
      "$.items[0].price",
      "$.items[1].price",
    ]);
    expect(await index.pointerAt(run.hits[0]!.byteStart)).toBe(
      "/items/0/price",
    );
    // One worker per query, ended when it answers.
    expect(workers[0]?.terminate).toHaveBeenCalled();
  });

  it("refuses a document above the memory limit without starting a worker", async () => {
    const index = await indexOf(ORDER);
    await expect(
      runJsonPath(
        index,
        args("$", { maxBytes: 8 }),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(TooLargeError);
    expect(spawnQueryWorker).not.toHaveBeenCalled();
  });

  it("ends the worker when the query is cancelled", async () => {
    const index = await indexOf(ORDER);
    // A query that never answers, as a slow one on a large file would.
    useHandlers({ ...queryHandlers, query: () => new Promise(() => {}) });
    const controller = new AbortController();
    const running = runJsonPath(index, args("$..price"), controller.signal);
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]?.terminate).toHaveBeenCalled();
  });
});

describe("queryValues", () => {
  it("writes the matched values losslessly", async () => {
    expect(await queryValues(args("$..price"))).toBe("[\n  79.0,\n  9.5\n]");
  });
});
