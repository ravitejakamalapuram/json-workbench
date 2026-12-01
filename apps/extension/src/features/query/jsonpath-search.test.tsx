// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAction } from "../../app/actions";
import { useAppStore } from "../../store";
import { fakeWorker } from "../../testing/fake-worker";
import {
  createTestStore,
  openText,
  renderWithStore,
} from "../../testing/render";
import { treeView } from "../../views/tree";
import { queryHandlers } from "./query-ops";
import { spawnQueryWorker } from "./spawn";

// No global Worker in tests: the query worker runs the real handlers in-process.
vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

beforeEach(() => {
  vi.mocked(spawnQueryWorker).mockImplementation(() =>
    fakeWorker(queryHandlers),
  );
});
afterEach(cleanup);

/** The toolbar and the tree of the front document, as DocumentView lays them out. */
function FrontView() {
  const doc = useAppStore((state) =>
    state.docs.find((d) => d.id === state.activeDocId),
  );
  if (!doc || !treeView.Toolbar) return null;
  return (
    <>
      <treeView.Toolbar doc={doc} />
      <treeView.Component doc={doc} />
    </>
  );
}

export const ORDER =
  '{"id":48213,"status":"paid","customer":{"email":"a@b.c"},"items":[{"sku":"KB-104","price":79.0,"qty":2},{"sku":"MS-2","price":9.5,"qty":1},{"sku":"HD-900","price":41.4,"qty":1}]}';

async function showTree() {
  const store = createTestStore();
  await openText(store, ORDER, { name: "orders.json" });
  const result = renderWithStore(<FrontView />, { store });
  await screen.findAllByTestId("tree-row");
  await run("tree.search");
  return result;
}

const search = () => screen.getByTestId("tree-search");
/** user.type reads "[" and "{" as key names; doubled they type themselves. */
const literal = (text: string) => text.replace(/[[{]/g, "$&$&");
const count = () => screen.getByTestId("tree-search-count");
const dollar = () => screen.getByRole("button", { name: "JSONPath" });
const selected = (store: ReturnType<typeof createTestStore>) =>
  store.getState().selection?.pointer;
const run = (id: string) =>
  act(() =>
    runAction(
      treeView.actions!.find((a) => a.id === id)!,
      {
        state: {} as never,
        doc: undefined,
        node: undefined,
      },
    ),
  );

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
    await waitFor(() =>
      expect(rows()).toEqual(["", "/items", "/items/0", "/items/2"]),
    );
    expect(
      screen.getByText("3 keys and 1 item hidden by “Only matches”"),
    ).toBeDefined();
    // A hit opens like any row, and its children show.
    await user.click(only());
    await waitFor(() => expect(rows()).toContain("/status"));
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
