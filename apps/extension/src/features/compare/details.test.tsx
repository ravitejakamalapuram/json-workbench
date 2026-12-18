// @vitest-environment happy-dom
// Regression: a changed value longer than 8 KB was cut in the details with
// "(cut; Copy left has it all)", and the narrow layout showed no values at
// all, only one ellipsized line per card. Both now show the whole value in
// the shared pager rows.
import { act, cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPagerHandlers } from "../../app/ui/pager/pager-ops";
import { fakeWorker } from "../../testing/fake-worker";
import { renderCompare, spawnFake } from "./test-setup";
import { compareView, INITIAL } from "./view-state";

vi.mock("./spawn", () => ({ spawnCompareWorker: () => spawnFake() }));
vi.mock("../../store/compare-spawn", () => ({
  spawnCompareSession: () => spawnFake(),
}));
vi.mock("../../app/ui/pager/pager-spawn", () => ({
  spawnPagerWorker: () => fakeWorker(createPagerHandlers()),
}));

afterEach(() => {
  cleanup();
  compareView.setState(INITIAL);
});

/** Over the 8 KB the details used to stop at, and a few pager rows long. */
const LONG = 9 * 1024;
const left = { bio: "a".repeat(LONG) };
const right = { bio: `${"a".repeat(LONG - 1)}b` };

async function compared(width: number) {
  const app = await renderCompare({
    docs: [["left.json", JSON.stringify(left)]],
    width,
  });
  act(() =>
    app.store
      .getState()
      .setCompareSide("right", { kind: "text", text: JSON.stringify(right) }),
  );
  await act(() => app.store.getState().runCompare());
  return app;
}

/** The text of one side's value, its pager rows joined. */
async function valueText(side: "left" | "right"): Promise<string> {
  const details = within(screen.getByTestId("compare-details"));
  const list = await details.findByRole("list", {
    name: `${side === "left" ? "Left" : "Right"} value`,
  });
  await vi.waitFor(() =>
    expect(
      within(list)
        .getAllByTestId("pager-row")
        .every((row) => row.textContent !== "…"),
    ).toBe(true),
  );
  return within(list)
    .getAllByTestId("pager-row")
    .map((row) => row.querySelector(".pager-text")?.textContent ?? "")
    .join("");
}

describe("the details of a long changed value", () => {
  it.each([
    ["side by side", 1000],
    ["in the narrow layout", 400],
  ])("show both values whole, %s", async (_, width) => {
    await compared(width);
    expect(await valueText("left")).toBe(JSON.stringify(left.bio));
    expect(await valueText("right")).toBe(JSON.stringify(right.bio));
    expect(screen.queryByText(/cut;/)).toBeNull();
  });
});
