import { describe, expect, it } from "vitest";
import { TooLargeError } from "../../platform/types";
import { queryHandlers, type QueryArgs } from "./query-ops";

const ctx = () => ({
  signal: new AbortController().signal,
  progress: () => undefined,
  partial: () => undefined,
});

const MB = 1024 * 1024;
const ORDER =
  '{"id":1,"items":[{"sku":"KB-104","price":79.0},{"sku":"MS-2","price":9.5},{"sku":"HD-900","price":41.4}]}';

const args = (query: string, extra: Partial<QueryArgs> = {}): QueryArgs => ({
  source: new Blob([ORDER]),
  format: "json",
  query,
  maxBytes: 64 * MB,
  ...extra,
});

/** Copy and Open read the listed results by pointer, with no query. */
const withoutQuery = ({ source, format, maxBytes }: QueryArgs) => ({
  source,
  format,
  maxBytes,
});

describe("query worker handlers", () => {
  it("returns each match as a JSON Pointer, a JSONPath and a short summary", async () => {
    expect(
      await queryHandlers.query(args("$.items[?@.price > 10]"), ctx()),
    ).toEqual({
      matches: [
        { pointer: "/items/0", path: "$.items[0]", summary: "{2}" },
        { pointer: "/items/2", path: "$.items[2]", summary: "{2}" },
      ],
      capped: false,
    });
  });

  it("summarizes numbers by their source digits and cuts long strings", async () => {
    const { matches } = await queryHandlers.query(
      args("$..price", {
        source: new Blob([`{"price":79.0,"name":"${"x".repeat(100)}"}`]),
      }),
      ctx(),
    );
    expect(matches[0]?.summary).toBe("79.0");
    const { matches: names } = await queryHandlers.query(
      args("$.name", {
        source: new Blob([`{"name":"${"x".repeat(100)}"}`]),
      }),
      ctx(),
    );
    expect(names[0]?.summary).toBe(`"${"x".repeat(40)}…"`);
  });

  it("treats a JSONL document as the array of its records", async () => {
    const { matches } = await queryHandlers.query(
      args("$[*].a", {
        source: new Blob(['{"a":1}\n{"a":2}\n']),
        format: "jsonl",
      }),
      ctx(),
    );
    expect(matches.map((match) => match.pointer)).toEqual(["/0/a", "/1/a"]);
  });

  it("stops at 1,000 matches and says there were more", async () => {
    const many = `[${Array.from({ length: 1_005 }, (_, n) => n).join(",")}]`;
    const result = await queryHandlers.query(
      args("$[*]", { source: new Blob([many]) }),
      ctx(),
    );
    expect(result.matches).toHaveLength(1_000);
    expect(result.capped).toBe(true);
  });

  it("writes the values at the given pointers as a JSON array that keeps numbers digit for digit", async () => {
    const rest = withoutQuery(args(""));
    expect(
      await queryHandlers.values(
        { ...rest, pointers: ["/items/0/price", "/items/2"] },
        ctx(),
      ),
    ).toBe('[\n  79.0,\n  {\n    "sku": "HD-900",\n    "price": 41.4\n  }\n]');
    expect(await queryHandlers.values({ ...rest, pointers: [] }, ctx())).toBe(
      "[]",
    );
  });

  it("writes an object with an isLosslessNumber member as JSON", async () => {
    const rest = withoutQuery(
      args("", {
        source: new Blob(['{"item":{"isLosslessNumber":true,"n":7},"p":79.0}']),
      }),
    );
    const text = await queryHandlers.values(
      { ...rest, pointers: ["/item", "/p"] },
      ctx(),
    );
    expect(text).toBe(
      '[\n  {\n    "isLosslessNumber": true,\n    "n": 7\n  },\n  79.0\n]',
    );
  });

  it("counts the limit in UTF-8 bytes of the whole text", async () => {
    const source = new Blob([`["${"é".repeat(40)}"]`]); // 84 bytes
    const rest = withoutQuery(args("", { source, maxBytes: 100 }));
    await expect(
      queryHandlers.values({ ...rest, pointers: ["/0", "/0"] }, ctx()),
    ).rejects.toThrow(/results come to more than/);
    const one = await queryHandlers.values(
      { ...rest, pointers: ["/0"] },
      ctx(),
    );
    const exact = withoutQuery(
      args("", { source, maxBytes: new TextEncoder().encode(one).length }),
    );
    expect(
      await queryHandlers.values({ ...exact, pointers: ["/0"] }, ctx()),
    ).toBe(one);
  });

  it("refuses results that come to more than the memory limit", async () => {
    const rest = withoutQuery(args("", { maxBytes: 300 }));
    await expect(
      queryHandlers.values({ ...rest, pointers: ["", "", "", ""] }, ctx()),
    ).rejects.toThrow(/results come to more than/);
  });

  it("refuses a document above the memory limit before evaluating", async () => {
    await expect(
      queryHandlers.query(args("$", { maxBytes: 4 }), ctx()),
    ).rejects.toBeInstanceOf(TooLargeError);
  });

  it("says where a query that does not parse goes wrong", async () => {
    await expect(
      queryHandlers.query(args("$.items[?@.price >]"), ctx()),
    ).rejects.toThrow("Expected a value after '>' at column 19.");
  });
});
