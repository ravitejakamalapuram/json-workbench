// Service worker for the first release, built by esbuild to dist/background.js.
// The toolbar icon opens the side panel, and on a JSON page the panel then
// opens that page (platform/page-source.ts). The worker handles the click
// itself, rather than through openPanelOnActionClick, because only an
// action.onClicked click grants activeTab on the page.
import { recordPageRequest } from "../platform/page-source";

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

chrome.action.onClicked.addListener((tab) => {
  // First and not awaited: Chrome opens the panel only while the click's user
  // gesture lasts, and any await before this ends it.
  void chrome.sidePanel.open({ windowId: tab.windowId });
  if (tab.id !== undefined)
    void recordPageRequest({
      tabId: tab.id,
      windowId: tab.windowId,
      at: Date.now(),
    });
});
