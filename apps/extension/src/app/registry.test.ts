import { describe, expect, it } from "vitest";
import type { DocStatus, Registry } from "../platform/types";
import { documentFixture, fakeIndex } from "../testing/fixtures";
import { registry } from "./registry";

/**
 * Shortcut namespaces (TARGET.md, after section 3.3): an action may only use a shortcut of
 * the item its id names, so items built in parallel cannot collide.
 */
const NAMESPACES: Readonly<Record<string, RegExp>> = {
  app: /^(?:Mod\+[KOS]|Mod\+Shift\+S|\?|Alt\+[1-5TRB])$/,
  tree: /^(?:Mod\+F|Mod\+Shift\+E|Alt\+Arrow(?:Up|Down|Left|Right)|Alt\+[JO]|Alt\+Shift\+C)$/,
  raw: /^(?:Mod\+F|Mod\+Shift\+F|Mod\+\.|Mod\+G)$/,
  table: /^Alt\+C$/,
  compare: /^(?:Mod\+Enter|Alt\+Arrow(?:Up|Down)|Alt\+O)$/,
  transform: /^Mod\+Shift\+Enter$/,
};

/** Modifiers in the order Mod, Alt, Shift, then one key; Shift never precedes punctuation. */
const CANONICAL =
  /^(?:Mod\+)?(?:Alt\+)?(?:(?:Shift\+)?(?:[A-Z0-9]|Enter|Escape|Tab|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[0-2]))|[^\sA-Za-z0-9+])$/;

/**
 * Shortcuts two items may share: the tree's next and previous match and Only
 * matches are Compare's next and previous change and Only changes, by design
 * (docs/design/compare.md, section 8). None of these actions has a `run`; each
 * is bound by its mounted component, and the workspace mounts either the tree
 * or a mode, never both, so only one is ever available. Mod+F is Find in
 * whichever of Tree and Raw shows: raw.find is available only while the view
 * is Raw, and tree.search only while a tree is mounted.
 */
const SHARED: Readonly<Record<string, readonly [string, string]>> = {
  "Alt+ArrowDown": ["tree", "compare"],
  "Alt+ArrowUp": ["tree", "compare"],
  "Alt+O": ["tree", "compare"],
  "Mod+F": ["tree", "raw"],
};

/** Shared keys whose actions may have a `run`, because their `when` names the view that shows. */
const VIEW_GATED: ReadonlySet<string> = new Set(["Mod+F"]);

const shared = (shortcut: string, a: string, b: string) => {
  const pair = SHARED[shortcut];
  const owner = (id: string) => id.slice(0, id.indexOf("."));
  return (
    pair !== undefined &&
    owner(a) !== owner(b) &&
    pair.includes(owner(a)) &&
    pair.includes(owner(b))
  );
};

function duplicates(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
}

export function registryProblems(r: Registry): string[] {
  const problems = [
    ...duplicates(r.modes.map((m) => m.id)).map((id) => `duplicate mode ${id}`),
    ...duplicates(r.views.map((v) => v.id)).map((id) => `duplicate view ${id}`),
    ...duplicates(r.details.map((d) => d.id)).map(
      (id) => `duplicate details section ${id}`,
    ),
    ...duplicates(r.actions.map((a) => a.id)).map(
      (id) => `duplicate action ${id}`,
    ),
  ];
  const owners = new Map<string, string[]>();
  for (const { id, shortcut, run } of r.actions) {
    if (!shortcut) continue;
    const owner = id.slice(0, id.indexOf("."));
    if (!CANONICAL.test(shortcut))
      problems.push(`${id}: "${shortcut}" is not in canonical form`);
    else if (!NAMESPACES[owner]?.test(shortcut))
      problems.push(`${id}: "${shortcut}" is outside the ${owner} namespace`);
    // Every earlier action on the key, not only the last (tree, compare, tree).
    const earlier = owners.get(shortcut) ?? [];
    const taken = earlier
      .filter(
        (other) =>
          !shared(shortcut, other, id) ||
          (!VIEW_GATED.has(shortcut) &&
            (run || r.actions.find((a) => a.id === other)?.run)),
      )
      .pop();
    if (taken)
      problems.push(`${id}: "${shortcut}" is already used by ${taken}`);
    owners.set(shortcut, [...earlier, id]);
  }
  return problems;
}

