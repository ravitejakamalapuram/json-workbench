// "Only matches": the tree shows the rows on the way to each search hit and
// hides the rest. Hits are capped at LIMITS.searchHits, so the visible set is
// built from their pointers with a few index reads each (pointerAt, locate,
// node per ancestor), never by walking the document.
import { useEffect, useState } from "react";
import type {
  DocumentIndex,
  NodeInfo,
  Pointer,
  SearchHit,
} from "../../platform/types";
import { onlyRows, type HitTrail, type OpenNode } from "../../views/tree/rows";
import { useSearch } from "../../views/tree/search";
import { ignoreAbort } from "../../views/tree/tree-model";

/** Children the filter hides: object members and array items, counted apart. */
export type Hidden = { readonly keys: number; readonly items: number };
/** The children the filter hides under one container. */
export type HiddenIn = {
  readonly pointer: Pointer;
  readonly array: boolean;
  readonly gone: number;
};

/** What stays hidden, leaving out the containers a reveal listed in full again. */
export function hiddenCount(
  containers: readonly HiddenIn[],
  widened: ReadonlySet<Pointer>,
): Hidden {
  let keys = 0;
  let items = 0;
  for (const { pointer, array, gone } of containers) {
    if (widened.has(pointer)) continue;
    if (array) items += gone;
    else keys += gone;
  }
  return { keys, items };
}

type Step = HitTrail[number] & { readonly kind: NodeInfo["kind"] | undefined };

async function trailsOf(
  index: DocumentIndex,
  hits: readonly SearchHit[],
): Promise<{ trails: Step[][]; hidden: HiddenIn[] }> {
  const pointers = new Set(
    await Promise.all(
      hits.map((hit) => hit.pointer ?? index.pointerAt(hit.byteStart)),
    ),
  );
  const nodes = new Map<Pointer, Promise<NodeInfo | null>>();
  const nodeAt = (pointer: Pointer) => {
    const known = nodes.get(pointer) ?? index.node(pointer);
    nodes.set(pointer, known);
    return known;
  };
  const trails = await Promise.all(
    [...pointers].map(async (pointer) => {
      const [positions = [], hit] = await Promise.all([
        index.locate(pointer).then((found) => found ?? undefined),
        nodeAt(pointer),
      ]);
      // Escaped segments as written, so each ancestor's pointer is a prefix of the hit's.
      const segments = pointer.split("/").slice(1);
      // A container hit shows open (rows.ts onlyRows); its children are not hidden.
      const opens =
        (hit?.kind === "object" || hit?.kind === "array") &&
        positions.length > 0;
      return Promise.all(
        positions.map(async (position, depth): Promise<Step> => {
          const at =
            depth === 0 ? "" : `/${segments.slice(0, depth).join("/")}`;
          const node = await nodeAt(at);
          return {
            pointer: at,
            // A container still being indexed has no count yet; the row says "N+".
            total: node?.childCount ?? position + 1,
            final: node?.childCount !== undefined,
            position,
            kind: node?.kind,
            ...(opens &&
              depth === positions.length - 1 && {
                hit: {
                  pointer,
                  total: hit.childCount ?? 0,
                  final: hit.childCount !== undefined,
                },
              }),
          };
        }),
      );
    }),
  );
  const shown = new Map<Pointer, { step: Step; positions: Set<number> }>();
  for (const step of trails.flat()) {
    const entry = shown.get(step.pointer) ?? { step, positions: new Set() };
    entry.positions.add(step.position);
    shown.set(step.pointer, entry);
  }
  const hidden: HiddenIn[] = [];
  for (const { step, positions } of shown.values()) {
    // A hit lists all its children (it shows open), so it hides none.
    if (pointers.has(step.pointer)) continue;
    hidden.push({
      pointer: step.pointer,
      array: step.kind === "array",
      gone: step.total - positions.size,
    });
  }
  return { trails, hidden };
}

/** Filters the tree while "Only matches" is on and there are hits; resolves what it hid per container, or null. */
export function useOnlyMatches(
  index: DocumentIndex,
  model: { setOnly(filtered: OpenNode | null): void },
): readonly HiddenIn[] | null {
  const on = useSearch(index, (state) => state.onlyMatches);
  const hits = useSearch(index, (state) => state.hits);
  const running = useSearch(index, (state) => state.phase === "running");
  const [hidden, setHidden] = useState<readonly HiddenIn[] | null>(null);
  useEffect(() => {
    // No hits: an empty tree would say nothing, so the whole tree shows.
    if (!on || hits.length === 0) {
      model.setOnly(null);
      setHidden(null);
      return;
    }
    // A text search streams its hits in batches. Filtering on each would
    // resolve every hit so far again in the doc worker, ahead of the tree's
    // own reads, so the filter waits for the search to end.
    if (running) return;
    let live = true;
    trailsOf(index, hits).then(({ trails, hidden: counted }) => {
      if (!live) return;
      const filtered = onlyRows(index, trails);
      model.setOnly(filtered);
      setHidden(filtered ? counted : null);
    }, ignoreAbort);
    return () => {
      live = false;
    };
  }, [on, hits, running, index, model]);
  return hidden;
}

const counted = (n: number, noun: string) =>
  `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

/**
 * "6 keys and 1 item hidden by “Only matches”", or "" when nothing is hidden.
 * Capped hits leave matches uncollected, so the hidden rows are not all
 * non-matches and are not counted as such.
 */
export function hiddenText(
  { keys, items }: Hidden,
  capped: number | null = null,
): string {
  if (capped !== null)
    return `Only the first ${capped.toLocaleString("en-US")} matches are shown; rows hidden by “Only matches” may hold more.`;
  const parts = [
    ...(keys > 0 ? [counted(keys, "key")] : []),
    ...(items > 0 ? [counted(items, "item")] : []),
  ];
  return parts.length ? `${parts.join(" and ")} hidden by “Only matches”` : "";
}
