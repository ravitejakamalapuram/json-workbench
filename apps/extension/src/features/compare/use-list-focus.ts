// Scrolling, focus and the tab stop of a result list (DiffList, ChangeCards),
// following the tree's rules (views/tree/TreeView.tsx): the active row is
// scrolled in whenever it moves, but takes focus only when asked or when the
// list already has it, so turning Only changes off leaves focus on the chip.
// When the active row scrolls out of the mounted rows, another row is the tab
// stop, and the list itself keeps focus so its keys still work.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { VirtualListHandle } from "../../app/ui/VirtualList";
import type { ResultNav } from "./use-result";

export function useListFocus(
  nav: ResultNav,
  /** Rows that can be the tab stop; all of them when omitted. */
  canStop: (index: number) => boolean = () => true,
) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<VirtualListHandle>(null);
  const focused = useRef<HTMLDivElement>(null);
  const { row: activeRow, counts, focus, pages } = nav;
  const [[first, end], setMounted] = useState<readonly [number, number]>([
    0, 0,
  ]);
  const onRangeChange = pages.onRangeChange;
  const onRange = useCallback(
    (start: number, stop: number) => {
      onRangeChange(start, stop);
      setMounted([start, stop]);
    },
    [onRangeChange],
  );

  useEffect(() => {
    list.current?.scrollToIndex(activeRow);
  }, [activeRow, counts.version]);

  const asked = useRef(0);
  // A requested focus whose row was still loading; taken when the row attaches.
  const pending = useRef(false);
  useEffect(() => {
    const requested = focus > 0 && focus !== asked.current;
    asked.current = focus;
    pending.current = requested;
    if (!requested && !box.current?.contains(document.activeElement)) return;
    requestAnimationFrame(() => {
      if (!focused.current) return;
      pending.current = false;
      focused.current.focus({ preventScroll: true });
    });
  }, [focus, activeRow]);

  // The focused row unmounts when it scrolls away, and focus would fall to
  // the body where no key reaches the list.
  const hadFocus = useRef(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (pending.current && focused.current) {
      pending.current = false;
      focused.current.focus({ preventScroll: true });
    }
    const now = document.activeElement;
    if (element.contains(now)) hadFocus.current = true;
    else if (hadFocus.current && (now === null || now === document.body))
      element.focus({ preventScroll: true });
    else hadFocus.current = false;
  });

  const activeMounted = activeRow >= first && activeRow < end;
  let stopAt = activeRow;
  if (!activeMounted) {
    stopAt = -1;
    const middle = first === 0 ? 0 : Math.floor((first + end) / 2);
    for (let at = middle; at < end && stopAt < 0; at += 1)
      if (canStop(at)) stopAt = at;
  }
  return { box, list, focused, onRange, stopAt };
}
