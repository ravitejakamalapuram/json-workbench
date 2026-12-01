// @vitest-environment happy-dom
// "Only matches" as the person uses it: collapsing under the filter, turning it
// off after stepping to a hit, and closing the search row.
import {
  act,
  cleanup,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchHit } from "../../platform/types";
import { fakeWorker } from "../../testing/fake-worker";
import { createTestStore, openText } from "../../testing/render";
import { patchSearch } from "../../views/tree/search";
import { useOnlyMatches } from "./only-matches";
import { queryHandlers } from "./query-ops";
import { spawnQueryWorker } from "./spawn";
import {
  count,
  dollar,
  literal,
  run,
  search,
  selected,
  ORDER,
  showTree,
} from "./test-view";

vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

beforeEach(() => {
  vi.mocked(spawnQueryWorker).mockImplementation(() =>
    fakeWorker(queryHandlers),
  );
});
afterEach(cleanup);

const rows = () =>
  screen.getAllByTestId("tree-row").map((row) => row.dataset.pointer);
const row = (pointer: string) =>
  screen
    .getAllByTestId("tree-row")
    .find((element) => element.dataset.pointer === pointer);
const only = () => screen.getByRole("button", { name: "Only matches" });

describe("Only matches", () => {
  it("keeps the filter on a node collapsed and opened again", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await user.click(only());
    await waitFor(() => expect(rows()).toEqual(["", "/id"]));
    const toggle = () => row("")!.querySelector(".tree-toggle")!;
    await user.click(toggle());
    await waitFor(() => expect(rows()).toEqual([""]));
    await user.click(toggle());
    await waitFor(() => expect(rows()).toEqual(["", "/id"]));
    expect(screen.getByText("3 keys hidden by “Only matches”")).toBeDefined();
  });

  it("counts the hidden keys again when a revealed root is collapsed and reopened", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await user.click(only());
    await waitFor(() => expect(rows()).toEqual(["", "/id"]));
    const docId = store.getState().activeDocId ?? "";
    act(() => store.getState().select({ docId, pointer: "/customer/email" }));
    await waitFor(() => expect(rows()).toContain("/customer/email"));
    expect(screen.queryByText(/hidden by/)).toBeNull();
    const toggle = () => row("")!.querySelector(".tree-toggle")!;
    await user.click(toggle());
    await waitFor(() => expect(rows()).toEqual([""]));
    await user.click(toggle());
    await waitFor(() => expect(rows()).toEqual(["", "/id"]));
    expect(screen.getByText("3 keys hidden by “Only matches”")).toBeDefined();
  });

  it("shows the hit the person stepped to when the filter goes off", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 400 }, (_, i) =>
      i === 300 || i === 399 ? '{"tag":"zzz"}' : '{"tag":"a"}',
    );
    const { store } = await showTree(`{"data":[${items.join(",")}]}`);
    await user.click(only());
    await user.type(search(), "zzz");
    await waitFor(() => expect(count().textContent).toBe("1 of 2"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(count().textContent).toBe("2 of 2"));
    await waitFor(() => expect(selected(store)).toBe("/data/399/tag"));
    await user.click(only());
    await waitFor(() =>
      expect(row("/data/399/tag")?.getAttribute("aria-selected")).toBe("true"),
    );
    expect(selected(store)).toBe("/data/399/tag");
    expect(count().textContent).toBe("2 of 2");
  });

  it("says a capped filter may hide more matches instead of counting them", async () => {
    const user = userEvent.setup();
    await showTree(`[${Array.from({ length: 1500 }, (_, i) => i).join(",")}]`);
    await user.click(dollar());
    await user.type(search(), literal("$[*]"));
    await waitFor(() => expect(count().textContent).toBe("1 of 1,000+"));
    await user.click(only());
    await waitFor(() =>
      expect(
        screen.getByText(
          "Only the first 1,000 matches are shown; rows hidden by “Only matches” may hold more.",
        ),
      ).toBeDefined(),
    );
    expect(screen.queryByText(/items hidden/)).toBeNull();
  });

  it("clears the query with Escape before closing the search row", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.type(search(), "HD-900");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await user.click(only());
    await waitFor(() =>
      expect(rows()).toEqual(["", "/items", "/items/2", "/items/2/sku"]),
    );
    search().focus();
    await user.keyboard("{Escape}");
    expect((search() as HTMLInputElement).value).toBe("");
    await waitFor(() => expect(rows()).toContain("/status"));
    expect(screen.queryByText(/hidden by/)).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("tree-search")).toBeNull();
  });

  it("turns the filter off when the search row closes", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.type(search(), "HD-900");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await user.click(only());
    await waitFor(() => expect(rows()).not.toContain("/status"));
    await user.click(screen.getByRole("button", { name: "Close search" }));
    await waitFor(() => expect(rows()).toContain("/status"));
    expect(screen.queryByText(/hidden by/)).toBeNull();
  });

  it("opens the search row, where its chip is, when the action turns it on", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.type(search(), "HD-900");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await user.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.queryByTestId("tree-search")).toBeNull();
    await run("tree.onlyMatches");
    await waitFor(() =>
      expect(only().getAttribute("aria-pressed")).toBe("true"),
    );
  });

  it("filters once a streamed text search ends, not on each batch", async () => {
    const doc = await openText(createTestStore(), ORDER);
    if (doc.status.kind !== "ready") throw new Error(doc.status.kind);
    const { index } = doc.status;
    const pointerAt = vi.spyOn(index, "pointerAt");
    const setOnly = vi.fn();
    renderHook(() => useOnlyMatches(index, { setOnly }));
    // Byte offsets of "paid" and "KB-104" in ORDER.
    const hit = (text: string): SearchHit => {
      const byteStart = ORDER.indexOf(text) - 1;
      return {
        byteStart,
        byteEnd: byteStart + text.length + 2,
        field: "value",
      };
    };
    act(() =>
      patchSearch(index, {
        onlyMatches: true,
        phase: "running",
        hits: [hit("paid")],
      }),
    );
    act(() => patchSearch(index, { hits: [hit("paid"), hit("KB-104")] }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(pointerAt).not.toHaveBeenCalled();
    act(() => patchSearch(index, { phase: "done" }));
    await waitFor(() =>
      expect(setOnly).toHaveBeenLastCalledWith(expect.anything()),
    );
    expect(setOnly.mock.lastCall?.[0]).not.toBeNull();
    expect(pointerAt).toHaveBeenCalled();
    act(() =>
      patchSearch(index, { onlyMatches: false, phase: "idle", hits: [] }),
    );
  });
});
