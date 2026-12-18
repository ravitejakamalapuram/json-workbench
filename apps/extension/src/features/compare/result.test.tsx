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
import { createPagerHandlers } from "../../app/ui/pager/pager-ops";
import { fakeWorker } from "../../testing/fake-worker";
import { LEFT, RIGHT } from "./fixtures";
import { fake, renderCompare, spawnFake } from "./test-setup";
import { compareView, INITIAL } from "./view-state";
import { compareActions } from "./index";

vi.mock("./spawn", () => ({ spawnCompareWorker: () => spawnFake() }));
vi.mock("../../store/compare-spawn", () => ({
  spawnCompareSession: () => spawnFake(),
}));
// The details show each value in the shared pager rows.
vi.mock("../../app/ui/pager/pager-spawn", () => ({
  spawnPagerWorker: () => fakeWorker(createPagerHandlers()),
}));

afterEach(() => {
  cleanup();
  compareView.setState(INITIAL);
});

async function compared(
  left = LEFT,
  right = RIGHT,
  width: number | null = 1000,
) {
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
    expect(await details().findByText('"paid"')).toBeDefined();
    expect(await details().findByText('"refunded"')).toBeDefined();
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

  it("counts every press of Alt+Down made before the worker answers", async () => {
    await compared();
    const status = await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    await waitFor(() => expect(document.activeElement).toBe(status));
    // Three presses in a row, as a held key repeats: none waits for the
    // worker's answer to the one before.
    act(() => {
      for (let press = 0; press < 3; press += 1)
        fireEvent.keyDown(document.activeElement ?? document.body, {
          key: "ArrowDown",
          code: "ArrowDown",
          altKey: true,
        });
    });
    await waitFor(() => expect(announce().textContent).toBe("Change 4 of 5"));
    expect(await within(summary()).findByText("Change 4 of 5")).toBeDefined();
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
    // Focus alone, so only Enter can open it.
    act(() => fold.focus());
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
      // Over the inputs, which stay editable; a change clears the note.
      const box = within(screen.getByTestId("compare-right")).getByLabelText(
        "Right JSON",
      );
      await user.type(box, " ");
      expect(store.getState().compareStatus.kind).toBe("idle");
      expect(
        screen.queryByText("The two documents have the same 3 values."),
      ).toBeNull();
    },
  );
});

describe("Compare result, identical (c3), linked tab", () => {
  it("clears the note when a linked tab is edited since the run", async () => {
    const { store } = await compared('{"a":1}', '{"a":1}');
    await screen.findByText("The two documents have the same 2 values.");
    const [doc] = store.getState().docs;
    act(() => store.getState().editDocument(doc!.id, '{"a":2}'));
    await waitFor(() =>
      expect(store.getState().compareStatus.kind).toBe("idle"),
    );
  });
});

describe("Compare result, identical (c3), keys", () => {
  it("clears the note with Escape or the palette action", async () => {
    const { user, store } = await compared('{"a":1}', '{"a":1}');
    await screen.findByText("The two documents have the same 2 values.");
    await user.keyboard("{Escape}");
    expect(store.getState().compareStatus.kind).toBe("idle");
    await act(() => store.getState().runCompare());
    await screen.findByText("The two documents have the same 2 values.");
    const action = compareActions.find((a) => a.id === "compare.editInputs")!;
    const ctx = { state: store.getState(), doc: undefined, node: undefined };
    expect(action.when?.(ctx)).toBe(true);
    await act(() => action.run?.(ctx));
    expect(store.getState().compareStatus.kind).toBe("idle");
  });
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
    // No column heads here, so the status line names the sides.
    expect(screen.getByText("orders.json ↔ Pasted text")).toBeDefined();
  });
});

