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
import { MiB } from "../../platform/types";
import { LEFT, RIGHT } from "./fixtures";
import { fake, renderCompare, spawnFake } from "./test-setup";

/** Check workers started; one starts on a side's first validation. */
const checks = vi.hoisted(() => ({ spawned: 0 }));
vi.mock("./spawn", () => ({
  spawnCompareWorker: () => {
    checks.spawned++;
    return spawnFake();
  },
}));
vi.mock("../../store/compare-spawn", () => ({
  spawnCompareSession: () => spawnFake(),
}));

afterEach(cleanup);

const left = () => within(screen.getByTestId("compare-left"));
const right = () => within(screen.getByTestId("compare-right"));
const runButton = () => screen.getByTestId("compare-run") as HTMLButtonElement;
const statusLine = () =>
  screen.getByText(/^Left |not valid JSON|Nothing loaded/);
const rightBox = () =>
  right().getByLabelText("Right JSON") as HTMLTextAreaElement;

function paste(text: string, files: File[] = []) {
  fireEvent.paste(document.body, {
    clipboardData: { getData: () => text, files },
  });
}

describe("Compare inputs (c1)", () => {
  it("starts with the open document on the left and an empty right side", async () => {
    await renderCompare({ docs: [["orders.json", LEFT]] });
    expect(
      (left().getByLabelText("Left source") as HTMLSelectElement).value,
    ).not.toBe("text");
    expect(
      left().getByRole("option", { name: "orders.json (open tab)" }),
    ).toBeDefined();
    expect(await left().findByText("Valid")).toBeDefined();
    expect(right().getByText(/Nothing leaves this browser\./)).toBeDefined();
    expect(runButton().disabled).toBe(true);
    expect(statusLine().textContent).toBe(
      `Left ${LEFT.length} B · Right empty`,
    );
  });

  it("swaps with an empty right box and back, without refilling the left", async () => {
    const { user } = await renderCompare({ docs: [["orders.json", LEFT]] });
    expect(await left().findByText("Valid")).toBeDefined();
    const swap = screen.getByRole("button", { name: "Swap sides" });
    await user.click(swap);
    expect(
      (right().getByLabelText("Right source") as HTMLSelectElement).value,
    ).not.toBe("text");
    expect(left().getByLabelText("Left JSON")).toBeDefined();
    await user.click(swap);
    expect(
      (left().getByLabelText("Left source") as HTMLSelectElement).value,
    ).not.toBe("text");
    expect(rightBox().value).toBe("");
  });

  it("offers the most recent other tab for the right side", async () => {
    const { user } = await renderCompare({
      docs: [
        ["orders.json", LEFT],
        ["orders-v2.json", RIGHT],
      ],
    });
    await user.click(
      right().getByRole("button", { name: "Use orders-v2.json" }),
    );
    // Copied into the box, to edit there.
    await waitFor(() => expect(rightBox().value).toBe(RIGHT));
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it("takes a paste anywhere on the page as the right side, not as a new tab", async () => {
    const { store } = await renderCompare({ docs: [["orders.json", LEFT]] });
    act(() => paste(RIGHT));
    expect(rightBox().value).toBe(RIGHT);
    expect(store.getState().docs).toHaveLength(1);
    expect(await right().findByText("Valid")).toBeDefined();
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it("opens a paste above 2 MiB as a tab and compares with it", async () => {
    const { store } = await renderCompare({ docs: [["orders.json", LEFT]] });
    const big = `[${"1,".repeat(MiB + 10)}1]`;
    act(() => paste(big));
    expect(store.getState().docs).toHaveLength(2);
    expect(store.getState().compareRight).toMatchObject({ kind: "doc" });
    expect(store.getState().mode).toBe("compare");
  });

  it("opens a file dropped on the right box as a tab, without the shell's drop", async () => {
    const { store } = await renderCompare({ docs: [["orders.json", LEFT]] });
    const file = new File([RIGHT], "orders-v2.json");
    fireEvent.drop(screen.getByTestId("compare-right"), {
      dataTransfer: { files: [file], types: ["Files"] },
    });
    expect(store.getState().docs.map((d) => d.name)).toEqual([
      "orders.json",
      "orders-v2.json",
    ]);
    expect(store.getState().mode).toBe("compare");
    expect(store.getState().compareRight).toMatchObject({ kind: "doc" });
  });
});

describe("Compare inputs, invalid (c4)", () => {
  it("keeps the text and says where the problem is, in Raw's words", async () => {
    const { user } = await renderCompare({ docs: [["orders.json", LEFT]] });
    const broken =
      '{\n  "id": 48213,\n  "status": "refunded"\n  "customer": {}\n}';
    act(() => paste(broken));
    expect(await right().findByText("1 problem")).toBeDefined();
    expect(right().getByText(/^Line 4, column 3: .+\.$/)).toBeDefined();
    expect(statusLine().textContent).toBe("Right side is not valid JSON");
    expect(rightBox().value).toBe(broken);
    expect(runButton().disabled).toBe(true);
    await user.clear(rightBox());
    await user.click(rightBox());
    await user.paste(RIGHT);
    expect(await right().findByText("Valid")).toBeDefined();
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });

  it("shows the problem of an invalid document on the left", async () => {
    await renderCompare({ docs: [["broken.json", '{"a":1,}']] });
    expect(await left().findByText("1 problem")).toBeDefined();
    expect(left().getByText(/^Line 1, column/)).toBeDefined();
  });
});

describe("Compare inputs, running", () => {
  it("compares with Mod+Enter from the right box", async () => {
    const { user, store } = await renderCompare({
      docs: [["orders.json", LEFT]],
    });
    act(() => paste(RIGHT));
    await waitFor(() => expect(runButton().disabled).toBe(false));
    rightBox().focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() =>
      expect(store.getState().compareStatus.kind).toBe("done"),
    );
  });

  it("offers Cancel while running, which returns to the inputs", async () => {
    const { user, store } = await renderCompare({
      docs: [["orders.json", LEFT]],
    });
    act(() => paste(RIGHT));
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fake.hangRun = true;
    await user.click(runButton());
    fake.hangRun = false;
    expect(screen.getByText("Loading left…")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(store.getState().compareStatus.kind).toBe("idle");
    expect(rightBox().value).toBe(RIGHT);
  });

  it("ends the run when a paste replaces the right side", async () => {
    const { user, store } = await renderCompare({
      docs: [["orders.json", LEFT]],
    });
    act(() => paste(RIGHT));
    await waitFor(() => expect(runButton().disabled).toBe(false));
    fake.hangRun = true;
    await user.click(runButton());
    fake.hangRun = false;
    expect(store.getState().compareStatus.kind).toBe("running");
    act(() => paste(LEFT));
    expect(store.getState().compareStatus.kind).toBe("idle");
    expect(rightBox().value).toBe(LEFT);
  });
});

describe("Compare inputs, too large (c5)", () => {
  it("checks the sizes before loading anything and names the limit", async () => {
    const { store } = await renderCompare({
      docs: [
        ["huge.json", "{}"],
        ["huge-v2.json", "{}"],
      ],
    });
    const sized = (mb: number) =>
      Object.defineProperty(new Blob(["{}"]), "size", { value: mb * MiB });
    const [a, b] = store.getState().docs;
    act(() => {
      store.setState({
        docs: [
          { ...a!, source: sized(312) },
          { ...b!, source: sized(309) },
        ],
      });
      store
        .getState()
        .setCompareSide("right", { kind: "doc", docId: b!.id, pointer: "" });
    });
    expect(
      screen.getByText(
        "Compare loads both sides into memory: 312 MB + 309 MB is above the 64 MB limit.",
      ),
    ).toBeDefined();
    expect(screen.getAllByText("Not loaded")).toHaveLength(2);
    expect(statusLine().textContent).toBe("Nothing loaded");
    expect(runButton().disabled).toBe(true);
  });

  /** Left: an open document 8 bytes under the 64 MB limit; right: pasted text. */
  async function nearLimit() {
    const rendered = await renderCompare({ docs: [["big.json", "{}"]] });
    const { store } = rendered;
    const [doc] = store.getState().docs;
    act(() => {
      store.setState({
        docs: [
          {
            ...doc!,
            source: Object.defineProperty(new Blob(["{}"]), "size", {
              value: 64 * MiB - 8,
            }),
          },
        ],
      });
    });
    return rendered;
  }

  it("does not validate pasted text while the sides are above the limit", async () => {
    const { store } = await nearLimit();
    const before = checks.spawned;
    act(() =>
      store
        .getState()
        .setCompareSide("right", { kind: "text", text: '{"a":100}' }),
    );
    expect(statusLine().textContent).toBe("Nothing loaded");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(checks.spawned).toBe(before);
  });

  it("keeps the text editable above the limit, so deleting returns below it", async () => {
    const { store } = await nearLimit();
    act(() =>
      store
        .getState()
        .setCompareSide("right", { kind: "text", text: '{"a":0}' }),
    );
    fireEvent.change(rightBox(), { target: { value: '{"a":100}' } });
    expect(statusLine().textContent).toBe("Nothing loaded");
    fireEvent.change(rightBox(), { target: { value: '{"a":1}' } });
    expect(statusLine().textContent).not.toBe("Nothing loaded");
    await waitFor(() => expect(runButton().disabled).toBe(false));
  });
});

describe("Compare inputs with nothing open", () => {
  it("shows both boxes, each with Open file and Try a sample", async () => {
    await renderCompare({ docs: [] });
    expect(screen.queryByText("Drop a file to start")).toBeNull();
    for (const box of [left(), right()]) {
      expect(box.getByRole("button", { name: "Open file…" })).toBeDefined();
      expect(box.getByRole("button", { name: "Try a sample" })).toBeDefined();
      expect(box.getByRole("option", { name: "Open file…" })).toBeDefined();
    }
    expect(runButton().disabled).toBe(true);
  });

  it("fills each side from its own sample, then compares", async () => {
    const { user } = await renderCompare({ docs: [] });
    await user.click(left().getByRole("button", { name: "Try a sample" }));
    await user.click(right().getByRole("button", { name: "Try a sample" }));
    expect(
      (left().getByLabelText("Left JSON") as HTMLTextAreaElement).value,
    ).toContain('"status": "paid"');
    expect(rightBox().value).toContain('"status": "refunded"');
    await waitFor(() => expect(runButton().disabled).toBe(false));
    await user.click(runButton());
    expect(await screen.findByText(/refunded/)).toBeDefined();
  });

  it("puts a page paste on the empty left side first, then the right", async () => {
    const { store } = await renderCompare({ docs: [] });
    act(() => paste(LEFT));
    expect(store.getState().compareLeft).toEqual({ kind: "text", text: LEFT });
    act(() => paste(RIGHT));
    expect(store.getState().compareRight).toEqual({
      kind: "text",
      text: RIGHT,
    });
  });

  it("opens a file dropped on the left box as the left side", async () => {
    const { store } = await renderCompare({ docs: [] });
    const file = new File([LEFT], "before.json", { type: "application/json" });
    fireEvent.drop(screen.getByTestId("compare-left"), {
      dataTransfer: { files: [file], types: ["Files"] },
    });
    const side = store.getState().compareLeft;
    expect(side.kind).toBe("doc");
    const doc = store
      .getState()
      .docs.find((d) => side.kind === "doc" && d.id === side.docId);
    expect(doc?.name).toBe("before.json");
  });

  it("names each box, so the two Open file buttons can be told apart", async () => {
    await renderCompare({ docs: [] });
    expect(screen.getByRole("group", { name: "Left" })).toBeDefined();
    expect(screen.getByRole("group", { name: "Right" })).toBeDefined();
  });

  it("opens a file dropped beside the boxes as the empty left side", async () => {
    const { store } = await renderCompare({ docs: [] });
    const file = new File([LEFT], "before.json", { type: "application/json" });
    fireEvent.drop(screen.getByTestId("compare-run"), {
      dataTransfer: { files: [file], types: ["Files"] },
    });
    expect(store.getState().mode).toBe("compare");
    expect(store.getState().compareLeft.kind).toBe("doc");
  });

  it("empties a side whose document closes with nothing else open", async () => {
    const { store } = await renderCompare({ docs: [["orders.json", LEFT]] });
    await left().findByText("Valid");
    const [doc] = store.getState().docs;
    act(() => store.getState().closeDocument(doc!.id));
    await waitFor(() =>
      expect(store.getState().compareLeft).toEqual({ kind: "text", text: "" }),
    );
    expect(left().getByRole("button", { name: "Try a sample" })).toBeDefined();
  });

  it("copies the open document into the left box when Compare opens", async () => {
    const { store } = await renderCompare({
      docs: [["orders.json", LEFT]],
      linkLeft: false,
    });
    await waitFor(() =>
      expect(store.getState().compareLeft).toEqual({
        kind: "text",
        text: LEFT,
      }),
    );
    expect(
      (left().getByLabelText("Left JSON") as HTMLTextAreaElement).value,
    ).toBe(LEFT);
  });

  it("copies a tab picked in the source menu, and links one above 2 MiB", async () => {
    const { store } = await renderCompare({
      docs: [
        ["orders.json", LEFT],
        ["huge.json", RIGHT],
      ],
    });
    const [, huge] = store.getState().docs;
    const select = right().getByLabelText("Right source");
    fireEvent.change(select, { target: { value: huge!.id } });
    await waitFor(() => expect(rightBox().value).toBe(RIGHT));
    act(() => {
      store.setState({
        docs: store.getState().docs.map((d) =>
          d.id === huge!.id
            ? {
                ...d,
                source: Object.defineProperty(new Blob([RIGHT]), "size", {
                  value: 3 * MiB,
                }),
              }
            : d,
        ),
      });
    });
    fireEvent.change(right().getByLabelText("Right source"), {
      target: { value: huge!.id },
    });
    expect(store.getState().compareRight).toEqual({
      kind: "doc",
      docId: huge!.id,
      pointer: "",
    });
  });

  it("treats a left box of only whitespace as empty for a page paste", async () => {
    const { store } = await renderCompare({ docs: [] });
    act(() =>
      store.getState().setCompareSide("left", { kind: "text", text: " \n" }),
    );
    act(() => paste(LEFT));
    expect(store.getState().compareLeft).toEqual({ kind: "text", text: LEFT });
  });

  it("does not suggest the tab the left side was copied from", async () => {
    await renderCompare({ docs: [["orders.json", LEFT]], linkLeft: false });
    await waitFor(() =>
      expect(
        (left().getByLabelText("Left JSON") as HTMLTextAreaElement).value,
      ).toBe(LEFT),
    );
    expect(
      right().queryByRole("button", { name: "Use orders.json" }),
    ).toBeNull();
  });

  it("keeps a one-record JSONL tab linked, so it is not read as JSON", async () => {
    const { store } = await renderCompare({
      docs: [["events.jsonl", '{"a":1}\n']],
      linkLeft: false,
    });
    const [doc] = store.getState().docs;
    await waitFor(() =>
      expect(store.getState().compareLeft).toEqual({
        kind: "doc",
        docId: doc!.id,
        pointer: "",
      }),
    );
  });
});
