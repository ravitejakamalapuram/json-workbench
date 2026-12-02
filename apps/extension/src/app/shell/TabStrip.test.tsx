// @vitest-environment happy-dom
import { act, cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTestStore,
  openText,
  renderWithStore,
} from "../../testing/render";
import { TabStrip } from "./TabStrip";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("TabStrip", () => {
  // In the side panel a few documents overflow the strip, which scrolls.
  it("scrolls the active document's tab into view", async () => {
    const store = createTestStore();
    const first = await openText(store, "{}", { name: "first.json" });
    await openText(store, "[]", { name: "second.json" });
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this);
    });
    renderWithStore(<TabStrip />, { store });
    expect(scrolled.at(-1)).toBe(
      screen.getByRole("button", { name: "second.json" }).closest("li"),
    );
    act(() => store.getState().setActiveDocument(first.id));
    expect(scrolled.at(-1)).toBe(
      screen.getByRole("button", { name: "first.json" }).closest("li"),
    );
  });

  // Which open documents parse is visible without opening each one.
  it("marks each tab valid or invalid, and says so when invalid", async () => {
    const store = createTestStore();
    await openText(store, '{"a": 1}', { name: "good.json" });
    await openText(store, '{"a": }', { name: "bad.json" });
    renderWithStore(<TabStrip />, { store });
    const good = screen.getByRole("button", { name: "good.json" });
    expect(good.title).toMatch(/^Valid/);
    expect(
      good.querySelector(".doc-tab-status")?.getAttribute("data-tone"),
    ).toBe("ok");
    const bad = screen.getByRole("button", {
      name: /^bad\.json\s*, invalid$/,
    });
    expect(bad.title).toBe("Invalid · 1 error");
    expect(
      bad.querySelector(".doc-tab-status")?.getAttribute("data-tone"),
    ).toBe("danger");
  });

  // A large file still indexing must not flash red.
  it("shows a neutral mark while a document loads", () => {
    const store = createTestStore();
    store.getState().openDocument({
      name: "big.json",
      origin: "paste",
      source: new Blob(["[1]"], { type: "application/json" }),
    });
    renderWithStore(<TabStrip />, { store });
    const tab = screen.getByRole("button", { name: "big.json" });
    expect(
      tab.querySelector(".doc-tab-status")?.getAttribute("data-tone"),
    ).toBe("muted");
  });

  // A cancelled index is not invalid JSON.
  it("says a document that failed to load is not loaded", () => {
    const store = createTestStore();
    const id = store.getState().openDocument({
      name: "big.json",
      origin: "paste",
      source: new Blob(["[1]"], { type: "application/json" }),
    });
    act(() => store.getState().failDocument(id, "Indexing cancelled."));
    renderWithStore(<TabStrip />, { store });
    const tab = screen.getByRole("button", {
      name: /^big\.json\s*, not loaded$/,
    });
    expect(tab.title).toBe("Indexing cancelled.");
  });

  it("closes an unedited document at once", async () => {
    const store = createTestStore();
    await openText(store, "{}", { name: "a.json" });
    renderWithStore(<TabStrip />, { store });
    await userEvent.setup().click(screen.getByLabelText("Close a.json"));
    expect(store.getState().docs).toHaveLength(0);
  });

  it("marks a document with unsaved edits and asks before closing it", async () => {
    const store = createTestStore();
    const doc = await openText(store, "{}", { name: "a.json" });
    act(() => store.getState().editDocument(doc.id, '{"a": 1}'));
    const user = userEvent.setup();
    renderWithStore(<TabStrip />, { store });
    expect(
      screen.getByRole("button", { name: /a\.json • , unsaved/ }),
    ).toBeTruthy();
    await user.click(screen.getByLabelText("Close a.json"));
    expect(store.getState().docs).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(store.getState().docs).toHaveLength(1);
    await user.click(screen.getByLabelText("Close a.json"));
    await user.click(screen.getByRole("button", { name: "Don’t save" }));
    expect(store.getState().docs).toHaveLength(0);
  });

  it("saves, then closes, from the close prompt", async () => {
    const store = createTestStore();
    const doc = await openText(store, "{}", { name: "a.json" });
    act(() => store.getState().editDocument(doc.id, '{"a": 1}'));
    const written: Blob[] = [];
    const handle = {
      name: "a.json",
      createWritable: async () => ({
        write: async (blob: Blob) => void written.push(blob),
        close: async () => {},
      }),
    };
    vi.stubGlobal("showSaveFilePicker", async () => handle);
    const user = userEvent.setup();
    renderWithStore(<TabStrip />, { store });
    await user.click(screen.getByLabelText("Close a.json"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(store.getState().docs).toHaveLength(0));
    expect(await written[0]?.text()).toBe('{"a": 1}');
    vi.unstubAllGlobals();
  });

  it("keeps the document open when the save picker is cancelled", async () => {
    const store = createTestStore();
    const doc = await openText(store, "{}", { name: "a.json" });
    act(() => store.getState().editDocument(doc.id, '{"a": 1}'));
    vi.stubGlobal("showSaveFilePicker", async () => {
      throw new DOMException("cancelled", "AbortError");
    });
    const user = userEvent.setup();
    renderWithStore(<TabStrip />, { store });
    await user.click(screen.getByLabelText("Close a.json"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(store.getState().docs).toHaveLength(1);
    expect(store.getState().docs[0]?.edited).toBe(true);
    vi.unstubAllGlobals();
  });

  it("+ New shows a New tab that the next document replaces", async () => {
    const store = createTestStore();
    await openText(store, "{}", { name: "a.json" });
    renderWithStore(<TabStrip />, { store });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "+ New" }));
    expect(store.getState().activeDocId).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "New tab" })
        .getAttribute("aria-current"),
    ).toBe("page");
    const b = await openText(store, "[]", { name: "b.json" });
    expect(store.getState().activeDocId).toBe(b.id);
    expect(screen.queryByRole("button", { name: "New tab" })).toBeNull();
    expect(store.getState().docs.map((doc) => doc.name)).toEqual([
      "a.json",
      "b.json",
    ]);
  });

  it("closing the New tab goes back to the last document", async () => {
    const store = createTestStore();
    await openText(store, "{}", { name: "a.json" });
    const b = await openText(store, "[]", { name: "b.json" });
    act(() => store.getState().setActiveDocument(null));
    renderWithStore(<TabStrip />, { store });
    await userEvent.setup().click(screen.getByLabelText("Close New tab"));
    expect(store.getState().activeDocId).toBe(b.id);
    expect(store.getState().docs).toHaveLength(2);
  });
});