describe("Compare result, side panel (c6), cards", () => {
  it("names both types on a card whose values read the same", async () => {
    await compared('{"a":"79"}', '{"a":79}', 400);
    expect(
      await screen.findByRole("listitem", {
        name: "changed, $.a, 79 to 79, string to number",
      }),
    ).toBeDefined();
  });

  it("counts every arrow press on the cards made before the worker answers", async () => {
    await compared(LEFT, RIGHT, 400);
    const cards = await screen.findByTestId("compare-cards");
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "changed, $.status, paid to refunded",
      ),
    );
    act(() => {
      for (let press = 0; press < 3; press += 1)
        fireEvent.keyDown(cards, { key: "ArrowDown", code: "ArrowDown" });
    });
    await waitFor(() =>
      expect(within(summary()).getByText("4 of 5")).toBeDefined(),
    );
  });

  it("focuses a card reached with End once its page arrives", async () => {
    const members = (value: (i: number) => number) =>
      `{${Array.from({ length: 300 }, (_, i) => `"k${i}":${value(i)}`).join(",")}}`;
    await compared(
      members((i) => i),
      members((i) => i + 1_000),
      400,
    );
    const cards = await screen.findByTestId("compare-cards");
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "changed, $.k0, 0 to 1000",
      ),
    );
    fireEvent.keyDown(cards, { key: "End", code: "End" });
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "changed, $.k299, 299 to 1299",
      ),
    );
  });
});

/** 2,000 members, three of them changed: k0005, k1000 and k1990. */
function wide(): [string, string] {
  const members = (changed: boolean) =>
    Array.from({ length: 2_000 }, (_, i) => {
      const key = `k${String(i).padStart(4, "0")}`;
      const edited = changed && [5, 1_000, 1_990].includes(i);
      return `"${key}":${edited ? 1 : i}`;
    }).join(",");
  return [`{${members(false)}}`, `{${members(true)}}`];
}

const list = () => screen.getByTestId("compare-rows");
const vlist = () => list().querySelector<HTMLElement>(".vlist")!;

