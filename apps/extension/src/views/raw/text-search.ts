// Find in the Raw pager: every match of a query in a document's bytes, read in
// chunks off the main thread, as byte ranges the pager turns into rows. The
// text is searched as one string, so a match may span lines; a match is cut
// short only when it is longer than OVERLAP and crosses a chunk boundary, and a
// lookbehind sees at most OVERLAP characters back there.

export type TextQuery = {
  readonly text: string;
  readonly caseSensitive: boolean;
  readonly regex: boolean;
};

export type TextMatch = {
  readonly byteStart: number;
  readonly byteEnd: number;
};

export type TextSearchResult = {
  /** The first MAX_MATCHES matches, in document order. */
  readonly matches: readonly TextMatch[];
  /** Every match, also those past MAX_MATCHES. */
  readonly total: number;
};

/** Matches kept for stepping through; the count goes on past them. */
export const MAX_MATCHES = 10_000;
/** Characters of a chunk's end searched again with the next one, so a match across the boundary is found whole. */
export const OVERLAP = 64 * 1024;
/**
 * Characters kept before the next match's start, so ^, \b and lookbehind see
 * real text there: a lookbehind reaches back as far as a match reaches forward.
 */
const CONTEXT = OVERLAP;
export const NOT_UTF8 =
  "The file is not valid UTF-8, so it cannot be searched.";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The query as a global pattern; throws SyntaxError for an invalid regular expression. */
export function patternOf(query: TextQuery): RegExp {
  const source = query.regex ? query.text : escape(query.text);
  // "m", as CodeMirror searches below the pager's limit: ^ and $ are line ends.
  // "u": `.` takes a whole emoji, so no match ends inside one and the byte
  // offsets stay on character boundaries.
  return new RegExp(source, query.caseSensitive ? "gmu" : "gimu");
}

/** UTF-8 bytes of text[from, to). A lone surrogate is 3 bytes, as TextEncoder writes U+FFFD. */
export function utf8Length(text: string, from = 0, to = text.length): number {
  let bytes = 0;
  for (let at = from; at < to; at += 1) {
    const code = text.charCodeAt(at);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      at + 1 < to &&
      (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00
    ) {
      bytes += 4;
      at += 1;
    } else bytes += 3;
  }
  return bytes;
}

/** The character index in `text` that starts `bytes` UTF-8 bytes in (clamped to the text). */
export function charIndexOf(text: string, bytes: number): number {
  let seen = 0;
  let at = 0;
  while (at < text.length && seen < bytes) {
    const pair =
      (text.charCodeAt(at) & 0xfc00) === 0xd800 &&
      (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00;
    const width = pair ? 2 : 1;
    seen += utf8Length(text, at, at + width);
    at += width;
  }
  return at;
}

/**
 * Searches the chunks in order; `chunks` yields the document's bytes from
 * offset 0. Empty matches are skipped. `onChunk` reports the count so far and
 * may throw to stop the search.
 */
export async function searchChunks(
  chunks: AsyncIterable<Uint8Array>,
  query: TextQuery,
  onChunk: (total: number) => void = () => undefined,
): Promise<TextSearchResult> {
  const pattern = patternOf(query);
  // Fatal: a replaced byte would decode to 3 bytes of U+FFFD and shift every later offset.
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
  const decode = (chunk?: Uint8Array) => {
    try {
      return chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode();
    } catch {
      throw new Error(NOT_UTF8);
    }
  };
  const matches: TextMatch[] = [];
  let total = 0;
  /** Undecided text: the end of the chunks read so far. */
  let text = "";
  /** Byte offset of text[0] in the document. */
  let base = 0;
  /** Where the next match may start in `text`. */
  let from = 0;
  // Byte offsets come from a cursor that moves forward through `text`.
  let cursorChar = 0;
  let cursorByte = 0;
  const byteAt = (char: number) => {
    cursorByte += utf8Length(text, cursorChar, char);
    cursorChar = char;
    return base + cursorByte;
  };

  const scan = (last: boolean) => {
    // A match starting past `limit` might go on in the next chunk.
    const limit = last ? text.length : Math.max(0, text.length - OVERLAP);
    pattern.lastIndex = from;
    for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
      const length = found[0].length;
      if (length === 0) {
        // On by a whole character, as a pair's second half is no place to start.
        pattern.lastIndex =
          found.index + ((text.codePointAt(found.index) ?? 0) > 0xffff ? 2 : 1);
        if (found.index >= text.length) break;
        continue;
      }
      if (found.index >= limit) break;
      total += 1;
      const byteStart = byteAt(found.index);
      const end = found.index + length;
      if (matches.length < MAX_MATCHES)
        matches.push({
          byteStart,
          byteEnd: byteStart + utf8Length(text, found.index, end),
        });
      from = end;
      pattern.lastIndex = end;
    }
    if (last) return;
    // The next match starts at `cut` or later; drop all but CONTEXT before
    // it, without splitting a surrogate pair.
    const lowAt = (at: number) =>
      at > 0 && at < text.length && (text.charCodeAt(at) & 0xfc00) === 0xdc00;
    let cut = Math.max(from, limit);
    if (lowAt(cut)) cut -= 1;
    let keep = Math.max(0, cut - CONTEXT);
    if (lowAt(keep)) keep -= 1;
    base +=
      keep >= cursorChar
        ? cursorByte + utf8Length(text, cursorChar, keep)
        : cursorByte - utf8Length(text, keep, cursorChar);
    text = text.slice(keep);
    from = cut - keep;
    cursorChar = 0;
    cursorByte = 0;
  };

  for await (const chunk of chunks) {
    text += decode(chunk);
    scan(false);
    onChunk(total);
  }
  text += decode();
  scan(true);
  return { matches, total };
}
