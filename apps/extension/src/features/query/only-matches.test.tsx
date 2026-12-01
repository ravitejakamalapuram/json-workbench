// @vitest-environment happy-dom
// "Only matches" as the person uses it: collapsing under the filter, turning it
// off after stepping to a hit, and closing the search row.
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWorker } from "../../testing/fake-worker";
import { queryHandlers } from "./query-ops";
import { spawnQueryWorker } from "./spawn";
import { count, dollar, search, selected, showTree } from "./test-view";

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
    expect(search().value).toBe("");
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
});
