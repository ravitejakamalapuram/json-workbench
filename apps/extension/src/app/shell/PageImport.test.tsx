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
    await recordPageRequest({ tabId: 7, windowId: 1, at: Date.now() });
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
    await recordPageRequest({ tabId: 7, windowId: 1, at: Date.now() });
    await waitFor(() => expect(store.getState().docs).toHaveLength(1));
  });

  it("says why a page over the limit is not opened", async () => {
    const { store } = setup({ kind: "too-large", bytes: 50 * 1024 * 1024 });
    await recordPageRequest({ tabId: 7, windowId: 1, at: Date.now() });
    renderWithStore(<PageImport />, { store });
    expect((await screen.findByTestId("page-import")).textContent).toContain(
      "about 50 MB",
    );
    expect(store.getState().docs).toHaveLength(0);
  });

  it("says nothing and opens nothing for a page that is not JSON", async () => {
    const { chrome, store } = setup({ kind: "not-json" });
    await recordPageRequest({ tabId: 7, windowId: 1, at: Date.now() });
    renderWithStore(<PageImport />, { store });
    await waitFor(() =>
      expect(chrome.scripting.executeScript).toHaveBeenCalled(),
    );
    expect(screen.queryByTestId("page-import")).toBeNull();
    expect(store.getState().docs).toHaveLength(0);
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
