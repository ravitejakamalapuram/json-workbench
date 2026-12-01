// The examples under an empty JSONPath box, built from the document's own
// names so each one finds something here. A few page reads, never the whole
// document: the root's first page, the first item of its first non-empty
// array, and the first member of its first non-empty object.
import type { DocumentIndex, NodeInfo } from "../../platform/types";

export type Example = { readonly query: string; readonly note: string };

const PAGE = 50;

const plain = (name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
/** A member as JSONPath writes it: shorthand for a plain name, else bracketed and quoted. */
const member = (name: string) =>
  plain(name) ? `.${name}` : `[${JSON.stringify(name)}]`;
const anyDepth = (name: string) =>
  plain(name) ? `$..${name}` : `$..[${JSON.stringify(name)}]`;

const named = (node: NodeInfo | undefined): string | null =>
  typeof node?.key === "string" ? node.key : null;

async function page(index: DocumentIndex, node: NodeInfo | undefined) {
  if (!node?.childCount) return [];
  return (await index.children(node.pointer, 0, PAGE)).items;
}

export async function examplesFor(
  index: DocumentIndex,
): Promise<readonly Example[]> {
  const root = await index.node("");
  const top = await page(index, root ?? undefined);
  // A top-level array is itself the list to show; else the first array member.
  const list =
    root?.kind === "array"
      ? root
      : top.find((node) => node.kind === "array" && node.childCount);
  const listPath = list === root ? "$" : `$${member(named(list) ?? "")}`;
  const [item] = list ? await page(index, list) : [];
  const fields = item?.kind === "object" ? await page(index, item) : [];
  const text = named(fields.find((node) => node.kind === "string"));
  const number = named(fields.find((node) => node.kind === "number"));
  // Only under an object root: an array root's items have no member name.
  const object =
    root?.kind === "object"
      ? top.find((node) => node.kind === "object" && node.childCount)
      : undefined;
  const leaf = named((await page(index, object)).at(0));

  const examples: Example[] = [];
  if (list && text)
    examples.push({
      query: `${listPath}[*]${member(text)}`,
      note: `every ${text}`,
    });
  const deep = number ?? text;
  if (deep)
    examples.push({ query: anyDepth(deep), note: `${deep} at any depth` });
  if (list && number)
    examples.push({
      query: `${listPath}[?@${member(number)} > 1]`,
      note: `filter ${named(list) ?? "items"}`,
    });
  if (object && leaf)
    examples.push({
      query: `$${member(named(object) ?? "")}${member(leaf)}`,
      note: "one value",
    });
  if (root?.kind === "array" && root.childCount)
    examples.push(
      { query: "$[0]", note: "the first item" },
      { query: "$[-1]", note: "the last item" },
    );
  examples.push(
    { query: "$.*", note: "every top-level value" },
    { query: "$..*", note: "every value" },
  );
  return examples.slice(0, 4);
}
