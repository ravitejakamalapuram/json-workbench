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

/** Copy and Open read the listed results by pointer, with no query. */
const withoutQuery = ({ source, format, maxBytes }: QueryArgs) => ({
  source,
  format,
  maxBytes,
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
      { byteStart: 19, byteEnd: 23, field: "value", pointer: "/items/0/price" },
      { byteStart: 34, byteEnd: 37, field: "value", pointer: "/items/1/price" },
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

  it("passes on the worker's refusal of a document above the memory limit", async () => {
    const index = await indexOf(ORDER);
    await expect(
      runJsonPath(
        index,
        args("$", { maxBytes: 8 }),
        new AbortController().signal,
      ),
    ).rejects.toBeInstanceOf(TooLargeError);
  });

  it("keeps the pointer of each match, so a JSONL document's own root is not its first record", async () => {
    const text = '{"a":1}\n{"a":2}\n';
    const doc = await openText(createTestStore(), text, {
      name: "x.jsonl",
      format: "jsonl",
    });
    if (doc.status.kind !== "ready") throw new Error("Not ready.");
    const run = await runJsonPath(
      doc.status.index,
      args("$", { source: new Blob([text]), format: "jsonl" }),
      new AbortController().signal,
    );
    expect(run.hits.map((hit) => hit.pointer)).toEqual([""]);
  });

  it("orders hits as the text does, though objects list integer-like keys first", async () => {
    const text = '{"10":1,"2":2,"a":3}';
    const index = await indexOf(text);
    const run = await runJsonPath(
      index,
      args("$.*", { source: new Blob([text]) }),
      new AbortController().signal,
    );
    expect(run.hits.map((hit) => hit.pointer)).toEqual(["/10", "/2", "/a"]);
    expect(run.matches.map((match) => match.path)).toEqual([
      '$["10"]',
      '$["2"]',
      "$.a",
    ]);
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
  it("writes the listed results' values losslessly, in the listed order", async () => {
    const rest = withoutQuery(args(""));
    expect(
      await queryValues({
        ...rest,
        pointers: ["/items/1/price", "/items/0/price"],
      }),
    ).toBe("[\n  9.5,\n  79.0\n]");
  });

  it("can be cancelled, which ends its worker", async () => {
    useHandlers({ ...queryHandlers, values: () => new Promise(() => {}) });
    const controller = new AbortController();
    const rest = withoutQuery(args(""));
    const running = queryValues({ ...rest, pointers: [""] }, controller.signal);
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]?.terminate).toHaveBeenCalled();
  });
});
