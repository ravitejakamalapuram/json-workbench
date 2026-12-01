// @vitest-environment happy-dom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooLargeError } from "../../platform/types";
import { fakeWorker } from "../../testing/fake-worker";
import { hasMatches } from "../../views/tree/search";
import { queryHandlers, type QueryOps } from "./query-ops";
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

vi.mock("./spawn", () => ({ spawnQueryWorker: vi.fn() }));

beforeEach(() => {
  vi.mocked(spawnQueryWorker).mockClear();
  vi.mocked(spawnQueryWorker).mockImplementation(() =>
    fakeWorker(queryHandlers),
  );
});
afterEach(cleanup);

const rows = () =>
  screen.getAllByTestId("tree-row").map((row) => row.dataset.pointer);

describe("JSONPath states", () => {
  it("checks the query as it is typed and points at the column that is wrong, without running it", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    await user.click(dollar());
    await user.type(search(), literal("$.items[?@.price >]"));
    await waitFor(() => expect(count().textContent).toMatch(/^Invalid/));
    // The count is the live region, so the reason is spoken there too.
    expect(count().textContent).toBe(
      "Invalid; JSONPath: expected a value after '>' at column 19.",
    );
    expect(search().getAttribute("aria-invalid")).toBe("true");
    const banner = screen.getByTestId("query-banner");
    expect(banner.textContent).toContain(
      "JSONPath: expected a value after '>' at column 19.",
    );
    expect(screen.getByTestId("query-caret").textContent).toBe(
      `$.items[?@.price >]\n${" ".repeat(18)}^`,
    );
    expect(banner.textContent).toContain("Example: $.items[?@.price > 10]");
    expect(search().getAttribute("aria-describedby")).toBe(banner.id);
    expect(spawnQueryWorker).not.toHaveBeenCalled();
    expect(selected(store)).toBeUndefined();
  });

  it("keeps the last valid query's hits while the text does not parse, and does not step", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    await user.click(dollar());
    await user.type(search(), "$..price");
    await waitFor(() => expect(count().textContent).toBe("1 of 3"));
    await waitFor(() => expect(selected(store)).toBe("/items/0/price"));
    await user.type(search(), " x");
    await waitFor(() => expect(count().textContent).toMatch(/^Invalid/));
    expect(hasMatches()).toBe(true);
    await user.keyboard("{Enter}");
    await run("tree.nextMatch");
    // Going to a hit is asynchronous; give a step the time it would take.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(selected(store)).toBe("/items/0/price");
  });

  it("counts the error column from the start of the box, leading spaces included", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await user.type(search(), "  $.a b");
    await waitFor(() =>
      expect(screen.getByTestId("query-banner").textContent).toContain(
        "unexpected 'b' at column 7.",
      ),
    );
    expect(screen.getByTestId("query-caret").textContent).toBe(
      `  $.a b\n${" ".repeat(6)}^`,
    );
  });

  it("moves the error column when a hint follows it", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await user.type(search(), "  $.content-type");
    await waitFor(() =>
      expect(screen.getByTestId("query-banner").textContent).toContain(
        "'-' at column 12. A name with a hyphen",
      ),
    );
  });

  it("says nothing matches and keeps the whole tree when Only matches has nothing to show", async () => {
    const user = userEvent.setup();
    await showTree();
    await run("tree.onlyMatches");
    await user.click(dollar());
    await user.type(search(), literal("$.items[?@.price > 500]"));
    await waitFor(() => expect(count().textContent).toBe("No matches"));
    expect(screen.getByTestId("query-banner").textContent).toBe(
      "Nothing matches $.items[?@.price > 500].Showing the whole document.",
    );
    expect(rows()).toContain("/status");
  });

  it("says the file is over the memory limit before trying, and what still works", async () => {
    const user = userEvent.setup();
    const { store } = await showTree();
    // 8 KB passed for 64 MB: the document is too large for this limit.
    vi.spyOn(Blob.prototype, "size", "get").mockReturnValue(312 * 1024 ** 2);
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toMatch(/^Too large/));
    vi.restoreAllMocks();
    expect(count().textContent).toBe(
      "Too large; JSONPath runs on files up to 64 MB, and this one is 312 MB.",
    );
    expect(screen.getByTestId("query-banner").textContent).toBe(
      "JSONPath runs on files up to 64 MB, and this one is 312 MB." +
        "Raise the limit in Settings › Memory limit (up to 128 MB), or turn off $ to use text search, which streams and works at any size.",
    );
    expect(spawnQueryWorker).not.toHaveBeenCalled();
    expect(store.getState().materializeLimitMb).toBe(64);
  });

  it("gives the worker's reason when a file under the size limit holds too many values", async () => {
    const user = userEvent.setup();
    await showTree();
    const reason =
      "This document has about 9,000,000 values, more than the 6,710,886 that fit in memory under the 64 MB limit.";
    vi.mocked(spawnQueryWorker).mockImplementation(() =>
      fakeWorker<QueryOps>({
        ...queryHandlers,
        query: () => Promise.reject(new TooLargeError(reason)),
      }),
    );
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toMatch(/^Too large/));
    const banner = screen.getByTestId("query-banner").textContent;
    expect(banner).toContain(`JSONPath: t${reason.slice(1)}`);
    expect(banner).not.toContain("and this one is");
  });

  it("stops a running query with Escape", async () => {
    const user = userEvent.setup();
    await showTree();
    let terminated = false;
    vi.mocked(spawnQueryWorker).mockImplementation(() => {
      const worker = fakeWorker<QueryOps>({
        ...queryHandlers,
        query: () => new Promise<never>(() => {}),
      });
      worker.terminate = () => void (terminated = true);
      return worker;
    });
    await user.click(dollar());
    await user.type(search(), "$.id");
    await waitFor(() => expect(count().textContent).toBe("Searching…"));
    await user.keyboard("{Escape}");
    expect(terminated).toBe(true);
    expect(count().textContent).toBe("Stopped");
  });
});

