// The result (c2, c6): the bar, then the side-by-side list with its details
// column, or below 720 px of Compare's own box the unified list of cards.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useActionHandler } from "../../app/ui/action-handlers";
import { Button } from "../../app/ui/Button";
import { useAppStore, useAppStoreApi } from "../../store";
import type { DocId } from "../../platform/types";
import type { CompareStatus } from "../../store/compare";
import { COMPARE_ACTIONS } from "./action-ids";
import { ChangeCards } from "./ChangeCards";
import { ChangeDetails } from "./ChangeDetails";
import { DiffList } from "./DiffList";
import { ResultBar } from "./ResultBar";
import { useResult } from "./use-result";

/** Below this width of Compare's content box the result is the unified list. */
export const NARROW_PX = 720;

/** Compare's width when it cannot be measured: happy-dom reports 0, so tests provide one. */
export const CompareWidthContext = createContext<number | null>(null);

/** Compare's own box, not the window: the rail and the details column take part of it. */
function useBoxWidth(box: React.RefObject<HTMLDivElement | null>): number {
  const forced = useContext(CompareWidthContext);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || forced !== null) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, forced]);
  return forced ?? width;
}

type Done = Extract<CompareStatus, { kind: "done" }>;

/** Each side's name: its document's, or "Pasted text". */
function useNames(status: Done): { left: string; right: string } {
  const docs = useAppStore((state) => state.docs);
  const name = (id: DocId | undefined) =>
    (id !== undefined && docs.find((d) => d.id === id)?.name) || "Pasted text";
  return { left: name(status.docs.left), right: name(status.docs.right) };
}

/** The compared document that changed since, by name; null when none did. */
function useStale(status: Done): string | null {
  const docs = useAppStore((state) => state.docs);
  for (const side of ["left", "right"] as const) {
    const id = status.docs[side];
    const doc = id === undefined ? undefined : docs.find((d) => d.id === id);
    if (doc && doc.source !== status.compared[side]) return doc.name;
  }
  return null;
}

export function Result({ status }: { readonly status: Done }) {
  const store = useAppStoreApi();
  const box = useRef<HTMLDivElement>(null);
  const narrow = useBoxWidth(box) < NARROW_PX;
  const layout = narrow ? "unified" : "split";
  const nav = useResult(status.session, status.result, layout);
  const stale = useStale(status);
  const names = useNames(status);

  const edit = useCallback(() => store.getState().resetCompare(), [store]);
  const copyPatch = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(
        await store.getState().comparePatch(),
      );
      nav.say("JSON Patch copied.");
    } catch (error) {
      nav.say(error instanceof Error ? error.message : String(error));
    }
  }, [store, nav]);
  const toggleOnlyChanges = useCallback(
    () => nav.setOnlyChanges(!nav.onlyChanges),
    [nav],
  );
  const next = useCallback(() => nav.step(1), [nav]);
  const previous = useCallback(() => nav.step(-1), [nav]);
  useActionHandler(COMPARE_ACTIONS.nextChange, next);
  useActionHandler(COMPARE_ACTIONS.previousChange, previous);
  useActionHandler(COMPARE_ACTIONS.copyPatch, copyPatch);
  // Only changes has no meaning in the unified list, which shows changes only.
  useActionHandler(
    COMPARE_ACTIONS.onlyChanges,
    narrow ? noop : toggleOnlyChanges,
  );

  return (
    <div className="compare-result" ref={box} data-layout={layout}>
      <ResultBar
        summary={status.summary}
        nav={nav}
        narrow={narrow}
        onEdit={edit}
        onSwap={() => store.getState().swapCompareSides()}
        onCopyPatch={() => void copyPatch()}
      />
      {stale && (
        <div className="compare-banner" role="status">
          <span>{stale} changed since this comparison.</span>
          <Button onClick={() => void store.getState().runCompare()}>
            Compare again
          </Button>
        </div>
      )}
      <div className="compare-body">
        {narrow ? (
          <>
            <ChangeCards nav={nav} />
            <ChangeDetails
              session={status.session}
              change={nav.change}
              total={nav.total}
              compact
              say={nav.say}
            />
          </>
        ) : (
          <>
            <DiffList nav={nav} names={names} />
            <ChangeDetails
              session={status.session}
              change={nav.change}
              total={nav.total}
              compact={false}
              say={nav.say}
            />
          </>
        )}
      </div>
      <footer className="compare-status">
        {narrow ? (
          // The cards have no column heads, so the line names the sides (c6).
          `${names.left} ↔ ${names.right}`
        ) : (
          <>
            {nav.total.toLocaleString("en-US")} change
            {nav.total === 1 ? "" : "s"} · key order ignored · array items
            matched in order
          </>
        )}
      </footer>
      <div
        role="status"
        className="visually-hidden"
        data-testid="compare-announce"
      >
        {nav.announce}
      </div>
    </div>
  );
}

function noop() {}
