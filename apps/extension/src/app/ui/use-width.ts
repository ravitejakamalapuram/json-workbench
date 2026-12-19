import { useSyncExternalStore } from "react";

/**
 * narrow: the side panel (top mode strip, details overlay); wide: details open
 * by default. The rail and the details take 496 px, so from 900 px the view
 * keeps at least the 400 px it already works at in the side panel.
 */
export type Width = "narrow" | "medium" | "wide";

export const DETAILS_BESIDE_WIDTH = 900;

// The shell fills the viewport on every surface, so the viewport's width is
// the shell's. shell.css styles from the data-width attribute this sets
// rather than from media queries of its own, so JS and CSS cannot disagree.
function width(): Width {
  if (innerWidth < 640) return "narrow";
  return innerWidth < DETAILS_BESIDE_WIDTH ? "medium" : "wide";
}

// Resize fires often while dragging, but the snapshot is a string, so React
// re-renders only when a breakpoint is crossed.
function subscribe(onChange: () => void): () => void {
  addEventListener("resize", onChange);
  return () => removeEventListener("resize", onChange);
}

export function useWidth(): Width {
  return useSyncExternalStore(subscribe, width);
}

/**
 * Room for the toolbar's secondary actions as text buttons. Below it they go
 * into More: with the tree's inline search and its expand buttons, the full
 * row needs about 1,440 px, and the toolbar does not wrap.
 */
export const TOOLBAR_ROOMY_WIDTH = 1440;

export function useRoomyToolbar(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => innerWidth >= TOOLBAR_ROOMY_WIDTH,
  );
}
