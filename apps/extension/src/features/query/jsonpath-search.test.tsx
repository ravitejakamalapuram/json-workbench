// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWorker } from "../../testing/fake-worker";
import { openText } from "../../testing/render";
import { treeView } from "../../views/tree";
import { queryHandlers } from "./query-ops";
import { spawnQueryWorker } from "./spawn";
import {
  count,
  dollar,
  literal,
  run,
  search,
  selected,
  showTree,
} from "./test-view";

// No global Worker in tests: the query worker runs the real handlers in-process.
vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

beforeEach(() => {
  vi.mocked(spawnQueryWorker).mockImplementation(() =>
    fakeWorker(queryHandlers),
  );
});
afterEach(cleanup);

describe("JSONPath in the tree search", () => {
  it("reads the text as a JSONPath when $ is pressed and goes to the first result", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    expect(dollar().getAttribute("aria-pressed")).toBe("false");
    await user.click(dollar());
    expect(dollar().getAttribute("aria-pressed")).toBe("true");
    await user.type(search(), "$..price");
    await waitFor(() => expect(count().textContent).toBe("1 of 3"));
    await waitFor(() => expect(selected(store)).toBe("/items/0/price"));
    expect(count().getAttribute("role")).toBe("status");
  });

  it("says so when a pattern nests groups deeper than the engine runs", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await user.click(search());
    const pattern = "(".repeat(257) + "a" + ")".repeat(257);
    await user.paste(`$..[?match(@, '${pattern}')]`);
    await waitFor(() =>
      expect(count().textContent).toMatch(/nests groups more than 256 deep/),
    );
  });

  it("steps through results with Enter, Shift+Enter and Alt+Arrow like text matches", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    await user.click(dollar());
    await user.type(search(), literal("$.items[?@.price > 10]"));
    await waitFor(() => expect(count().textContent).toBe("1 of 2"));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(selected(store)).toBe("/items/2"));
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    await waitFor(() => expect(selected(store)).toBe("/items/0"));
    await run("tree.nextMatch");
    await waitFor(() => expect(selected(store)).toBe("/items/2"));
  });

  it("compares numbers by value, so 79.0 equals 79", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    await user.click(dollar());
    await user.type(search(), literal("$.items[?@.price == 79]"));
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await waitFor(() => expect(selected(store)).toBe("/items/0"));
  });

  it("turns on from the palette action and puts the keyboard in the box", async () => {
    await showTree();
    // A toggle, and the palette shows no state, so its label says both ways.
    expect(
      treeView.actions
        ?.filter((a) => a.id === "tree.jsonPath" || a.id === "tree.onlyMatches")
        .map((a) => a.label),
    ).toEqual(["Turn JSONPath query on or off", "Turn Only matches on or off"]);
    act(() => (document.activeElement as HTMLElement).blur());
    await run("tree.jsonPath");
    expect(dollar().getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(search());
    await run("tree.jsonPath");
    expect(dollar().getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps $ with the document's query when the tabs are switched", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    const [first] = store.getState().docs;
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await openText(store, "[1,2]", { name: "other.json" });
    act(() => store.getState().setActiveDocument(first!.id));
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    expect(dollar().getAttribute("aria-pressed")).toBe("true");
  });
});

describe("Only matches", () => {
  const rows = () =>
    screen.getAllByTestId("tree-row").map((row) => row.dataset.pointer);
  const only = () => screen.getByRole("button", { name: "Only matches" });

  it("hides every branch without a hit and says how much it hid", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await user.type(search(), literal("$.items[?@.price > 10]"));
    await waitFor(() => expect(count().textContent).toBe("1 of 2"));
    expect(only().getAttribute("aria-pressed")).toBe("false");
    await user.click(only());
    expect(only().getAttribute("aria-pressed")).toBe("true");
    // Each hit shows open, its children all listed (mockup q1).
    await waitFor(() =>
      expect(rows()).toEqual([
        "",
        "/items",
        "/items/0",
        "/items/0/sku",
        "/items/0/price",
        "/items/0/qty",
        "/items/2",
        "/items/2/sku",
        "/items/2/price",
        "/items/2/qty",
      ]),
    );
    expect(
      screen.getByText("3 keys and 1 item hidden by “Only matches”"),
    ).toBeDefined();
    await user.click(only());
    await waitFor(() => expect(rows()).toContain("/status"));
    expect(screen.queryByText(/hidden by/)).toBeNull();
  });

  it("does not count the children of an open hit as hidden", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    // Hits /items (it has an item [1]) and /items/0 under it.
    await user.type(search(), literal("$..[?@.price == 79 || @[1]]"));
    await waitFor(() => expect(count().textContent).toBe("1 of 2"));
    await user.click(only());
    await waitFor(() => expect(rows()).toContain("/items/2"));
    expect(screen.getByText("3 keys hidden by “Only matches”")).toBeDefined();
  });

  it("lists a hidden row's siblings again when it is revealed under the filter", async () => {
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
    expect(rows()).toContain("/status");
    // The root lists all its keys again, so none is hidden any more.
    expect(screen.queryByText(/hidden by/)).toBeNull();
  });

  it("gives the person's own tree back after a tab switch under the filter", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    const [first] = store.getState().docs;
    const docId = first!.id;
    // The person's own tree: /customer open.
    act(() => store.getState().select({ docId, pointer: "/customer/email" }));
    await waitFor(() => expect(rows()).toContain("/customer/email"));
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await user.click(only());
    await waitFor(() => expect(rows()).toEqual(["", "/id"]));
    await openText(store, "[1,2]", { name: "other.json" });
    act(() => store.getState().setActiveDocument(docId));
    await waitFor(() => expect(rows()).toEqual(["", "/id"]));
    await user.click(only());
    await waitFor(() => expect(rows()).toContain("/customer/email"));
  });

  it("treats a match on a JSONL document's root as the document, not its first record", async () => {
    const user = userEvent.setup();
    const { store } = await showTree('{"a":1}\n{"a":2}\n', {
      name: "log.jsonl",
      format: "jsonl",
    });
    await user.click(dollar());
    await user.type(search(), "$");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await waitFor(() => expect(selected(store)).toBe(""));
    await user.click(only());
    await waitFor(() => expect(rows()).toEqual(["", "/0", "/1"]));
    expect(screen.queryByText(/hidden by/)).toBeNull();
  });

  it("filters text matches too, and turns on and off with its action", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.type(search(), "HD-900");
    await waitFor(() => expect(count().textContent).toBe("1 of 1"));
    await run("tree.onlyMatches");
    await waitFor(() =>
      expect(rows()).toEqual(["", "/items", "/items/2", "/items/2/sku"]),
    );
    expect(
      screen.getByText("5 keys and 2 items hidden by “Only matches”"),
    ).toBeDefined();
    await run("tree.onlyMatches");
    await waitFor(() => expect(rows()).toContain("/status"));
  });
});
