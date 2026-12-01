// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEFT, RIGHT } from "./fixtures";
import { renderCompare, spawnFake } from "./test-setup";
import { compareView, INITIAL } from "./view-state";

vi.mock("./spawn", () => ({ spawnCompareWorker: () => spawnFake() }));
vi.mock("../../store/compare-spawn", () => ({
  spawnCompareSession: () => spawnFake(),
}));

afterEach(() => {
  cleanup();
  compareView.setState(INITIAL);
});

async function compared(left = LEFT, right = RIGHT, width = 1000) {
  const app = await renderCompare({ docs: [["orders.json", left]], width });
  act(() =>
    app.store.getState().setCompareSide("right", { kind: "text", text: right }),
  );
  await act(() => app.store.getState().runCompare());
  return app;
}

const summary = () => screen.getByTestId("compare-summary");
const details = () => within(screen.getByTestId("compare-details"));
const rowNamed = (name: string) => screen.getByRole("treeitem", { name });
const announce = () => screen.getByTestId("compare-announce");

describe("Compare result, side by side (c2)", () => {
  it("shows the counts with marks and words, Only changes on, and the first change", async () => {
    await compared();
    const pills = within(summary())
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(pills).toEqual(["~ 3 changed", "+ 1 added", "− 1 removed"]);
    expect(
      within(summary())
        .getByRole("button", { name: "Only changes" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(await within(summary()).findByText("Change 1 of 5")).toBeDefined();
    const status = await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    expect(status.getAttribute("aria-selected")).toBe("true");
    expect(await details().findByText("$.status")).toBeDefined();
    expect(details().getByText('"paid"')).toBeDefined();
    expect(details().getByText('"refunded"')).toBeDefined();
    expect(
      screen.getByText(
        "5 changes · key order ignored · array items matched in order",
      ),
    ).toBeDefined();
  });

  it("draws the side that has nothing as a hatched gap, with no text", async () => {
    await compared();
    const removed = await screen.findByRole("treeitem", {
      name: "removed, tier, null",
    });
    const [, gap] = removed.querySelectorAll(".compare-cell");
    expect(gap?.hasAttribute("data-gap")).toBe(true);
    expect(gap?.textContent).toBe("");
    expect(rowNamed("added, item 3, object with 3 members")).toBeDefined();
    expect(rowNamed("1 unchanged: id").getAttribute("aria-expanded")).toBe(
      "false",
    );
    // Marks are drawn but not read.
    expect(
      removed.querySelector(".compare-mark")?.getAttribute("aria-hidden"),
    ).toBe("true");
  });

  it("steps with Alt+Down and Alt+Up, announcing the position, and stops at the ends", async () => {
    const { user } = await compared();
    await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    await waitFor(() =>
      expect(within(summary()).getByText("Change 1 of 5")).toBeDefined(),
    );
    const previous = within(summary()).getByRole("button", {
      name: "Previous change",
    }) as HTMLButtonElement;
    expect(previous.disabled).toBe(true);
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() => expect(announce().textContent).toBe("Change 2 of 5"));
    const email = rowNamed(
      "changed, email, ada@example.com to ada@lovelace.dev",
    );
    await waitFor(() => expect(document.activeElement).toBe(email));
    expect(await details().findByText("$.customer.email")).toBeDefined();
    await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
    await waitFor(() => expect(announce().textContent).toBe("Change 1 of 5"));
  });

  it("turns Only changes off and on with Alt+O, read from the key code as on macOS", async () => {
    await compared();
    await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    fireEvent.keyDown(window, { key: "ø", code: "KeyO", altKey: true });
    await waitFor(() =>
      expect(
        screen.getByRole("treeitem", { name: "unchanged, id, 48213" }),
      ).toBeDefined(),
    );
    expect(screen.queryByRole("treeitem", { name: /unchanged:/ })).toBeNull();
    fireEvent.keyDown(window, { key: "ø", code: "KeyO", altKey: true });
    await waitFor(() => expect(rowNamed("1 unchanged: id")).toBeDefined());
  });

  it("opens a fold with Enter, closes it with Left, and keeps focus on the header", async () => {
    const { user } = await compared();
    const fold = await screen.findByRole("treeitem", {
      name: "1 unchanged: id",
    });
    await user.click(fold);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(rowNamed("unchanged, id, 48213")).toBeDefined());
    expect(rowNamed("1 unchanged: id").getAttribute("aria-expanded")).toBe(
      "true",
    );
    await user.keyboard("{ArrowLeft}");
    await waitFor(() =>
      expect(
        screen.queryByRole("treeitem", { name: "unchanged, id, 48213" }),
      ).toBeNull(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(rowNamed("1 unchanged: id")),
    );
  });

  it("goes back to the inputs with Escape, keeping both sides", async () => {
    const { user, store } = await compared();
    const status = await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    await user.click(status);
    await user.keyboard("{Escape}");
    expect(store.getState().compareStatus.kind).toBe("idle");
    expect(
      (screen.getByLabelText("Right JSON") as HTMLTextAreaElement).value,
    ).toBe(RIGHT);
  });

  it("copies the path, either value and the patch; Copy left is off for an added value", async () => {
    const { user } = await compared();
    await details().findByText("$.status");
    await user.click(details().getByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe("$.status");
    await user.click(details().getByRole("button", { name: "Copy right" }));
    expect(await navigator.clipboard.readText()).toBe('"refunded"');
    await user.click(
      within(summary()).getByRole("button", { name: "Copy as JSON Patch" }),
    );
    await waitFor(() =>
      expect(announce().textContent).toBe("JSON Patch copied."),
    );
    expect(await navigator.clipboard.readText()).toContain('"op": "replace"');
    await user.click(rowNamed("added, item 3, object with 3 members"));
    await waitFor(() =>
      expect(details().getByText("$.items[3]")).toBeDefined(),
    );
    expect(
      (
        details().getByRole("button", {
          name: "Copy left",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("says why 79.0 against 79 counts", async () => {
    const { user } = await compared();
    await user.click(
      await screen.findByRole("treeitem", {
        name: "changed, price, 79.0 to 79",
      }),
    );
    expect(
      await details().findByText(
        "79.0 vs 79 counts as a change: the text differs, and numbers keep their exact text.",
      ),
    ).toBeDefined();
  });

  it("swaps and compares again, exchanging added and removed", async () => {
    const { user } = await compared();
    await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    await user.click(within(summary()).getByRole("button", { name: "Swap" }));
    expect(
      await screen.findByRole("treeitem", {
        name: "changed, status, refunded to paid",
      }),
    ).toBeDefined();
    expect(rowNamed("added, tier, null")).toBeDefined();
  });

  it("renders a value that looks like markup as text", async () => {
    await compared('{"a":"x"}', '{"a":"<img src=x onerror=alert(1)>"}');
    const row = await screen.findByRole("treeitem", {
      name: /^changed, a, x to/,
    });
    expect(row.querySelector("img")).toBeNull();
    expect(row.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("Compare result, identical (c3)", () => {
  it.each([
    [
      '{"a":1,"b":2}',
      '{"a":1,"b":2}',
      "The two texts are the same, byte for byte.",
    ],
    [
      '{"a":1,"b":2}',
      '{"b":2,"a":1}',
      "Key order and formatting differ, and those never count as changes.",
    ],
    [
      '{"a":1,"b":2}',
      '{ "a": 1, "b": 2 }',
      "Formatting differs (whitespace or escapes), and that never counts as a change.",
    ],
  ])(
    "says what was compared and why %s and %s read the same",
    async (left, right, why) => {
      const { user, store } = await compared(left, right);
      expect(
        await screen.findByText("The two documents have the same 3 values."),
      ).toBeDefined();
      expect(screen.getByText(why)).toBeDefined();
      expect(screen.getByText("0 changes")).toBeDefined();
      await user.click(
        screen.getAllByRole("button", { name: "Edit inputs" })[0]!,
      );
      expect(store.getState().compareStatus.kind).toBe("idle");
    },
  );
});

describe("Compare result, side panel (c6)", () => {
  it("lists one card per change under 720 px, with the same keys", async () => {
    const { user } = await compared(LEFT, RIGHT, 400);
    const cards = await screen.findByTestId("compare-cards");
    await waitFor(() =>
      expect(
        within(cards)
          .getAllByRole("listitem")
          .map((item) => item.getAttribute("aria-label")),
      ).toEqual([
        "changed, $.status, paid to refunded",
        "changed, $.customer.email, ada@example.com to ada@lovelace.dev",
        "removed, $.customer.tier, null",
        "changed, $.items[0].price, 79.0 to 79",
        'added, $.items[3], {"sku":"GC-010","price":25,"qty":1}',
      ]),
    );
    expect(
      within(summary())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["~3 changed", "+1 added", "−1 removed"]);
    expect(
      within(summary()).queryByRole("button", { name: "Only changes" }),
    ).toBeNull();
    await waitFor(() =>
      expect(within(summary()).getByText("1 of 5")).toBeDefined(),
    );
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() =>
      expect(within(summary()).getByText("2 of 5")).toBeDefined(),
    );
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "changed, $.customer.email, ada@example.com to ada@lovelace.dev",
      ),
    );
    expect(details().getByRole("button", { name: "Copy left" })).toBeDefined();
  });
});
