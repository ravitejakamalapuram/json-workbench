// "Open this page": when the toolbar icon was clicked on a JSON page, the side
// panel opens that page's JSON as a document (platform/page-source.ts). A
// page that is not JSON opens the panel as before, with nothing said. Loaded
// lazily, so the entry chunk only carries the Suspense around it.
import { useEffect, useState } from "react";
import { pageName } from "../../platform/contract";
import {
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

    async function importClickedPage() {
      windowId ??= await currentWindowId();
      const request =
        windowId === undefined ? null : await takePageRequest(windowId);
      if (!request || stopped) return;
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
      if (page.kind !== "json") return;
      const state = store.getState();
      state.openDocument({
        name: pageName(page.url),
        origin: "tab",
        source: new Blob([page.text], { type: "application/json" }),
      });
      state.setMode("view");
    }

    void importClickedPage();
    const stop = onPageRequest(() => void importClickedPage());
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
