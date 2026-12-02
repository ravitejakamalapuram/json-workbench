import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  MAX_MATCHES,
  NOT_UTF8,
  type TextMatch,
  type TextQuery,
  type TextSearchResult,
} from "../../app/ui/pager/text-search";

/** Typing pauses this long before the document is searched again. */
const DEBOUNCE_MS = 150;

export type FindState = {
  readonly matches: readonly TextMatch[];
  /** Index into `matches` of the match shown, or -1. */
  readonly current: number;
};

type FindBarProps = {
  /** Searches the whole document in the pager's worker. */
  readonly find: (
    query: TextQuery,
    signal: AbortSignal,
    onProgress: (count: number) => void,
  ) => Promise<TextSearchResult>;
  /** The byte offset the search starts from: the first match at or after it is shown first. */
  readonly from: () => number;
  readonly onChange: (state: FindState) => void;
  readonly onClose: () => void;
};

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; readonly count: number }
  | { readonly kind: "done"; readonly result: TextSearchResult }
  | { readonly kind: "error"; readonly message: string };

const n = (count: number) => count.toLocaleString("en-US");

function countLabel(phase: Phase, current: number): string {
  if (phase.kind === "running") return `Searching… ${n(phase.count)}`;
  if (phase.kind === "error") return phase.message;
  if (phase.kind !== "done") return "";
  const { total, matches } = phase.result;
  if (total === 0) return "No results";
  const more = total > matches.length ? "+" : "";
  return `${n(current + 1)} of ${n(Math.min(total, MAX_MATCHES))}${more}`;
}

/**
 * The pager's find box (Mod+F), a card over the top corner of the rows as Go
 * to line is: text, Match case, Regular expression, the count, and Enter /
 * Shift+Enter or the arrows to step. The search runs in the pager's worker.
 */
export function FindBar({ find, from, onChange, onClose }: FindBarProps) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<TextQuery>({
    text: "",
    caseSensitive: false,
    regex: false,
  });
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [current, setCurrent] = useState(-1);
  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    if (!query.text) {
      setPhase({ kind: "idle" });
      setCurrent(-1);
      onChange({ matches: [], current: -1 });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setPhase({ kind: "running", count: 0 });
      // The last query's marks would say they belong to this one.
      onChange({ matches: [], current: -1 });
      find(query, controller.signal, (count) =>
        setPhase({ kind: "running", count }),
      ).then(
        (result) => {
          const start = from();
          const first = result.matches.findIndex((m) => m.byteEnd > start);
          const at = result.matches.length ? Math.max(0, first) : -1;
          setPhase({ kind: "done", result });
          setCurrent(at);
          onChange({ matches: result.matches, current: at });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          const message =
            error instanceof Error && error.name === "SyntaxError"
              ? "Invalid regular expression"
              : error instanceof Error && error.message === NOT_UTF8
                ? NOT_UTF8
                : "Search failed";
          setPhase({ kind: "error", message });
          onChange({ matches: [], current: -1 });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `find`, `from` and `onChange` are the pager's; a new query is what starts a search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const matches = phase.kind === "done" ? phase.result.matches : [];
  function step(by: number) {
    if (!matches.length) return;
    const at = (current + by + matches.length) % matches.length;
    setCurrent(at);
    onChange({ matches, current: at });
  }

  function onKeyDown(event: KeyboardEvent) {
    // On a button Enter presses it.
    if (event.key === "Enter" && event.target === input.current)
      step(event.shiftKey ? -1 : 1);
    else if (event.key === "Escape") onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const toggle = (
    key: "caseSensitive" | "regex",
    label: string,
    text: string,
  ) => (
    <button
      type="button"
      className="raw-find-option"
      aria-pressed={query[key]}
      aria-label={label}
      title={label}
      onClick={() => setQuery((before) => ({ ...before, [key]: !before[key] }))}
    >
      {text}
    </button>
  );

  return (
    <div className="raw-goto raw-find" role="search" onKeyDown={onKeyDown}>
      <input
        ref={input}
        className="raw-goto-input"
        data-testid="raw-find"
        aria-label="Find in text"
        placeholder="Find"
        spellCheck={false}
        aria-invalid={phase.kind === "error" || undefined}
        value={query.text}
        onChange={(event) =>
          setQuery((before) => ({ ...before, text: event.target.value }))
        }
      />
      {toggle("caseSensitive", "Match case", "Aa")}
      {toggle("regex", "Regular expression", ".*")}
      <span
        className="raw-find-count"
        role="status"
        data-testid="raw-find-count"
      >
        {countLabel(phase, current)}
      </span>
      <button
        type="button"
        className="raw-find-option"
        aria-label="Previous match"
        disabled={!matches.length}
        onClick={() => step(-1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="raw-find-option"
        aria-label="Next match"
        disabled={!matches.length}
        onClick={() => step(1)}
      >
        ↓
      </button>
      <button
        type="button"
        className="raw-find-option"
        aria-label="Close find"
        onClick={onClose}
      >
        ×
      </button>
    </div>
  );
}
