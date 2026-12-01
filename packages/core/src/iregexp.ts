import { JsonPathLimitError } from "./jsonpath-parse";

/**
 * I-Regexp (RFC 9485) to the source of a JS RegExp with the "u" flag, or null
 * when the pattern is not I-Regexp. RFC 9535 (2.4.6, 2.4.7) makes match() and
 * search() false for such a pattern, so JS-only syntax (\d, \b, lookarounds,
 * (?:), lazy quantifiers, backreferences, \uXXXX) is rejected here instead of
 * being handed to the JS engine, which would accept it.
 *
 * A recursive-descent parser over code points that follows the RFC's ABNF and
 * writes the JS source as it goes. A pattern that passes the grammar but is
 * still invalid (a range like [b-a] or a{3,1}) is left for RegExp to reject.
 * Groups nested deeper than this engine takes throw JsonPathLimitError.
 */
export function iRegexpSource(pattern: string): string | null {
  const chars = [...pattern];
  let i = 0;
  let out = "";
  // Deeper patterns would overflow the stack of this parser or of RegExp.
  const MAX_GROUP_DEPTH = 256;
  let depth = 0;

  // Characters that are not NormalChar; '^' and '$' are, but JS reads them as anchors.
  const SPECIAL = new Set([..."()*+.?[\\]{|}"]);
  // SingleCharEsc after the backslash.
  const SINGLE_ESC = new Set([..."()*+-.?[\\]^nrt{|}"]);
  // General categories allowed by charProp: the letter, then its sub-letters.
  const CATEGORIES: Record<string, string> = {
    L: "lmotu",
    M: "cen",
    N: "dlo",
    P: "cdefios",
    Z: "lps",
    S: "ckmo",
    C: "cfno",
  };

  const isSurrogate = (c: string): boolean => {
    const code = c.codePointAt(0) ?? 0;
    return code >= 0xd800 && code <= 0xdfff;
  };

  function regexp(): boolean {
    if (!branch()) return false;
    while (chars[i] === "|") {
      out += "|";
      i += 1;
      if (!branch()) return false;
    }
    return true;
  }

  function branch(): boolean {
    while (i < chars.length && chars[i] !== "|" && chars[i] !== ")") {
      if (!atom() || !quantifier()) return false;
    }
    return true;
  }

  function quantifier(): boolean {
    const c = chars[i];
    if (c === "*" || c === "+" || c === "?") {
      out += c;
      i += 1;
      return true;
    }
    if (c !== "{") return true;
    let text = "{";
    i += 1;
    const digits = (): string => {
      let d = "";
      while (/^[0-9]$/.test(chars[i] ?? "")) d += chars[i++];
      return d;
    };
    const min = digits();
    if (!min) return false;
    text += min;
    if (chars[i] === ",") {
      i += 1;
      text += "," + digits();
    }
    if (chars[i] !== "}") return false;
    i += 1;
    out += text + "}";
    return true;
  }

  function atom(): boolean {
    const c = chars[i];
    if (c === undefined) return false;
    if (c === "(") {
      if (++depth > MAX_GROUP_DEPTH)
        throw new JsonPathLimitError(
          `The pattern nests groups more than ${MAX_GROUP_DEPTH} deep, which this engine does not run.`,
        );
      i += 1;
      out += "(?:";
      if (!regexp() || chars[i] !== ")") return false;
      depth -= 1;
      i += 1;
      out += ")";
      return true;
    }
    if (c === "[") return charClassExpr();
    if (c === ".") {
      i += 1;
      out += "[^\\n\\r]"; // I-Regexp's '.' excludes only line feed and carriage return
      return true;
    }
    if (c === "\\") {
      const escaped = escape();
      if (escaped === null) return false;
      // '\-' is valid I-Regexp but a "u" pattern rejects it outside a class.
      out += escaped === "\\-" ? "-" : escaped;
      return true;
    }
    if (SPECIAL.has(c) || isSurrogate(c)) return false;
    i += 1;
    out += c === "^" || c === "$" ? `\\${c}` : c;
    return true;
  }

  /** SingleCharEsc or \p{..} / \P{..}, as JS source; null when not I-Regexp. */
  function escape(): string | null {
    const next = chars[i + 1];
    if (next === undefined) return null;
    if (SINGLE_ESC.has(next)) {
      i += 2;
      return `\\${next}`;
    }
    if (next !== "p" && next !== "P") return null;
    const letter = chars[i + 3] ?? "";
    const subs = CATEGORIES[letter];
    if (chars[i + 2] !== "{" || subs === undefined) return null;
    let j = i + 4;
    let name = letter;
    const sub = chars[j];
    if (sub !== undefined && subs.includes(sub)) {
      name += sub;
      j += 1;
    }
    if (chars[j] !== "}") return null;
    i = j + 1;
    return `\\${next}{${name}}`;
  }

  // charClassExpr = "[" [ "^" ] ( "-" / CCE1 ) *CCE1 [ "-" ] "]"
  function charClassExpr(): boolean {
    i += 1;
    out += "[";
    if (chars[i] === "^") {
      out += "^";
      i += 1;
    }
    let first = true;
    while (chars[i] !== "]") {
      if (chars[i] === undefined) return false;
      if (chars[i] === "-" && (first || chars[i + 1] === "]")) {
        out += "\\-";
        i += 1;
      } else if (!cce1()) return false;
      first = false;
    }
    if (first) return false; // "[]" and "[^]" have no item
    i += 1;
    out += "]";
    return true;
  }

  // CCE1 = ( CCchar [ "-" CCchar ] ) / charClassEsc
  function cce1(): boolean {
    if (chars[i] === "\\" && (chars[i + 1] === "p" || chars[i + 1] === "P")) {
      const escaped = escape();
      if (escaped === null) return false;
      out += escaped;
      return true;
    }
    if (!ccChar()) return false;
    if (chars[i] === "-" && chars[i + 1] !== "]") {
      out += "-";
      i += 1;
      return ccChar();
    }
    return true;
  }

  function ccChar(): boolean {
    const c = chars[i];
    if (c === undefined) return false;
    if (c === "\\") {
      const next = chars[i + 1];
      if (next === "p" || next === "P") return false;
      const escaped = escape();
      if (escaped === null) return false;
      out += escaped;
      return true;
    }
    if (c === "-" || c === "[" || c === "]" || isSurrogate(c)) return false;
    i += 1;
    out += c;
    return true;
  }

  if (!regexp() || i !== chars.length) return null;
  return out;
}
