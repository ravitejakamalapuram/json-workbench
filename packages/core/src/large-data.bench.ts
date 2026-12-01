import { bench, describe } from "vitest";
import { compareJson } from "./compare";
import { parseJsonLines } from "./input";

declare const process: { env: Record<string, string | undefined> };

async function* chunks(
  records: number,
  line: string,
  chunkSize = 64 * 1024,
): AsyncGenerator<string> {
  const recordsPerChunk = Math.max(1, Math.floor(chunkSize / line.length));
  for (let offset = 0; offset < records; offset += recordsPerChunk)
    yield line.repeat(Math.min(recordsPerChunk, records - offset));
}

const targetMegabytes = Number(process.env.JSON_WORKBENCH_BENCH_MB ?? 10);
const line = '{"id":900719925474099312345,"active":true,"name":"sample"}\n';
const records = Math.ceil((targetMegabytes * 1024 * 1024) / line.length);
const totalBytes = records * line.length;

describe(`large JSONL parser (${targetMegabytes} MB target)`, () => {
  bench(
    "parse chunked JSONL without materializing records",
    async () => {
      let count = 0;
      for await (const record of parseJsonLines(
        chunks(records, line),
        totalBytes,
      )) {
        if (record.index < 0)
          throw new Error("Parser emitted a negative index");
        count++;
      }
      if (count !== records)
        throw new Error(`Expected ${records} records, got ${count}`);
    },
    { iterations: 1, warmupIterations: 0 },
  );
});

// Compare's worst measured shape: wide records, most edited, a few unchanged
// ones as anchors, so the array splits into many small regions.
describe("compareJson on 50,000 wide records", () => {
  const wide = (i: number, v: string) =>
    Object.fromEntries([
      ["id", i],
      ["v", v],
      ...Array.from({ length: 60 }, (_, k) => [`f${k}`, `s${k}`]),
    ]);
  const left = Array.from({ length: 50_000 }, (_, i) => wide(i, "a"));
  const right = left.map((record, i) => (i % 250 ? wide(i, "b") : record));
  bench(
    "every record edited but every 250th",
    () => {
      const result = compareJson(left, right);
      if (result.summary.changed !== 49_800)
        throw new Error(
          `Expected 49,800 changes, got ${result.summary.changed}`,
        );
    },
    { iterations: 1, warmupIterations: 0 },
  );
});
