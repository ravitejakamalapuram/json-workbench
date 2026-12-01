// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registry } from "../../app/registry";
import { DetailsPanel } from "../../app/shell/DetailsPanel";
import { useAppStore } from "../../store";
import { fakeWorker } from "../../testing/fake-worker";
import {
  createTestStore,
  openText,
  renderWithStore,
} from "../../testing/render";
import { treeView } from "../../views/tree";
import { hasResults } from "../../views/tree/search";
import { queryHandlers } from "./query-ops";
import { spawnQueryWorker } from "./spawn";
import {
  count,
  dollar,
  literal,
  ORDER,
  run,
  search,
  selected,
} from "./test-view";

vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

beforeEach(() => {
  vi.mocked(spawnQueryWorker).mockImplementation(() =>
    fakeWorker(queryHandlers),
  );
});
afterEach(cleanup);
afterEach(() => setWidth(1024));

function setWidth(width: number) {
  const window = globalThis.window as unknown as {
    happyDOM: { setViewport(viewport: { width: number }): void };
  };
  act(() => window.happyDOM.setViewport({ width }));
}

const section = registry.details.find((s) => s.id === "query-results")!;

/** The tree with the details section beside it, as DocumentView lays them out. */
function TreeWithDetails() {
  const doc = useAppStore((state) =>
    state.docs.find((d) => d.id === state.activeDocId),
  );
  if (!doc || !treeView.Toolbar) return null;
  return (
    <>
      <treeView.Toolbar doc={doc} />
      <treeView.Component key={doc.id} doc={doc} />
      <DetailsPanel doc={doc} view="tree" overlay={false} />
    </>
  );
}

async function queried(query: string, text = ORDER) {
  const user = userEvent.setup();
  const store = createTestStore();
  await openText(store, text, { name: "orders.json" });
  renderWithStore(<TreeWithDetails />, { store });
  await screen.findAllByTestId("tree-row");
  await run("tree.search");
  await user.click(dollar());
  await user.type(search(), literal(query));
  await waitFor(() => expect(count().textContent).not.toMatch(/Search|^$/));
  return { user, store };
}

const details = () =>
  within(screen.getByRole("region", { name: /^Query results ·/ }));

describe("query results", () => {
  it("is a details section for the tree", () => {
    expect(section.title).toBe("Query results");
    expect(section.views).toEqual(["tree"]);
  });

  it("comes before Selected, with the count in its heading (mockup q1)", async () => {
    await queried("$..price");
    const panel = within(
      screen.getByRole("complementary", { name: "Details" }),
    );
    expect(
      panel.getAllByRole("heading").map((heading) => heading.textContent),
    ).toEqual(["Query results · 3", "Selected"]);
  });

  it("lists each result's path and goes to the one clicked", async () => {
    const { user, store } = await queried("$.items[?@.price > 10]");
    expect(details().getByText("2 results")).toBeDefined();
    const paths = details()
      .getAllByRole("button", { name: /^\$/ })
      .map((button) => button.textContent);
    expect(paths).toEqual(["$.items[0]{3}", "$.items[2]{3}"]);
    await user.click(details().getByRole("button", { name: /\$\.items\[2\]/ }));
    await waitFor(() => expect(selected(store)).toBe("/items/2"));
    expect(count().textContent).toBe("2 of 2");
  });

  it("says when nothing matched", async () => {
    await queried("$.nothing");
    expect(details().getByText("No paths matched.")).toBeDefined();
  });

  it("copies the results as a JSON array that keeps 79.0", async () => {
    const { user } = await queried("$..price");
    await user.click(details().getByRole("button", { name: "Copy results" }));
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe(
        "[\n  79.0,\n  9.5,\n  41.4\n]",
      ),
    );
    expect(details().getByRole("status").textContent).toBe("Results copied.");
  });

  it("copies from the palette action too", async () => {
    await queried("$.id");
    await run("tree.copyResults");
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe("[\n  48213\n]"),
    );
  });

  it("copies the results listed, not a query still being typed", async () => {
    const { user, store } = await queried("$..price");
    // Within the debounce the list still shows $..price, not $..prices.
    await user.type(search(), "s");
    await user.click(
      details().getByRole("button", { name: "Open as new tab" }),
    );
    await waitFor(() => expect(store.getState().docs).toHaveLength(2));
    const opened = store.getState().docs[1]!;
    expect(opened.name).toBe("orders · $..price");
    expect(await opened.source.text()).toBe("[\n  79.0,\n  9.5,\n  41.4\n]");
  });

  it("offers Copy results only while the listed results stand for the box", async () => {
    const { user } = await queried("$..price");
    expect(hasResults()).toBe(true);
    await user.type(search(), " x");
    await waitFor(() => expect(count().textContent).toMatch(/^Invalid/));
    expect(hasResults()).toBe(false);
  });

  it("opens the results as a new document named after the query", async () => {
    const { user, store } = await queried("$..price");
    await user.click(
      details().getByRole("button", { name: "Open as new tab" }),
    );
    await waitFor(() => expect(store.getState().docs).toHaveLength(2));
    const opened = store.getState().docs[1]!;
    expect(opened.name).toBe("orders · $..price");
    expect(opened.format).toBe("json");
    expect(store.getState().activeDocId).toBe(opened.id);
    expect(await opened.source.text()).toBe("[\n  79.0,\n  9.5,\n  41.4\n]");
  });

  it("says Copy and Open carry only the first 1,000 results of a capped query", async () => {
    const many = `[${Array.from({ length: 1500 }, (_, i) => i).join(",")}]`;
    const { user, store } = await queried("$[*]", many);
    await waitFor(() => expect(count().textContent).toBe("1 of 1,000+"));
    await user.click(details().getByRole("button", { name: "Copy results" }));
    await waitFor(() =>
      expect(details().getByRole("status").textContent).toBe(
        "First 1,000 results copied.",
      ),
    );
    const copied: unknown = JSON.parse(await navigator.clipboard.readText());
    expect(copied).toHaveLength(1000);
    await user.click(
      details().getByRole("button", { name: "Open as new tab" }),
    );
    await waitFor(() => expect(store.getState().docs).toHaveLength(2));
    expect(store.getState().docs[1]!.name).toBe("orders · $[*] (first 1,000)");
  });

  it("shows the count and both actions under the tree in the side panel", async () => {
    setWidth(400);
    await queried("$..price");
    const strip = within(screen.getByRole("region", { name: "Query results" }));
    expect(strip.getByText("3 results")).toBeDefined();
    expect(strip.getByRole("button", { name: "Copy results" })).toBeDefined();
    expect(
      strip.getByRole("button", { name: "Open as new tab" }),
    ).toBeDefined();
  });
});
