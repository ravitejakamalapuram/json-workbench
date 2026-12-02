// @vitest-environment happy-dom
// Regression: an opened document in a Compare box was its first 12 lines
// (from the first 4 KB) with no scrollbar and nothing saying the rest was
// missing. The box now shows the whole document in the shared pager rows.
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPagerHandlers } from "../../app/ui/pager/pager-ops";
import { spawnPagerWorker } from "../../app/ui/pager/pager-spawn";
import { fakeWorker } from "../../testing/fake-worker";
import { renderCompare, spawnFake } from "./test-setup";

vi.mock("./spawn", () => ({ spawnCompareWorker: () => spawnFake() }));
vi.mock("../../store/compare-spawn", () => ({
  spawnCompareSession: () => spawnFake(),
}));
vi.mock("../../app/ui/pager/pager-spawn", () => ({
  spawnPagerWorker: vi.fn(),
}));

/** Rows of 64 bytes, so a long string needs several. */
const ROW_BYTES = 64;
beforeEach(() => {
  vi.mocked(spawnPagerWorker).mockImplementation(() =>
    fakeWorker(createPagerHandlers({ rowBytes: ROW_BYTES })),
  );
});
afterEach(cleanup);

const LINES = 400;
const LONG = "x".repeat(200);
/** 400 lines; line 2 holds a 200-character string, as a long "bio" does. */
const big =
  [
    "[",
    `  {"bio": "${LONG}"},`,
    ...Array.from({ length: LINES - 3 }, (_, at) => `  {"n": ${at + 3}},`),
    `  {"n": "last"}`,
  ].join("\n") + "\n]";

const box = () => within(screen.getByTestId("compare-left"));
const text = () => box().getByRole("list", { name: "Left document text" });
const rowTexts = () =>
  box()
    .getAllByTestId("pager-row")
    .map((row) => row.querySelector(".pager-text")?.textContent ?? "");

describe("an opened document in a Compare box", () => {
  it("is all there: the list scrolls to the last line", async () => {
    await renderCompare({ docs: [["big.json", big]] });
    expect(await box().findByText('{"n": 3},')).toBeDefined();
    // Not 12 lines: the list counts every row of the document.
    const list = text();
    const spacer = list.querySelector(".vlist-body") as HTMLElement;
    await vi.waitFor(() =>
      expect(parseFloat(spacer.style.height)).toBeGreaterThan(LINES * 28),
    );
    act(() => {
      list.scrollTop = parseFloat(spacer.style.height);
      fireEvent.scroll(list);
    });
    expect(await box().findByText('{"n": "last"}')).toBeDefined();
    expect(await box().findByText("]")).toBeDefined();
  });

  it("breaks a long line into rows instead of cutting it off", async () => {
    await renderCompare({ docs: [["big.json", big]] });
    await box().findByText('{"n": 3},');
    const pieces = rowTexts().filter((row) => row.includes("x"));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join("")).toBe(`  {"bio": "${LONG}"},`);
  });

  it("is one tab stop that the keyboard scrolls, so focus never sits on a row that unmounts", async () => {
    await renderCompare({ docs: [["big.json", big]] });
    await box().findByText('{"n": 3},');
    expect(text().tabIndex).toBe(0);
    for (const row of box().getAllByTestId("pager-row"))
      expect(row.hasAttribute("tabindex")).toBe(false);
  });

  it("shows the new document's lines when the box switches to another", async () => {
    const { store } = await renderCompare({
      docs: [
        ["big.json", big],
        ["small.json", '{"only": "small"}'],
      ],
    });
    await box().findByText('{"n": 3},');
    const small = store.getState().docs.find((d) => d.name === "small.json")!;
    act(() =>
      store
        .getState()
        .setCompareSide("left", { kind: "doc", docId: small.id, pointer: "" }),
    );
    expect(await box().findByText('{"only": "small"}')).toBeDefined();
    expect(box().queryByText('{"n": 3},')).toBeNull();
  });
});