describe("JSONPath examples", () => {
  const options = () =>
    screen.getAllByRole("option").map((option) => option.textContent);

  it("offers four examples from the document's own keys when $ turns on with an empty box", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await waitFor(() =>
      expect(options()).toEqual([
        "$.items[*].skuevery sku",
        "$..priceprice at any depth",
        "$.items[?@.price > 1]filter items",
        "$.customer.emailone value",
      ]),
    );
    expect(search().getAttribute("aria-expanded")).toBe("true");
  });

  it("fills one in with the arrows and Enter, and runs it", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await screen.findByRole("listbox");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(search().getAttribute("aria-activedescendant")).toBe(
      screen.getAllByRole("option")[1]!.id,
    );
    expect(
      screen.getAllByRole("option")[1]!.getAttribute("aria-selected"),
    ).toBe("true");
    await user.keyboard("{Enter}");
    expect((search() as HTMLInputElement).value).toBe("$..price");
    expect(screen.queryByRole("listbox")).toBeNull();
    await waitFor(() => expect(count().textContent).toBe("1 of 3"));
  });

  it("closes the examples with Escape before anything else", async () => {
    const user = userEvent.setup();
    await showTree();
    await user.click(dollar());
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByTestId("tree-search")).toBeDefined();
  });

  it("gives no member example under a top-level array of objects", async () => {
    const user = userEvent.setup();
    await showTree('[{"sku":"A","price":2}]');
    await user.click(dollar());
    await waitFor(() =>
      expect(options()).toEqual([
        "$[*].skuevery sku",
        "$..priceprice at any depth",
        "$[?@.price > 1]filter items",
        "$[0]the first item",
      ]),
    );
  });

  it("falls back to general examples for a document without named members", async () => {
    const user = userEvent.setup();
    await showTree("[1,2,3]");
    await user.click(dollar());
    await waitFor(() =>
      expect(options()).toEqual([
        "$[0]the first item",
        "$[-1]the last item",
        "$.*every top-level value",
        "$..*every value",
      ]),
    );
    act(() => undefined);
  });
});