describe("registryProblems", () => {
  it("catches duplicate ids, taken shortcuts and shortcuts outside a namespace", () => {
    const run = () => {};
    expect(
      registryProblems({
        ...registry,
        details: [...registry.details, registry.details[0]!],
        actions: [
          {
            id: "raw.format",
            label: "Format",
            shortcut: "Mod+Shift+F",
            placement: [],
            run,
          },
          { id: "raw.format", label: "Format", placement: [], run },
          {
            id: "raw.fix",
            label: "Fix",
            shortcut: "Mod+Shift+F",
            placement: [],
            run,
          },
          {
            id: "jwt.decode",
            label: "Decode",
            shortcut: "Mod+J",
            placement: [],
            run,
          },
          {
            id: "tree.find",
            label: "Find",
            shortcut: "Shift+Mod+F",
            placement: [],
            run,
          },
          {
            id: "tree.next",
            label: "Next",
            shortcut: "Alt+ArrowDown",
            placement: [],
          },
          {
            id: "compare.next",
            label: "Next",
            shortcut: "Alt+ArrowDown",
            placement: [],
          },
          {
            id: "compare.again",
            label: "Again",
            shortcut: "Alt+ArrowDown",
            placement: [],
          },
          {
            id: "raw.wrap",
            label: "Wrap",
            shortcut: "Alt+ArrowDown",
            placement: [],
          },
          // Owners alternate, so each adjacent pair is allowed; the two tree ones are not.
          {
            id: "tree.first",
            label: "First",
            shortcut: "Alt+ArrowUp",
            placement: [],
          },
          {
            id: "compare.up",
            label: "Up",
            shortcut: "Alt+ArrowUp",
            placement: [],
          },
          {
            id: "tree.second",
            label: "Second",
            shortcut: "Alt+ArrowUp",
            placement: [],
          },
        ],
      }),
    ).toEqual([
      `duplicate details section ${registry.details[0]!.id}`,
      "duplicate action raw.format",
      'raw.fix: "Mod+Shift+F" is already used by raw.format',
      'jwt.decode: "Mod+J" is outside the jwt namespace',
      'tree.find: "Shift+Mod+F" is not in canonical form',
      'compare.again: "Alt+ArrowDown" is already used by compare.next',
      'raw.wrap: "Alt+ArrowDown" is outside the raw namespace',
      'raw.wrap: "Alt+ArrowDown" is already used by compare.again',
      'tree.second: "Alt+ArrowUp" is already used by tree.first',
    ]);
  });
});

describe("registry", () => {
  it("has unique ids and collision-free shortcuts", () => {
    expect(registryProblems(registry)).toEqual([]);
  });

  it("lists modes, views and details sections in display order", () => {
    expect(registry.modes.map((m) => m.id)).toEqual(["compare", "jwt"]);
    expect(registry.views.map((v) => v.id)).toEqual(["tree", "raw"]);
    expect(registry.details.map((d) => d.id)).toEqual([
      "query-results",
      "raw-problem",
    ]);
  });

  it("offers Compare with… in the palette and the View toolbar", () => {
    const open = registry.actions.find((a) => a.id === "compare.open");
    expect(open?.placement).toEqual(["palette", "toolbar"]);
  });

  it("shares exactly the three tree and compare keys, all bound by their components", () => {
    const sharedKeys = registry.actions
      .filter(
        (a) => a.id.startsWith("compare.") && a.shortcut?.startsWith("Alt+"),
      )
      .map((a) => [a.id, a.shortcut, a.run]);
    expect(sharedKeys).toEqual([
      ["compare.nextChange", "Alt+ArrowDown", undefined],
      ["compare.previousChange", "Alt+ArrowUp", undefined],
      ["compare.onlyChanges", "Alt+O", undefined],
    ]);
  });

  it("switches modes with Alt+1 onwards in rail order", () => {
    const modeKeys = registry.actions
      .filter((a) => a.id.startsWith("app.mode."))
      .map((a) => [a.id, a.shortcut]);
    expect(modeKeys).toEqual([
      ["app.mode.view", "Alt+1"],
      ["app.mode.compare", "Alt+2"],
      ["app.mode.jwt", "Alt+3"],
    ]);
  });

  const statuses: DocStatus[] = [
    { kind: "loading" },
    {
      kind: "indexing",
      index: fakeIndex(),
      progress: { indexedBytes: 0, totalBytes: 2, records: 0 },
    },
    { kind: "ready", index: fakeIndex(), summary: { records: 1, nodes: 1 } },
    { kind: "invalid", issues: [] },
    { kind: "failed", message: "File changed on disk. Reopen it." },
  ];

  it("answers supports() for a document in every status without throwing", () => {
    for (const status of statuses)
      for (const view of registry.views) {
        const answer = view.supports(documentFixture({ status }));
        expect(answer === true || typeof answer === "string").toBe(true);
      }
  });

  it("has a view for every status, so the shell can always show one", () => {
    const raw = registry.views.find((view) => view.id === "raw");
    for (const status of statuses)
      expect(raw?.supports(documentFixture({ status }))).toBe(true);
  });
});
