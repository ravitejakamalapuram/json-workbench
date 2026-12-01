import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  EXAMPLES_ID,
  ExampleList,
  optionId,
  useExamplePicker,
} from "../../features/query/Examples";
import { bannerOf, QUERY_BANNER_ID } from "../../features/query/QueryBanner";
import type { DocumentIndex, SearchQuery } from "../../platform/types";
import { countLabel, Reason, Skipped } from "./search-count";
import {
  openReference,
  patchSearch,
  setQuery,
  stepMatch,
  stopSearch,
  toggleJsonPath,
  toggleOnlyMatches,
  useSearch,
} from "./search";

export const SEARCH_ROW_ID = "tree-search-row";

/**
 * The search controls take about 450 px. The toolbar row holds them only
 * when the window is at least this wide (the rail takes 208 px and the shell's
 * own controls about 330 px; checked in Chromium at 1100 to 1440 px). Below
 * it the toolbar shows a Search button that opens them in a row under it.
 */
const INLINE_MIN_WIDTH = 1180;

function onResize(change: () => void) {
  addEventListener("resize", change);
  return () => removeEventListener("resize", change);
}

export function useInlineSearch(): boolean {
  return useSyncExternalStore(onResize, () => innerWidth >= INLINE_MIN_WIDTH);
}

const SCOPES: readonly { value: SearchQuery["scope"]; label: string }[] = [
  { value: "all", label: "All" },
  { value: "keys", label: "Keys" },
  { value: "values", label: "Values" },
];

type SearchBarProps = {
  /** The index searched, which owns the search state. */
  readonly index: DocumentIndex;
  /** "row": the search row under the toolbar, with a Close button. */
  readonly layout: "inline" | "row";
};

export function SearchBar({ index, layout }: SearchBarProps) {
  const state = useSearch(index, (s) => s);
  const { query, hits, wantsFocus, jsonPath } = state;
  const input = useRef<HTMLInputElement>(null);
  const picker = useExamplePicker(index);

  useEffect(() => {
    if (!wantsFocus) return;
    input.current?.focus();
    input.current?.select();
    patchSearch(index, { wantsFocus: false });
  }, [wantsFocus, index]);

  // Closing the row takes "Only matches" with it: a filtered tree with its
  // toggle out of sight would have no visible way back.
  const close = () => patchSearch(index, { open: false, onlyMatches: false });

  // Escape closes the examples, then stops a running search, then clears the
  // query, then closes the row.
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (picker.onKey(event)) void 0;
    else if (event.key === "Enter") stepMatch(index, event.shiftKey ? -1 : 1);
    else if (event.key === "Escape" && state.phase === "running")
      stopSearch(index);
    else if (event.key === "Escape" && (layout === "inline" || query.text))
      setQuery(index, { text: "" });
    else if (event.key === "Escape") close();
    else return;
    event.preventDefault();
  }

  return (
    <div
      className={`tree-search tree-search-${layout}`}
      id={layout === "row" ? SEARCH_ROW_ID : undefined}
      role="search"
    >
      <input
        ref={input}
        data-testid="tree-search"
        className="tree-search-input"
        aria-label={jsonPath ? "JSONPath query" : "Search the tree"}
        placeholder={jsonPath ? "$.path or $..key" : "Search"}
        spellCheck={false}
        // With $ on, the box offers examples as a combobox does.
        role={jsonPath ? "combobox" : undefined}
        aria-autocomplete={jsonPath ? "list" : undefined}
        aria-expanded={jsonPath ? picker.shown : undefined}
        aria-controls={picker.shown ? EXAMPLES_ID : undefined}
        aria-activedescendant={
          picker.shown && picker.active >= 0
            ? optionId(picker.active)
            : undefined
        }
        aria-invalid={jsonPath && state.syntax ? true : undefined}
        aria-describedby={bannerOf(state) ? QUERY_BANNER_ID : undefined}
        value={query.text}
        onChange={(event) => setQuery(index, { text: event.target.value })}
        onKeyDown={onKeyDown}
      />
      <ExampleList picker={picker} />
      <button
        type="button"
        className="tree-search-option"
        aria-pressed={query.caseSensitive}
        aria-label="Match case"
        title="Match case"
        // A JSONPath matches names exactly and has its own match() and search().
        disabled={jsonPath}
        onClick={() => setQuery(index, { caseSensitive: !query.caseSensitive })}
      >
        Aa
      </button>
      <button
        type="button"
        className="tree-search-option"
        aria-pressed={query.regex}
        aria-label="Regular expression"
        title="Regular expression"
        disabled={jsonPath}
        onClick={() => setQuery(index, { regex: !query.regex })}
      >
        .*
      </button>
      <button
        type="button"
        className="tree-search-option"
        aria-pressed={jsonPath}
        aria-label="JSONPath"
        title="JSONPath (Alt+J)"
        onClick={() => {
          toggleJsonPath(index);
          // The query (or the examples) is what comes next.
          input.current?.focus();
        }}
      >
        $
      </button>
      {/* Only with $ on, where the scope menu it replaces leaves the room. */}
      {jsonPath && (
        <button
          type="button"
          className="tree-search-option"
          aria-label="JSONPath reference"
          title="JSONPath reference"
          aria-haspopup="dialog"
          onClick={() => openReference(index)}
        >
          ?
        </button>
      )}
      {/* A JSONPath says itself whether it means keys or values. */}
      {!jsonPath && (
        <select
          className="tree-search-scope"
          aria-label="Search in"
          value={query.scope}
          onChange={(event) =>
            setQuery(index, {
              scope: event.target.value as SearchQuery["scope"],
            })
          }
        >
          {SCOPES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="tree-search-option tree-search-chip"
        aria-pressed={state.onlyMatches}
        title="Only matches (Alt+O)"
        onClick={() => toggleOnlyMatches(index)}
      >
        Only matches
      </button>
      {/* One unit, so a narrow row wraps the count with its buttons. */}
      <div className="tree-search-steps">
        <span
          className="tree-search-count"
          data-testid="tree-search-count"
          role="status"
        >
          {countLabel(state)}
          <Skipped count={state.phase === "done" ? state.skipped : 0} />
          <Reason state={state} />
        </span>
        {state.phase === "running" && (
          <button
            type="button"
            className="tree-search-option"
            aria-label="Stop searching"
            title="Stop searching"
            onClick={() => {
              stopSearch(index);
              // The button leaves with the search; keep the keyboard where it was typing.
              input.current?.focus();
            }}
          >
            Stop
          </button>
        )}
        <button
          type="button"
          className="tree-search-option"
          aria-label="Previous match"
          disabled={hits.length === 0}
          onClick={() => stepMatch(index, -1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="tree-search-option"
          aria-label="Next match"
          disabled={hits.length === 0}
          onClick={() => stepMatch(index, 1)}
        >
          ↓
        </button>
        {layout === "row" && (
          <button
            type="button"
            className="tree-search-option"
            aria-label="Close search"
            onClick={close}
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}
