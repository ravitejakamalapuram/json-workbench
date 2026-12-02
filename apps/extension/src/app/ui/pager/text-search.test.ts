import { describe, expect, it } from "vitest";
import {
  charIndexOf,
  MAX_MATCHES,
  NOT_UTF8,
  OVERLAP,
  searchChunks,
  utf8Length,
  type TextQuery,
} from "./text-search";

const encoder = new TextEncoder();
const plain = (text: string): TextQuery => ({
  text,
  caseSensitive: false,
  regex: false,
});

/** The text's bytes in chunks of `size`, cut anywhere, also inside a character. */
async function* chunked(text: string, size: number) {
  const bytes = encoder.encode(text);
  for (let at = 0; at < bytes.length; at += size)
    yield bytes.subarray(at, at + size);
}

/** What each match covers, read back from the bytes. */
async function found(text: string, query: TextQuery, size = 7) {
  const bytes = encoder.encode(text);
  const { matches, total } = await searchChunks(chunked(text, size), query);
  const decoder = new TextDecoder();
  return {
    total,
    texts: matches.map((m) =>
      decoder.decode(bytes.subarray(m.byteStart, m.byteEnd)),
    ),
    starts: matches.map((m) => m.byteStart),
  };
}

describe("searchChunks", () => {
  it("finds every match as byte ranges, ignoring case by default", async () => {
    const result = await found('{"Name":"ann","name":"NAME"}', plain("name"));
    expect(result.texts).toEqual(["Name", "name", "NAME"]);
    expect(result.starts).toEqual([2, 15, 22]);
  });

  it("matches case when asked", async () => {
    const result = await found("Name name NAME", {
      ...plain("name"),
      caseSensitive: true,
    });
    expect(result.texts).toEqual(["name"]);
  });

  it("treats the text as literal unless it is a regular expression", async () => {
    expect((await found("a.b axb", plain("a.b"))).texts).toEqual(["a.b"]);
    expect(
      (await found('"id": 12, "id": 345', { ...plain("\\d+"), regex: true }))
        .texts,
    ).toEqual(["12", "345"]);
  });

  it("gives byte offsets past multi-byte characters, whatever the chunk size", async () => {
    const text = 'ünïcødé 😀 "key": "日本語" key';
    for (const size of [1, 2, 3, 5, 64]) {
      const result = await found(text, plain("key"), size);
      expect(result.texts).toEqual(["key", "key"]);
    }
    expect((await found(text, plain("日本"), 4)).texts).toEqual(["日本"]);
    expect((await found(text, plain("😀"), 3)).texts).toEqual(["😀"]);
  });

  it("finds a match that spans a chunk boundary, and none twice", async () => {
    const text = "x".repeat(OVERLAP + 10) + "needle" + "y".repeat(OVERLAP);
    const result = await found(text, plain("needle"), OVERLAP + 13);
    expect(result).toMatchObject({ total: 1, texts: ["needle"] });
    expect(result.starts).toEqual([OVERLAP + 10]);
  });

  it("matches across lines", async () => {
    const result = await found('{\n  "a": 1\n}', {
      ...plain('\\{\\s+"a"'),
      regex: true,
    });
    expect(result.texts).toEqual(['{\n  "a"']);
  });

  it("skips empty matches instead of looping", async () => {
    const result = await found("abc", { ...plain("x*"), regex: true });
    expect(result.total).toBe(0);
  });

  it("matches whole characters, so offsets stay on character boundaries", async () => {
    const result = await found("😀a😀", { ...plain("."), regex: true }, 3);
    expect(result.texts).toEqual(["😀", "a", "😀"]);
    expect(result.starts).toEqual([0, 4, 5]);
    expect((await found("😀😀", { ...plain("x*"), regex: true })).total).toBe(
      0,
    );
  });

  it("keeps the first MAX_MATCHES and counts the rest", async () => {
    const text = "a,".repeat(MAX_MATCHES + 5);
    const { matches, total } = await searchChunks(
      chunked(text, 4096),
      plain("a"),
    );
    expect(total).toBe(MAX_MATCHES + 5);
    expect(matches).toHaveLength(MAX_MATCHES);
  });

  it("throws SyntaxError for an invalid regular expression", async () => {
    await expect(
      searchChunks(chunked("abc", 2), { ...plain("("), regex: true }),
    ).rejects.toThrow(SyntaxError);
  });

  it("reports the count after each chunk", async () => {
    const counts: number[] = [];
    await searchChunks(chunked("a".repeat(10), 3), plain("a"), (n) =>
      counts.push(n),
    );
    expect(counts.at(-1)).toBeLessThanOrEqual(10);
    expect(counts.length).toBeGreaterThan(1);
  });
});

describe("searchChunks at chunk cuts", () => {
  it("keeps ^, \\b and lookbehind true to the text before a cut", async () => {
    const text = "x".repeat(300_000);
    for (const source of ["^x", "\\bx", "(?<!x)x"])
      for (const size of [300_000, 100_000, 7_919]) {
        const { total } = await searchChunks(chunked(text, size), {
          ...plain(source),
          regex: true,
        });
        expect([source, size, total]).toEqual([source, size, 1]);
      }
  });

  it("gives a lookbehind more than a few hundred characters before a cut", async () => {
    const size = 4 * 1024 * 1024;
    const text = "a".repeat(size - OVERLAP) + "b" + "c".repeat(OVERLAP - 1);
    const { total } = await searchChunks(chunked(text, size), {
      ...plain("b(?<=a{1000}b)"),
      regex: true,
    });
    expect(total).toBe(1);
  });

  it("reads ^ and $ as line ends, as the editor's search does", async () => {
    const result = await found("a\nab\nb", { ...plain("^a"), regex: true });
    expect(result.starts).toEqual([0, 2]);
  });

  it("refuses bytes that are not UTF-8 instead of giving shifted offsets", async () => {
    async function* latin1() {
      yield new Uint8Array([0x22, 0xe9, 0x22, 0x20, 0x61]);
    }
    await expect(searchChunks(latin1(), plain("a"))).rejects.toThrow(NOT_UTF8);
  });
});

describe("utf8Length and charIndexOf", () => {
  it("agree with TextEncoder", () => {
    for (const text of ["abc", "é", "日本", "😀x", "a😀é日"])
      expect(utf8Length(text)).toBe(encoder.encode(text).length);
  });

  it("turn a byte offset into a character index", () => {
    expect(charIndexOf("a😀b", 1)).toBe(1);
    expect(charIndexOf("a😀b", 5)).toBe(3);
    expect(charIndexOf("é日x", 5)).toBe(2);
    expect(charIndexOf("ab", 99)).toBe(2);
  });
});
