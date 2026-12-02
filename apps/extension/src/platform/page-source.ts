// Opening the JSON of the page in front (TARGET.md section 3.6, "Open this
// page"). The toolbar click grants activeTab on that page; the service worker
// records the click here, and the side panel reads the page's already-loaded
// text with scripting.executeScript. Nothing is fetched: the text is what the
// page shows. This module and chrome.ts are the extension pages' only callers
// of the tab APIs; it lives apart so that it stays out of the entry chunk.
import { LIMITS } from "./types";

/** The one pending click in chrome.storage.session. A new click replaces it. */
export const PAGE_REQUEST_KEY = "jwb.pageRequest";
/** The open side panel connects as PANEL_PORT + its window id, so the icon can close it. */
export const PANEL_PORT = "jwb.panel:";

/** A click older than this is not acted on: a panel opening later is not a reply to it. */
export const PAGE_REQUEST_TTL_MS = 30_000;

export type PageRequest = {
  readonly tabId: number;
  readonly windowId: number;
  readonly at: number;
  /** The click landed on an open panel: if the page is not JSON, it closes the panel. */
  readonly panelWasOpen: boolean;
};

export type PageRead =
  | { readonly kind: "json"; readonly url: string; readonly text: string }
  | { readonly kind: "too-large"; readonly bytes: number }
  | { readonly kind: "not-json" };

/** Called by the service worker in the click handler, after the panel is opened. */
export function recordPageRequest(request: PageRequest): Promise<void> {
  return chrome.storage.session.set({ [PAGE_REQUEST_KEY]: request });
}

function isPageRequest(value: unknown): value is PageRequest {
  const slot = value as Partial<Record<keyof PageRequest, unknown>> | null;
  return (
    typeof slot?.tabId === "number" &&
    typeof slot.windowId === "number" &&
    typeof slot.at === "number" &&
    typeof slot.panelWasOpen === "boolean"
  );
}

/**
 * Takes the pending click when it was made in this window and is recent. A
 * click in another window is left for that window's panel.
 */
export async function takePageRequest(
  windowId: number,
  now = Date.now(),
): Promise<PageRequest | null> {
  const session = chrome.storage.session;
  const slot: unknown = (await session.get(PAGE_REQUEST_KEY))[PAGE_REQUEST_KEY];
  if (!isPageRequest(slot) || slot.windowId !== windowId) return null;
  await session.remove(PAGE_REQUEST_KEY);
  return now - slot.at <= PAGE_REQUEST_TTL_MS ? slot : null;
}

/**
 * Runs inside the page, so it must stay self-contained. Chrome shows a JSON or
 * plain-text response as one <pre> holding the text it received; its
 * textContent is that text (innerText would apply layout). An HTML page is
 * never read. Plain text counts only when it starts like JSON.
 */
export function readJsonPage(limitBytes: number): PageRead {
  const type = document.contentType;
  const declaredJson = /json/i.test(type);
  if (!declaredJson && type !== "text/plain") return { kind: "not-json" };
  const pre = document.body?.querySelector(":scope > pre");
  if (!pre) return { kind: "not-json" };
  // Plain text must open like a JSON object or array, not a log line
  // ("[2026-12-02] INFO") or an INI section. Read from the start only.
  const first = pre.firstChild;
  const head = first instanceof Text ? first.substringData(0, 64) : "";
  if (
    !declaredJson &&
    !/^\s*(\{\s*["}]|\[\s*(["{[\]]|(-?\d+(\.\d+)?([eE][-+]?\d+)?|true|false|null)\s*[,\]]))/.test(
      head,
    )
  )
    return { kind: "not-json" };
  // The response's size, known without touching the text: reading a page
  // far over the limit only to measure it took seconds.
  const [navigation] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const bytes = navigation?.decodedBodySize ?? 0;
  if (bytes > limitBytes) return { kind: "too-large", bytes };
  const text = pre.textContent ?? "";
  // Without a size from the navigation entry, the length stands in for it.
  if (text.length > limitBytes)
    return { kind: "too-large", bytes: text.length };
  return { kind: "json", url: location.href, text };
}

/** A page Chrome does not let extensions script (chrome://, the Web Store) reads as not JSON. */
export async function readPage(tabId: number): Promise<PageRead> {
  try {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      func: readJsonPage,
      // Not after document_idle: the page has loaded by the time anyone clicks.
      injectImmediately: true,
      args: [LIMITS.activeTabBytes],
    });
    return (frame?.result as PageRead | undefined) ?? { kind: "not-json" };
  } catch {
    return { kind: "not-json" };
  }
}

/** Tells the service worker this window's panel is open, until the page closes. */
export function announcePanel(windowId: number): void {
  chrome.runtime.connect({ name: PANEL_PORT + windowId });
}

/** Needs no user gesture, unlike sidePanel.open. */
export function closePanel(windowId: number): Promise<void> {
  return chrome.sidePanel.close({ windowId });
}

export async function currentWindowId(): Promise<number | undefined> {
  return (await chrome.windows.getCurrent()).id;
}

/** Calls back on every new click, until the returned function is called. */
export function onPageRequest(callback: () => void): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if (area === "session" && changes[PAGE_REQUEST_KEY]?.newValue) callback();
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