describe("Compare result, focus and keys", () => {
  it("starts on the first change when Compare's box is measured, not given", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
    try {
      await compared(LEFT, RIGHT, null);
      await waitFor(() =>
        expect(within(summary()).getByText("Change 1 of 5")).toBeDefined(),
      );
      expect(await details().findByText("$.status")).toBeDefined();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("takes focus on the first change, so Escape works without a click", async () => {
    const { user, store } = await compared();
    const status = await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    await waitFor(() => expect(document.activeElement).toBe(status));
    await user.keyboard("{Escape}");
    expect(store.getState().compareStatus.kind).toBe("idle");
    // Back on the inputs, focus is on the right box, not lost.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("Right JSON")),
    );
  });

  it("goes back with Escape from the result bar too", async () => {
    const { user, store } = await compared();
    await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    within(summary()).getByRole("button", { name: "Only changes" }).focus();
    await user.keyboard("{Escape}");
    expect(store.getState().compareStatus.kind).toBe("idle");
  });

  it("cancels a run in flight with Escape", async () => {
    const { user, store } = await renderCompare({
      docs: [["orders.json", LEFT]],
    });
    act(() =>
      store.getState().setCompareSide("right", { kind: "text", text: RIGHT }),
    );
    const run = screen.getByTestId("compare-run") as HTMLButtonElement;
    await waitFor(() => expect(run.disabled).toBe(false));
    fake.hangRun = true;
    await user.click(run);
    fake.hangRun = false;
    await screen.findByText("Loading left…");
    // The Compare button became Cancel, which takes the focus it had.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Cancel" }),
      ),
    );
    await user.keyboard("{Escape}");
    expect(store.getState().compareStatus.kind).toBe("idle");
  });

  it("scrolls the active change in when Only changes turns off", async () => {
    const [left, right] = wide();
    const { user } = await compared(left, right);
    const second = await screen.findByRole("treeitem", {
      name: "changed, k1000, 1000 to 1",
    });
    await user.click(second);
    await waitFor(() =>
      expect(within(summary()).getByText("Change 2 of 3")).toBeDefined(),
    );
    await user.click(
      within(summary()).getByRole("button", { name: "Only changes" }),
    );
    await waitFor(() =>
      expect(
        rowNamed("changed, k1000, 1000 to 1").hasAttribute("data-active"),
      ).toBe(true),
    );
    expect(within(summary()).getByText("Change 2 of 3")).toBeDefined();
    // The chip keeps focus: turning Only changes off is not a step.
    expect(document.activeElement?.textContent).toContain("Only changes");
  });

  it("keeps a tab stop and the keys when the active row scrolls away", async () => {
    const [left, right] = wide();
    const { user, store } = await compared(left, right);
    await screen.findByRole("treeitem", { name: "changed, k0005, 5 to 1" });
    fireEvent.keyDown(window, { key: "ø", code: "KeyO", altKey: true });
    await screen.findByRole("treeitem", { name: "unchanged, k0000, 0" });
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "changed, k1990, 1990 to 1",
      ),
    );
    act(() => {
      vlist().scrollTop = 0;
      fireEvent.scroll(vlist());
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("treeitem", { name: "changed, k1990, 1990 to 1" }),
      ).toBeNull(),
    );
    expect(
      list().querySelectorAll('[role="treeitem"][tabindex="0"]'),
    ).toHaveLength(1);
    expect(list().contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    expect(store.getState().compareStatus.kind).toBe("idle");
  });

  it("moves on from the stand-in tab stop once it takes focus", async () => {
    const [left, right] = wide();
    const { user } = await compared(left, right);
    await screen.findByRole("treeitem", { name: "changed, k0005, 5 to 1" });
    fireEvent.keyDown(window, { key: "ø", code: "KeyO", altKey: true });
    await screen.findByRole("treeitem", { name: "unchanged, k0000, 0" });
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}{Alt>}{ArrowDown}{/Alt}");
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("aria-label")).toBe(
        "changed, k1990, 1990 to 1",
      ),
    );
    act(() => {
      vlist().scrollTop = 0;
      fireEvent.scroll(vlist());
    });
    const stop = await waitFor(() => {
      const found = list().querySelector<HTMLElement>(
        '[role="treeitem"][tabindex="0"]',
      );
      expect(found?.getAttribute("aria-label")).not.toBe(
        "changed, k1990, 1990 to 1",
      );
      return found!;
    });
    const name = stop.getAttribute("aria-label")!;
    const items = [...list().querySelectorAll('[role="treeitem"]')];
    const next = items[items.indexOf(stop) + 1]?.getAttribute("aria-label");
    expect(next).toBeTruthy();
    act(() => stop.focus());
    await user.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(rowNamed(next!).getAttribute("aria-selected")).toBe("true"),
    );
    expect(rowNamed(name).getAttribute("aria-selected")).toBe("false");
  });

  it("names the two documents over the columns", async () => {
    await compared();
    await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    expect(
      screen.getByRole("tree", {
        name: "Differences, orders.json on the left, Pasted text on the right",
      }),
    ).toBeDefined();
    const header = list().querySelector(".vlist-header");
    expect(header?.textContent).toBe("orders.jsonPasted text");
  });

  it("shows a banner when a compared document changed since, and compares again", async () => {
    const { user, store } = await compared();
    await screen.findByRole("treeitem", {
      name: "changed, status, paid to refunded",
    });
    const doc = store.getState().docs[0]!;
    act(() => store.getState().editDocument(doc.id, RIGHT));
    await waitFor(() =>
      expect(store.getState().docs[0]!.status.kind).toBe("ready"),
    );
    const banner = await screen.findByText(
      "orders.json changed since this comparison.",
    );
    expect(banner).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Compare again" }));
    await waitFor(() =>
      expect(within(summary()).getByText("No differences")).toBeDefined(),
    );
  });
});
