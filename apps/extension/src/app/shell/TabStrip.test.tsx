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
    renderWithStore(<TabStrip openFile={() => {}} />, { store });
    expect(scrolled.at(-1)).toBe(
      screen.getByRole("button", { name: "second.json" }).closest("li"),
    );
    act(() => store.getState().setActiveDocument(first.id));
    expect(scrolled.at(-1)).toBe(
      screen.getByRole("button", { name: "first.json" }).closest("li"),
    );
  });

  it("closes an unedited document at once", async () => {
    const store = createTestStore();
    await openText(store, "{}", { name: "a.json" });
    renderWithStore(<TabStrip openFile={() => {}} />, { store });
    await userEvent.setup().click(screen.getByLabelText("Close a.json"));
    expect(store.getState().docs).toHaveLength(0);
  });

  it("marks a document with unsaved edits and asks before closing it", async () => {
    const store = createTestStore();
    const doc = await openText(store, "{}", { name: "a.json" });
    act(() => store.getState().editDocument(doc.id, '{"a": 1}'));
    const user = userEvent.setup();
    renderWithStore(<TabStrip openFile={() => {}} />, { store });
    expect(
      screen.getByRole("button", { name: /a\.json • \(unsaved\)/ }),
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
    renderWithStore(<TabStrip openFile={() => {}} />, { store });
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
    renderWithStore(<TabStrip openFile={() => {}} />, { store });
    await user.click(screen.getByLabelText("Close a.json"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(store.getState().docs).toHaveLength(1);
    expect(store.getState().docs[0]?.edited).toBe(true);
    vi.unstubAllGlobals();
  });
});
