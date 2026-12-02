// Service worker for the first release, built by esbuild to dist/background.js.
// The toolbar icon opens the side panel, and on a JSON page the panel then
// opens that page (platform/page-source.ts). The worker handles the click
// itself, rather than through openPanelOnActionClick, because only an
// action.onClicked click grants activeTab on the page.
import { PANEL_PORT, recordPageRequest } from "../platform/page-source";

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });

// Windows whose side panel is open: each open panel holds a port named
// PANEL_PORT, which also keeps this worker alive while it is open.
const openPanels = new Set<number>();
chrome.runtime.onConnect.addListener((port) => {
  const windowId = Number(port.name.slice(PANEL_PORT.length));
  if (!port.name.startsWith(PANEL_PORT) || !Number.isInteger(windowId)) return;
  openPanels.add(windowId);
  port.onDisconnect.addListener(() => openPanels.delete(windowId));
});

chrome.action.onClicked.addListener((tab) => {
  // First and not awaited: Chrome opens the panel only while the click's user
  // gesture lasts, and any await ends it. On an open panel this does nothing,
  // and the panel decides: a JSON page opens, any other page closes the panel,
  // as the icon's click did before.
  const panelWasOpen = openPanels.has(tab.windowId);
  if (!panelWasOpen) void chrome.sidePanel.open({ windowId: tab.windowId });
  if (tab.id !== undefined)
    void recordPageRequest({
      tabId: tab.id,
      windowId: tab.windowId,
      at: Date.now(),
      panelWasOpen,
    });
});
