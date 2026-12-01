// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWorker } from "../../testing/fake-worker";
import { treeView } from "../../views/tree";
import { queryHandlers } from "./query-ops";
import { spawnQueryWorker } from "./spawn";
import { count, dollar, run, search, showTree } from "./test-view";

vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

beforeEach(() => {
  vi.mocked(spawnQueryWorker).mockImplementation(() =>
    fakeWorker(queryHandlers),
  );
});
afterEach(cleanup);

const syntaxButton = () =>
  screen.getByRole("button", { name: "JSONPath reference" });
const panel = () => screen.findByRole("dialog", { name: "JSONPath reference" });
const filterBox = () =>
  screen.getByRole("searchbox", { name: "Find in the reference" });

describe("JSONPath reference", () => {
  it("opens from the button beside $, never by itself, and Escape gives focus back", async () => {
    const user = userEvent.setup();
    await showTree();
    expect(
      screen.queryByRole("button", { name: "JSONPath reference" }),
    ).toBeNull();
    await user.click(dollar());
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(syntaxButton());
    const dialog = await panel();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(
      within(dialog).getByRole("figure", { name: /Sample document/ })
        .textContent,
    ).toContain(`"store": "Corner shop"`);
    expect(document.activeElement).toBe(filterBox());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(syntaxButton());
  });

  it("opens from the examples' JSONPath syntax link with the box keeping focus", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await user.click(
      await screen.findByRole("button", { name: "JSONPath syntax" }),
    );
    await panel();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(search());
  });

  it("opens from the palette action, which has no shortcut", async () => {
    await showTree();
    const action = treeView.actions?.find(
      (a) => a.id === "tree.jsonPathReference",
    );
    expect(action?.label).toBe("JSONPath reference");
    expect(action?.shortcut).toBeUndefined();
    await run("tree.jsonPathReference");
    await panel();
  });

  it("finds entries by query or explanation and says when none does", async () => {
    const user = userEvent.setup();
    await showTree();
    await run("tree.jsonPathReference");
    const dialog = await panel();
    await user.type(filterBox(), "slice");
    const tries = within(dialog).getAllByRole("button", { name: /^Try / });
    expect(tries.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Try $.items[1:3].name",
      "Try $.items[:2].name",
      "Try $.items[::2].name",
      "Try $.items[::-1].name",
      "Try $.items[0:2, -1].name",
    ]);
    await user.clear(filterBox());
    await user.type(filterBox(), "search()");
    expect(
      within(dialog).getByRole("button", {
        name: "Try $.items[?search(@.name, 'a')].name",
      }),
    ).toBeTruthy();
    await user.clear(filterBox());
    await user.type(filterBox(), "zzz");
    expect(within(dialog).getByRole("status").textContent).toBe(
      "No entry matches zzz.",
    );
    await user.clear(filterBox());
    await user.type(filterBox(), "functions");
    expect(
      within(dialog).getByRole("heading", { name: "Functions" }),
    ).toBeTruthy();
    expect(within(dialog).getByRole("status").textContent).toMatch(
      /^\d+ entries$/,
    );
    for (const word of ["descendant", "reverse", "contains"]) {
      await user.clear(filterBox());
      await user.type(filterBox(), word);
      expect(
        within(dialog).getAllByRole("button", { name: /^Try / }).length,
      ).toBeGreaterThan(0);
    }
  });

  it("keeps the filter text after a Try, for the next one", async () => {
    const user = userEvent.setup();
    await showTree();
    await run("tree.jsonPathReference");
    const dialog = await panel();
    await user.type(filterBox(), "slice");
    await user.click(
      within(dialog).getByRole("button", { name: "Try $.items[1:3].name" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await run("tree.jsonPathReference");
    await panel();
    expect(filterBox()).toHaveProperty("value", "slice");
  });

  it("Try puts the query in the box with $ on, runs it here and closes", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    // Opened from "?", so focus would go back to the button, not the box, unless Try moves it.
    await user.click(syntaxButton());
    const dialog = await panel();
    await user.click(
      within(dialog).getByRole("button", { name: "Try $.items[0].*" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(dollar().getAttribute("aria-pressed")).toBe("true");
    expect(search()).toHaveProperty("value", "$.items[0].*");
    expect(document.activeElement).toBe(search());
    await waitFor(() => expect(count().textContent).toBe("1 of 3"));
  });

  it("Try opens the search row when it is closed (narrow layout)", async () => {
    const user = userEvent.setup();
    expect(window.innerWidth).toBeLessThan(1180);
    await showTree();
    await user.click(screen.getByRole("button", { name: "Close search" }));
    expect(screen.queryByTestId("tree-search")).toBeNull();
    await run("tree.jsonPathReference");
    const dialog = await panel();
    await user.click(
      within(dialog).getByRole("button", { name: "Try $.items[0].*" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(search()));
    expect(search()).toHaveProperty("value", "$.items[0].*");
  });
});
