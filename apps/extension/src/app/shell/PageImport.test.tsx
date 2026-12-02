// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { recordPageRequest } from "../../platform/page-source";
import { installFakeChrome } from "../../testing/fake-chrome";
import { fakeOpenIndex } from "../../testing/fixtures";
import { createTestStore, renderWithStore } from "../../testing/render";
import PageImport from "./PageImport";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(result: unknown) {
  const chrome = installFakeChrome();
  chrome.scripting.executeScript.mockResolvedValue([{ result }]);
  const store = createTestStore({ openIndex: fakeOpenIndex().openIndex });
  return { chrome, store };
}

describe("PageImport", () => {
  it("opens the clicked JSON page as a document named by its host", async () => {
    const { chrome, store } = setup({
      kind: "json",
      url: "https://api.example.com/v1/users?token=secret",
      text: '{"ok":true}',
    });
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    renderWithStore(<PageImport />, { store });
    await waitFor(() => expect(store.getState().docs).toHaveLength(1));
    const [doc] = store.getState().docs;
    expect(doc).toMatchObject({ name: "api.example.com", origin: "tab" });
    expect(await doc!.source.text()).toBe('{"ok":true}');
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 7 } }),
    );
  });

  it("also answers a click made while the panel is already open", async () => {
    const { store } = setup({
      kind: "json",
      url: "https://a.test/",
      text: "[]",
    });
    renderWithStore(<PageImport />, { store });
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    await waitFor(() => expect(store.getState().docs).toHaveLength(1));
  });

  it("replaces the tab's document on a repeat click instead of adding a copy", async () => {
    const { store } = setup({
      kind: "json",
      url: "https://a.test/",
      text: "[]",
    });
    renderWithStore(<PageImport />, { store });
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    await waitFor(() => expect(store.getState().docs).toHaveLength(1));
    const first = store.getState().docs[0]!.id;
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    await waitFor(() => expect(store.getState().docs[0]?.id).not.toBe(first));
    expect(store.getState().docs).toHaveLength(1);
  });

  it("opens clicks in order, even when the first read is slower", async () => {
    const { chrome, store } = setup(null);
    let finishSlow: (value: unknown) => void = () => {};
    chrome.scripting.executeScript
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishSlow = resolve)) as never,
      )
      .mockResolvedValueOnce([
        { result: { kind: "json", url: "https://second.test/", text: "[]" } },
      ]);
    renderWithStore(<PageImport />, { store });
    await recordPageRequest({
      tabId: 1,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    await waitFor(() =>
      expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(1),
    );
    await recordPageRequest({
      tabId: 2,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    finishSlow([
      { result: { kind: "json", url: "https://first.test/", text: "[]" } },
    ]);
    await waitFor(() => expect(store.getState().docs).toHaveLength(2));
    const { docs, activeDocId } = store.getState();
    expect(docs.map((d) => d.name)).toEqual(["first.test", "second.test"]);
    expect(activeDocId).toBe(docs[1]!.id);
  });

  it("says why a page over the limit is not opened", async () => {
    const { store } = setup({ kind: "too-large", bytes: 50 * 1024 * 1024 });
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    renderWithStore(<PageImport />, { store });
    expect((await screen.findByTestId("page-import")).textContent).toContain(
      "about 50 MB",
    );
    expect(store.getState().docs).toHaveLength(0);
  });

  it("says nothing, opens nothing and stays open for a page that is not JSON", async () => {
    const { chrome, store } = setup({ kind: "not-json" });
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: false,
    });
    renderWithStore(<PageImport />, { store });
    await waitFor(() =>
      expect(chrome.scripting.executeScript).toHaveBeenCalled(),
    );
    expect(screen.queryByTestId("page-import")).toBeNull();
    expect(store.getState().docs).toHaveLength(0);
    expect(chrome.sidePanel.close).not.toHaveBeenCalled();
  });

  it("closes the panel when a click on the open panel lands on a page that is not JSON", async () => {
    const { chrome, store } = setup({ kind: "not-json" });
    renderWithStore(<PageImport />, { store });
    await recordPageRequest({
      tabId: 7,
      windowId: 1,
      at: Date.now(),
      panelWasOpen: true,
    });
    await waitFor(() =>
      expect(chrome.sidePanel.close).toHaveBeenCalledWith({ windowId: 1 }),
    );
  });

  it("does nothing on mount without a click", async () => {
    const { chrome, store } = setup({
      kind: "json",
      url: "https://a.test/",
      text: "[]",
    });
    renderWithStore(<PageImport />, { store });
    await waitFor(() => expect(chrome.windows.getCurrent).toHaveBeenCalled());
    expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  });
});
