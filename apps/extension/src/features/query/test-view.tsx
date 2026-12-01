// Shared by the JSONPath component tests: the tree as DocumentView lays it
// out, over an order document like the mockups'. Each test file mocks ./spawn.
import { act, screen } from "@testing-library/react";
import { runAction } from "../../app/actions";
import { useAppStore } from "../../store";
import {
  createTestStore,
  openText,
  renderWithStore,
} from "../../testing/render";
import { treeView } from "../../views/tree";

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

export async function showTree(
  text = ORDER,
  options: Parameters<typeof openText>[2] = { name: "orders.json" },
) {
  const store = createTestStore();
  await openText(store, text, options);
  const result = renderWithStore(<FrontView />, { store });
  await screen.findAllByTestId("tree-row");
  await run("tree.search");
  return result;
}

export const search = () => screen.getByTestId("tree-search");
/** user.type reads "[" and "{" as key names; doubled they type themselves. */
export const literal = (text: string) => text.replace(/[[{]/g, "$&$&");
export const count = () => screen.getByTestId("tree-search-count");
export const dollar = () => screen.getByRole("button", { name: "JSONPath" });
export const selected = (store: ReturnType<typeof createTestStore>) =>
  store.getState().selection?.pointer;
export const run = (id: string) =>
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
