// The banner between the search and the tree (mockups q3, q4, q5): why a
// query did not run, or why "Only matches" shows the whole tree. Each one says
// what it is in words, so colour is never the only signal.
import { runAction } from "../../app/actions";
import { useActionList } from "../../app/ui/actions-context";
import { sizeAgainst } from "../../platform/doc/size-text";
import {
  MATERIALIZE_LIMITS_MB,
  MiB,
  type DocumentIndex,
} from "../../platform/types";
import { useAppStore, useAppStoreApi } from "../../store";
import { useSearch, type SearchState } from "../../views/tree/search";
import "./query.css";

export const QUERY_BANNER_ID = "tree-query-banner";
const EXAMPLE = "$.items[?@.price > 10]";
const MAX_LIMIT_MB = Math.max(...MATERIALIZE_LIMITS_MB);

type Banner = "syntax" | "tooLarge" | "noMatch" | null;

export function bannerOf(state: SearchState): Banner {
  if (state.jsonPath && state.syntax) return "syntax";
  if (state.jsonPath && state.tooLarge !== null) return "tooLarge";
  if (
    state.onlyMatches &&
    state.phase === "done" &&
    state.hits.length === 0 &&
    state.query.text.trim()
  )
    return "noMatch";
  return null;
}

const sentence = (message: string) =>
  message.charAt(0).toLowerCase() + message.slice(1);

/** The banner's first line, which the search count also speaks (it is the live region). */
export function bannerReason(
  { syntax, tooLarge }: SearchState,
  limitMb: number,
): string | null {
  if (syntax) return `JSONPath: ${sentence(syntax.message)}`;
  if (!tooLarge) return null;
  if (tooLarge.reason) return `JSONPath: ${sentence(tooLarge.reason)}`;
  const [size, limit] = sizeAgainst(tooLarge.bytes, limitMb * MiB);
  return `JSONPath runs on files up to ${limit}, and this one is ${size}.`;
}

export function QueryBanner({ index }: { readonly index: DocumentIndex }) {
  const state = useSearch(index, (s) => s);
  const limitMb = useAppStore((s) => s.materializeLimitMb);
  const store = useAppStoreApi();
  const settings = useActionList().find((a) => a.id === "shell.settings");
  const banner = bannerOf(state);
  if (!banner) return null;
  const text = state.query.text.trim();
  const reason = bannerReason(state, limitMb);

  if (banner === "syntax" && state.syntax) {
    const { column } = state.syntax;
    return (
      <div
        id={QUERY_BANNER_ID}
        data-testid="query-banner"
        className="query-banner query-banner-error"
      >
        <p>
          <strong>{reason}</strong>
        </p>
        {/* The message names the column; the caret only shows it, under the box's own text. */}
        <pre data-testid="query-caret" className="mono" aria-hidden="true">
          {`${state.query.text.trimEnd()}\n${" ".repeat(column - 1)}^`}
        </pre>
        <p>
          Example: <code>{EXAMPLE}</code>
        </p>
      </div>
    );
  }

  if (banner === "tooLarge") {
    const openSettings = settings && (
      <button
        type="button"
        className="button-text query-banner-link"
        onClick={() =>
          void runAction(settings, {
            state: store.getState(),
            doc: undefined,
            node: undefined,
          })
        }
      >
        Settings › Memory limit
      </button>
    );
    return (
      <div
        id={QUERY_BANNER_ID}
        data-testid="query-banner"
        className="query-banner query-banner-warn"
      >
        <p>
          <strong>{reason}</strong>
        </p>
        <p>
          {limitMb < MAX_LIMIT_MB ? (
            <>
              Raise the limit in {openSettings ?? "Settings › Memory limit"} (up
              to {MAX_LIMIT_MB} MB), or turn off $ to use text search, which
              streams and works at any size.
            </>
          ) : (
            "Turn off $ to use text search, which streams and works at any size."
          )}
        </p>
      </div>
    );
  }

  return (
    <div
      id={QUERY_BANNER_ID}
      data-testid="query-banner"
      className="query-banner query-banner-info"
    >
      <p>
        <strong>Nothing matches {text}.</strong>
      </p>
      <p className="muted">Showing the whole document.</p>
    </div>
  );
}
