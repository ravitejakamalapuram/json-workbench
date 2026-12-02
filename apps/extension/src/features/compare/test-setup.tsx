// Renders the shell on the Compare mode over the real doc engine and the
// compare worker's real handlers behind fakeWorker, at a chosen width.
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Shell } from "../../app/Shell";
import { fakeWorker } from "../../testing/fake-worker";
import {
  createTestStore,
  openText,
  renderWithStore,
} from "../../testing/render";
import type { AppStore } from "../../store";
import { createCompareHandlers } from "./compare-ops";
import { CompareWidthContext } from "./Result";

/** Set by a test that needs a run to stay in flight. */
export const fake = { hangRun: false };

export const spawnFake = () => {
  const handlers = createCompareHandlers();
  return fakeWorker(
    fake.hangRun
      ? { ...handlers, run: () => new Promise<never>(() => {}) }
      : handlers,
  );
};

export async function renderCompare({
  width = 1000,
  docs = [["orders.json", "{}"]],
  linkLeft = true,
}: {
  /** The first document as a linked left side, as "Compare with…" sets it; false leaves the left empty for Compare's own default. */
  readonly linkLeft?: boolean;
  /** null measures Compare's box as the extension does. */
  readonly width?: number | null;
  readonly docs?: readonly (readonly [string, string])[];
} = {}) {
  const store: AppStore = createTestStore();
  for (const [name, text] of docs) await openText(store, text, { name });
  const first = store.getState().docs[0];
  if (first) store.getState().setActiveDocument(first.id);
  if (first && linkLeft)
    store
      .getState()
      .setCompareSide("left", { kind: "doc", docId: first.id, pointer: "" });
  store.getState().setMode("compare");
  const user = userEvent.setup();
  const app = renderWithStore(
    width === null ? (
      <Shell />
    ) : (
      <CompareWidthContext.Provider value={width}>
        <Shell />
      </CompareWidthContext.Provider>
    ),
    { store },
  );
  // The mode is a lazy chunk.
  await screen.findByRole("region", { name: "Compare" });
  return { ...app, store, user };
}
