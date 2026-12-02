// "Open this page": when the toolbar icon was clicked on a JSON page, the side
// panel opens that page's JSON as a document (platform/page-source.ts). A
// page that is not JSON opens the panel as before, with nothing said. Loaded
// lazily, so the entry chunk only carries the Suspense around it.
import { useEffect, useState } from "react";
import { pageName } from "../../platform/contract";
import {
  announcePanel,
  closePanel,
  currentWindowId,
  onPageRequest,
  readPage,
  takePageRequest,
} from "../../platform/page-source";
import { LIMITS, MiB } from "../../platform/types";
import { useAppStoreApi } from "../../store";
import { Button } from "../ui/Button";

const SLOW_READ_MS = 400;
const mb = (bytes: number) => Math.ceil(bytes / MiB);

export default function PageImport() {
  const store = useAppStoreApi();
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let windowId: number | undefined;
    let stopped = false;
    // One click at a time: the take is a get then a remove, and a later click
    // must not be overtaken by an earlier, slower read.
    let queue = Promise.resolve();
    // The document each tab last opened as. Clicking that tab again replaces
    // it with the page as it is now, rather than adding a copy.
    const opened = new Map<number, string>();

    async function importClickedPage() {
      if (stopped) return;
      if (windowId === undefined) {
        windowId = await currentWindowId();
        if (windowId !== undefined) announcePanel(windowId);
      }
      const request =
        windowId === undefined || stopped
          ? null
          : await takePageRequest(windowId);
      if (!request) return;
      // Said only when the read is slow (a large page), so a click on an
      // ordinary page does not flash a message.
      const slow = setTimeout(
        () => setMessage("Reading this page's JSON…"),
        SLOW_READ_MS,
      );
      const page = await readPage(request.tabId);
      clearTimeout(slow);
      if (stopped) return;
      if (page.kind === "too-large") {
        setMessage(
          `This page's JSON is about ${mb(page.bytes)} MB; the side panel reads pages up to ${mb(LIMITS.activeTabBytes)} MB. Save the page (Ctrl+S or Cmd+S) and open the file instead.`,
        );
        return;
      }
      setMessage(null);
      if (page.kind !== "json") {
        if (request.panelWasOpen) void closePanel(request.windowId);
        return;
      }
      const state = store.getState();
      const previous = opened.get(request.tabId);
      if (previous) state.closeDocument(previous);
      const id = state.openDocument({
        name: pageName(page.url),
        origin: "tab",
        source: new Blob([page.text], { type: "application/json" }),
      });
      opened.set(request.tabId, id);
      state.setMode("view");
    }

    const next = () => {
      queue = queue.then(importClickedPage, importClickedPage);
    };
    next();
    const stop = onPageRequest(next);
    return () => {
      stopped = true;
      stop();
    };
  }, [store]);

  if (!message) return null;
  return (
    <aside
      className="review-nudge"
      aria-live="polite"
      data-testid="page-import"
    >
      <p>{message}</p>
      <Button variant="text" onClick={() => setMessage(null)}>
        Dismiss
      </Button>
    </aside>
  );
}
