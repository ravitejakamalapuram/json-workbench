// The search's count, a live region: "1 of 2", "Searching… 40%", "Invalid".
import { bannerReason } from "../../features/query/QueryBanner";
import { LIMITS, MiB } from "../../platform/types";
import { useAppStore } from "../../store";
import type { SearchState } from "./search";

export function countLabel({
  hits,
  phase,
  capped,
  error,
  current,
  progress,
  syntax,
  tooLarge,
}: SearchState) {
  if (syntax) return "Invalid";
  if (tooLarge !== null) return "Too large";
  if (error) return error;
  const share = phase === "running" && progress !== null ? ` ${progress}%` : "";
  if (hits.length === 0)
    return phase === "running"
      ? `Searching…${share}`
      : phase === "done"
        ? "No matches"
        : phase === "stopped"
          ? "Stopped"
          : "";
  // A stopped search may have had more to find, as a capped one does.
  const total = `${hits.length.toLocaleString("en-US")}${capped || phase === "stopped" ? "+" : ""}`;
  const shown =
    current < 0
      ? total
      : `${(current + 1).toLocaleString("en-US")} of ${total}`;
  return share ? `${shown} ·${share}` : shown;
}

/** What the worker left out, said so a screen reader gets the whole sentence and the toolbar stays short. */
export function Skipped({ count }: { readonly count: number }) {
  if (count === 0) return null;
  const size = `${LIMITS.searchTokenBytes / MiB} MB`;
  const noun = count === 1 ? "value" : "values";
  return (
    <>
      <span aria-hidden="true">{` · ${count.toLocaleString("en-US")} skipped`}</span>
      <span className="visually-hidden">
        {`; ${count.toLocaleString("en-US")} ${noun} over ${size} ${count === 1 ? "was" : "were"} not searched`}
      </span>
    </>
  );
}

/**
 * Why a JSONPath did not run, spoken with "Invalid" or "Too large": the banner
 * is only the input's description, which screen readers do not read again as
 * it changes while typing.
 */
export function Reason({ state }: { readonly state: SearchState }) {
  const limitMb = useAppStore((s) => s.materializeLimitMb);
  const reason = state.jsonPath ? bannerReason(state, limitMb) : null;
  return reason ? (
    <span className="visually-hidden">{`; ${reason}`}</span>
  ) : null;
}
