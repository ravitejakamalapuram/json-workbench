import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_REQUEST_KEY, PANEL_PORT } from "../platform/page-source";
import { installFakeChrome } from "../testing/fake-chrome";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the service worker", () => {
  it("handles the toolbar click itself, so the click grants activeTab", async () => {
    const chrome = installFakeChrome();
    await import("./index");
    expect(chrome.sidePanel.setPanelBehavior).toHaveBeenCalledWith({
      openPanelOnActionClick: false,
    });
    expect(chrome.action.onClicked.listeners.size).toBe(1);
  });

  it("opens the panel before anything is awaited, then records the clicked tab", async () => {
    const chrome = installFakeChrome();
    await import("./index");
    chrome.action.onClicked.dispatch({ id: 7, windowId: 3 } as chrome.tabs.Tab);
    // Synchronous: the open happened inside the click, while its gesture lasts.
    expect(chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 3 });
    await vi.waitFor(() =>
      expect(chrome.storage.session.data.get(PAGE_REQUEST_KEY)).toMatchObject({
        tabId: 7,
        windowId: 3,
      }),
    );
  });

  it("leaves an open panel open and tells it the click landed on it", async () => {
    const chrome = installFakeChrome();
    await import("./index");
    const port = chrome.runtime.connect({ name: `${PANEL_PORT}3` });
    chrome.action.onClicked.dispatch({ id: 7, windowId: 3 } as chrome.tabs.Tab);
    expect(chrome.sidePanel.open).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(chrome.storage.session.data.get(PAGE_REQUEST_KEY)).toMatchObject({
        panelWasOpen: true,
      }),
    );
    port.disconnect();
    chrome.action.onClicked.dispatch({ id: 7, windowId: 3 } as chrome.tabs.Tab);
    expect(chrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 3 });
  });
});
