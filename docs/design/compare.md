# Compare: the diff and its row model

Design for the Compare mode approved from `query-compare-mockups.html` (tab "Compare (side-by-side diff)", frames c1 to c6). This file decides the diff semantics, the data model between the worker and the UI, and how every part of the screen derives from that model. It is the brief for the builders; where it differs from the mockup, section 9 lists the difference and the reason.

Nothing here is measured. Numbers marked "target" are goals for the build to check, and the caps in section 2 are starting values the core benchmark may move.

## 0. What the current code does (checked on this branch)

`packages/core/src/diff.ts` was probed with a throwaway test before this was written. Four results shape the design:

1. `diffJson` pairs array elements by position. `[{id:1},{id:2},{id:3}]` against `[{id:0},{id:1},{id:2},{id:3}]` gives 4 changes (three replaced ids and one added element) where a person sees one inserted element.
2. `same()` compares with `String(left) === String(right)` as soon as either side is a lossless number. So `{"a":"79"}` against `{"a":79}` reports no difference, and so does `1` against `[1]` (`String([1])` is `"1"`). Both are real changes.
3. `applyJsonPatch` runs `replace` through `addAt`, which splices into arrays. Applying the patch of `[1,2,3,4]` to `[1,4]` returns `[1,4,4]`.
4. A `replace` at the root gets the path `"/"`, which is the pointer of the member named `""`, not the root (`""`).

`79.0` against `79` is already a change, as the mockup wants. `diffJson`, `toJsonPatch` and `applyJsonPatch` have no caller outside their own test and `app/sample-data.test.ts`, so changing them breaks nothing in the CLI or the VS Code package. `compareStatus`, `DiffRow` and the other names of `store/compare.ts` are read only by that file and `platform/types.ts`.

## 1. Semantics

A comparison is between two parsed values, never two texts.

- **Objects** compare member by member, by name. Key order and whitespace never count.
- **Scalars** are equal when they have the same type and the same text. Numbers compare by their exact lexeme, so `79.0` and `79`, `1e2` and `100`, `-0` and `0` are changes. A string never equals a number, and `null` never equals anything else.
- **Type changes**: when the two values have different types (object and array, container and scalar, string and number, anything and `null`) the pair is one `changed` entry and is not looked into.
- **Missing is not null**: `{"a":null}` against `{}` is one `removed` entry whose value is `null`.
- **Arrays** are aligned in order (section 2). A moved element is one `removed` and one `added`; there is no "moved" kind and reordering is never ignored.
- **Duplicate member names** in a text keep the last one, because that is what the lossless parser returns. Compare says nothing about them; Raw is where a duplicate is visible.

One **change** is the smallest entry that differs: a `changed` pair, an `added` value or a `removed` value. An added or removed object or array is one change, whatever it holds. Containers that only hold changes are `nested` and are not counted. The pills, "Change k of N", the unified cards and the status bar all count these same changes.

## 2. Decision 1: array alignment

**Chosen: an order-preserving alignment of elements, exact matches first, then similar containers, with caps that fall back to position.**

For two arrays that are not equal:

1. **Trim** the equal prefix and the equal suffix. Most real edits end here: an append, a prepend, one edited record.
2. If one side of what is left is empty, the other side is all `added` or all `removed`.
3. If the rest is small (`left × right ≤ 65,536` cells, for example 256 by 256), run one weighted longest-common-subsequence over it. A cell scores 1 when the two elements are equal; a value between 0.5 and 1 when both are objects or both are arrays and at least half of their members are equal (the similarity); 0 otherwise, which means "cannot be paired". The alignment with the most exact pairs wins, and among those the one with the highest similarity total: an exact pair outweighs any number of similar ones, so a list shifted by one reads as one removed and one added, not as every element changed. Each array may spend 524,288 table cells in all; past that, regions use anchors as large ones do, so many small regions between anchors stay fast. Pairs that scored 1 are unchanged; pairs that scored less are diffed member by member.
4. Between two paired elements a stretch of unpaired elements remains. If it has **the same count on both sides**, its elements are paired by position (an in-place edit of a scalar, or of a record that changed more than half its fields). If the counts differ, the left ones are `removed` and the right ones are `added`, removed first.
5. If the rest is large, find **anchors**: elements whose hash occurs exactly once on each side and that are confirmed equal, kept in increasing order on both sides (a longest increasing subsequence, n log n). The anchors split the arrays into gaps and each gap goes back to step 1. A large gap with no anchor is paired **by position**: the first `min(left, right)` elements pair up and the rest are added or removed. This is the stated fallback.

Supporting rules:

- **The hash is a filter, `same()` is the judge.** Elements get a 32-bit hash of their canonical form (member order does not enter it, numbers enter by their text). Two elements are equal only when the hashes match and the corrected `same()` confirms it, so a collision costs a comparison and can never produce a wrong "unchanged".
- **Similarity** of two objects is the number of names present on both sides with equal values, divided by the number of names on either side. Of two arrays it is the number of indexes with equal elements, divided by the longer length. It reads the hashes of the direct members only, and at most the first 64 members of each element, so one cell costs a bounded amount whatever the size of the element.
- Hashes are computed per alignment, for the elements of the two arrays being aligned, and dropped afterwards. There is no map from every container to its hash: at the 64 MB limit that map alone could pass the memory budget.
- Ties are broken the same way every time (prefer pairing, then removed before added); the unit tests pin the order.

**Why this and not pure position.** The payloads this tool sees are lists of records. One record inserted at the head of a 200-record page shows as 200 changed records under position, and the one real change is lost in them. With alignment it is one `added` row. The mockup's own example (one price edited in place, one item appended) comes out the same under both, so the approved frames stay true.

**Why not a plain LCS on exact equality.** It handles the insert, but pairs nothing that changed: an edited record next to an inserted one becomes "removed, added, added". The similarity score is what keeps "the record whose status changed" one changed record, and it does it without guessing an identity key.

**Why not match by an `id` key.** It needs either a setting or a guess at the name (`id`, `_id`, `key`, `uuid`), and a wrong guess pairs unrelated records with full confidence. Similarity gets the same answer for records that share an id and most fields, and needs no name.

**Why not Myers.** Its linear-space form is the most code of the options and cannot carry the similarity weights. Anchors plus a bounded table cost less code and stay n log n on large arrays.

**Why this is not "ignore array order".** Pairs never cross. `[A,B,C]` against `[B,C,A]` is `A` removed at 0 and `A` added at 2, two changes, and never "no differences".

**Cost.** Equality checks and hashing visit each value once per array level above it and once per changed ancestor, so the work is about `n × depth`. The table is at most 65,536 cells of 4 bytes. When a large region has no unchanged element (every record of a page edited), records are anchored on the first of their first 8 members whose value is unique on each side and pairs at least half of them (an id), so an insert still shows as one added record. Known weak spot: a large region with neither, such as an array of a few repeated scalars (`[0,1,0,0,1,...]`, more than 256 left after trimming) or records without a unique member, falls back to position; an insert in the middle of it shows as a run of changed elements.

## 3. Core changes (`packages/core`)

New file `packages/core/src/compare.ts`, exported from `src/index.ts`:

```ts
export type DiffEntry = {
  /** Member name under an object; null for array elements and the root. */
  readonly key: string | null;
  /** Position in the left and right array; null where that side has none, and under objects. */
  readonly leftIndex: number | null;
  readonly rightIndex: number | null;
  /** References into the compared values, never copies. Absent on the side that has nothing. */
  readonly left?: JsonValue;
  readonly right?: JsonValue;
};

export type DiffNode = DiffEntry &
  (
    | { readonly kind: "changed" | "added" | "removed" }
    | {
        readonly kind: "nested";
        readonly container: "object" | "array";
        readonly children: readonly DiffChild[];
        /** Changes below this node. */
        readonly changes: number;
      }
  );

/** Consecutive unchanged members of one container: names for an object, a range for an array. */
export type SameRun = {
  readonly kind: "same";
  readonly count: number;
  readonly keys?: readonly string[];
  readonly leftStart?: number;
  readonly rightStart?: number;
};

export type DiffChild = DiffNode | SameRun;

export type JsonComparison = {
  /** null when the two values are equal. */
  readonly root: DiffNode | null;
  readonly summary: {
    readonly changed: number;
    readonly added: number;
    readonly removed: number;
  };
  /** Values on each side (every scalar and container counts one). */
  readonly values: { readonly left: number; readonly right: number };
  /** Some object pair lists its shared names in a different order. */
  readonly keyOrderDiffers: boolean;
};

export function compareJson(
  left: JsonValue,
  right: JsonValue,
  options?: { readonly dpCells?: number },
): JsonComparison;
export function comparisonToPatch(
  comparison: JsonComparison,
): readonly JsonPatchOperation[];
```

- Unchanged members are stored as runs, not as one node each, so the tree's size follows the number of changes and their ancestors, not the size of the documents. A million-element array with one edit is three children.
- **Member order under an object**: the left order; a name only on the right is placed directly after the right-side neighbour before it, or first if it has none. Under an array: alignment order.
- `diffJson` keeps its signature and becomes a flattening of `compareJson`, and `toJsonPatch` keeps working on its output, so the CLI and VS Code get the same answers the extension shows. Its two existing tests still hold.
- **Fixes in `diff.ts`**, each with a test: `same()` requires the same type before it compares text (results 2 above); `replace` replaces an array element instead of inserting, and replaces the root for the path `""` (result 3); a root replace has the path `""` (result 4).

**JSON Patch from the tree** (`comparisonToPatch`). Paths are written for the document as it stands when the operation runs:

- `changed`: `replace` at the path with the right value; `""` at the root.
- object member `added` / `removed`: `add` / `remove` at `path/name`.
- `nested` object: its children in order.
- `nested` array at `path`: first every removed element, **highest left index first**, as `remove path/leftIndex`; then every added element, **lowest right index first**, as `add path/rightIndex`; then the paired children at `path/rightIndex`. After the removes and adds the array has the right side's layout, so the paths below it are right-side paths.

The contract is one property, tested on generated pairs: `applyJsonPatch(left, comparisonToPatch(compareJson(left, right)))` equals `right`.

Rejected: emitting `move` or `copy` operations (needs move detection, which is out of scope with ignore-array-order), and `test` operations before each change (doubles the patch for a guarantee nobody asked for).

## 4. Decision 2: the model between the worker and the UI

**Chosen: the worker keeps both values, the comparison tree and the fold state; the main thread asks for windows of rows.** The page never holds a row list, a change list or a value.

Why: with "Only changes" off, or with every value different, a 64 MB pair has millions of rows and millions of changes. Sending them is a long structured clone and a main-thread heap of hundreds of megabytes; holding them as objects is worse. The doc engine already works this way (`DocumentIndex.children` pages, an LRU of 50), and `VirtualList` already renders a count of millions from a `renderRow(index)`.

Rejected:

- **Send the whole row list once and end the worker.** Simple, and fine for small inputs, but it has no upper bound and a second code path for large ones would be needed anyway.
- **Cap the result ("first 10,000 changes").** Makes the summary pills and "Change k of N" lie, or needs a second "capped" state in every control.
- **Send the comparison tree and lay rows out on the page.** The tree is small, but row text needs the values, which must not cross the boundary (`Plain` rejects them by type).
- **Reuse the tree view's rows (`views/tree/rows.ts`, `pages.ts`).** They are built on one document's index, byte offsets and embedded JSON. A diff row has two sides and no offsets. Compare has its own small row and page code; the shared parts are `VirtualList`, the row height and the tree's CSS tokens.

### 4.1 The worker

`features/compare/compare.worker.ts` serves `compareHandlers` from `compare-ops.ts` (plain functions, unit-tested without a worker, as `query-ops.ts` is). It is started through `features/compare/spawn.ts` so tests can pass `fakeWorker`. Two clients use the script:

- the **checker**: `terminable`, one call per pasted text, ended by the next keystroke;
- the **session**: one worker per comparison. It lives while its result is shown and is terminated when a new comparison starts, on "Edit inputs", when a side's document is closed, when a side changes during the run, and on `clearLocalData`. Editing a compared document does not end it: the result is marked stale (section 5, "Stale"). Once ended, the session handle rejects every call without reaching the worker client, so a retained handle cannot start a worker the slice no longer owns. It is disposable in the sense of the brief: never reused for another comparison, and Cancel ends it.

The session keeps the two parsed values (about 7x the source bytes, TARGET.md Measured) until it ends, including while the person looks at View and comes back. That is the cost of not recomputing, and it is exactly what the memory limit setting bounds.

```ts
type SideArg = { source: Blob; format: IndexedFormat; pointer: Pointer };
type Layout = "split" | "unified";
type Counts = { rows: number; version: number };

export type CompareOps = {
  /** A pasted side: the same parser as the doc engine (platform/doc/parse.ts), so the issue is Raw's issue. */
  check: Op<{ text: string }, { ok: true } | { ok: false; issue: ParseIssue }>;
  /** Loads both sides with loadValue, compares, keeps the result. */
  run: Op<
    { left: SideArg; right: SideArg; maxBytes: number },
    RunResult,
    { phase: "left" | "right" | "diff" }
  >;
  rows: Op<
    { layout: Layout; offset: number; limit: number },
    readonly CompareRow[]
  >;
  /** Opens or closes a nested container or an unchanged run. `row` is where that row is now. */
  setFold: Op<{ id: string; open: boolean }, Counts & { row: number }>;
  /** `keep` is the row to find again in the new layout. */
  setOnlyChanges: Op<
    { on: boolean; keep: string | null },
    Counts & { row: number }
  >;
  /** The row of change k in a layout; opens any closed container above it. */
  locate: Op<{ change: number; layout: Layout }, Counts & { row: number }>;
  /** The nearest change after (1) or before (-1) a row that is not itself a change. null: none that way. */
  step: Op<
    { layout: Layout; row: number; direction: 1 | -1 },
    { change: number } | null
  >;
  detail: Op<{ change: number }, ChangeDetail>;
  /** One side's whole value as pretty JSON, for Copy left and Copy right. */
  value: Op<{ change: number; side: "left" | "right" }, string>;
  /** RFC 6902, pretty-printed. */
  patch: Op<Record<string, never>, string>;
};

type RunResult = {
  summary: { changed: number; added: number; removed: number };
  values: { left: number; right: number };
  rows: { split: number; unified: number };
  /** For the identical state: what differed that did not count. */
  keyOrderDiffers: boolean;
  textDiffers: boolean;
};
```

`value` and `patch` reject with `TooLargeError` when the text would pass `LIMITS.rawEditChars` (2 MiB), the most text the main thread holds; the message says how large it is.

### 4.2 Rows

```ts
/** One side of a row. */
type Cell = {
  /** The member name as JSON ("\"status\""), the array index ("3"), or null at the root. */
  label: string | null;
  /** Scalar text, or a container summary such as `{3} "sku": "GC-010"…` or `[4]`; cut at LIMITS.previewChars. */
  text: string;
  type: NodeKind;
};

type SplitRow =
  /** A container with changes inside. Not a change. */
  | {
      kind: "nested";
      id: string;
      depth: number;
      open: boolean;
      changes: number;
      left: Cell;
      right: Cell;
    }
  /** A change. `left` is null for added, `right` for removed: that side is the hatched gap. */
  | {
      kind: "changed" | "added" | "removed";
      id: string;
      depth: number;
      change: number;
      left: Cell | null;
      right: Cell | null;
    }
  /** The header of an unchanged run, shown while Only changes is on. `names` is "id, payload, token, total", cut with "…". */
  | {
      kind: "fold";
      id: string;
      depth: number;
      open: boolean;
      count: number;
      names: string;
    }
  /** One unchanged member, shown when its run is open or Only changes is off. */
  | { kind: "same"; id: string; depth: number; left: Cell; right: Cell };

/** The narrow list: each change is a path line and one or two value lines. */
type UnifiedRow =
  | {
      kind: "path";
      change: number;
      path: string;
      of: "changed" | "added" | "removed";
    }
  | { kind: "left" | "right"; change: number; text: string; last: boolean };

type CompareRow = SplitRow | UnifiedRow;
```

- `id` is the node's number in the comparison tree (pre-order), or `run:offset` for a member of a run. It is stable across fold changes, so focus survives them.
- `change` is the 0-based ordinal of the change in pre-order, which is top-to-bottom row order in both layouts.
- Rows are 28 px in both layouts, so `VirtualList` is used unchanged. A unified "card" is two or three consecutive rows drawn as one box by CSS (`path` opens the box, `last` closes it). Rejected: variable-height cards, which need a new virtual list.
- **An unchanged container is one row** with a summary; it does not open in Compare. Its value is in the details panel and in View. Rejected: lazily expandable unchanged subtrees, a second row model for content that is by definition not a difference.
- An added or removed container is also one row; the details panel shows the value.

### 4.3 Layout in the worker (`features/compare/layout.ts`, pure)

Each `nested` node keeps the number of rows its subtree shows now and a cumulative offset array over its children, so row `i` is found by a binary search per level. A run counts 1 row when closed, `1 + count` when open, and `count` when Only changes is off (no header then). A closed `nested` node counts 1. Toggling a fold rebuilds the offsets of that node and re-sums its ancestors. Members of a run are addressed by arithmetic (`leftStart + offset`), so a million unchanged elements are never listed.

Changes are an array of node references in pre-order, built once. The unified layout is that array plus a `Uint32Array` of each change's first row (changed takes 3 rows, added and removed 2).

### 4.4 The page (`features/compare/`)

- `row-pages.ts`: pages of 200 rows per layout and `version`, an LRU of 50, prefetch on `onRangeChange`, a placeholder row while a page loads. Every reply that changes the layout carries a new `version`, which clears the cache.
- `view-state.ts`: a module-level store like `jwt-state.ts` with the active row (index and id), the current change, Only changes, and the layout version. It outlives a mode switch.
- `store/compare.ts` holds the sides, the status and the session.

### 4.5 The slice (`store/compare.ts`)

Kept as they are: `CompareSide`, `DiffSummary`, `setCompareSide`, `swapCompareSides`, `runCompare`, `comparePatch(): Promise<string>`. Removed: `CompareOptions` and `setCompareOptions`, which nothing read (key order never counts and arrays are always matched in order).

Changed, and this is the one change that is not additive: `CompareStatus` "done" loses `rows` and gains the session, and `DiffRow` becomes the `SplitRow` above.

```ts
type CompareStatus =
  | { kind: "idle" }
  | { kind: "running"; phase?: "left" | "right" | "diff" }
  | {
      kind: "done";
      summary: DiffSummary;
      result: RunResult;
      session: CompareSession;
      /** The Blobs compared, to notice a side that changed since. */
      compared: { left: Blob; right: Blob };
    }
  | { kind: "error"; message: string };
```

`CompareSession` is the session client's methods (`rows`, `setFold`, `setOnlyChanges`, `locate`, `step`, `detail`, `value`), held in the store the way a ready document holds its `DocumentIndex`. TARGET.md froze the slice so items built in parallel would not break each other; nothing outside the compare item reads these names (section 0), so the owner revises them and updates TARGET.md sections 3 and 4 in the same commit. Added methods: `resetCompare()` (Edit inputs: ends the session, status `idle`) and `cancelCompare()`.

## 5. Inputs (c1, c4, c5)

- **Left** is a select of the open documents and defaults to the active one. `compareLeft` stores the document's id, not "the active one", so opening a file for the right side does not move it.
- **Right** takes:
  - a **paste**: `{ kind: "text" }` up to `LIMITS.compareTextChars` (2 MiB), shown in the box and editable in place. Compare handles `paste` on its page the way `use-paste-token.ts` does, so the shell does not open the text as a document. The checker validates 150 ms after the last keystroke.
  - a **dropped file**, **Open file…**, or a paste above 2 MiB: opened as a document with the store's `openDocument`, and the side becomes `{ kind: "doc" }`. The right box stops the drop from reaching the shell's `DropZone`.
  - **another open tab**: a select, and the mockup's "Use orders-v2.json" shortcut for the most recent other tab.

  Rejected: a third side kind holding a file Blob. Opening it as a tab gives YAML conversion, the large-file index, the name, the size and the validity state for nothing, and the person can look at the file they are comparing.

- **Validity** per side: a document side reads `doc.status` ("Valid" when `ready`, "Checking…" while `loading` or `indexing`, "1 problem" with `issues[0]` when `invalid`, the message when `failed`); a text side reads the checker. The problem line is Raw's: `Line N, column N:` and the issue's message through the same `sentence()` helper, from the same parser, so the wording cannot drift (c4). Below the boxes: "Right side is not valid JSON".
- **Compare** is enabled when both sides are valid and the size check passes. `Mod+Enter` runs it from either box.
- **Size (c5)**: checked on the page from `Blob.size`, before any worker starts: if `left + right` is above `materializeLimitMb`, the banner replaces the action ("Compare loads both sides into memory: 312 MB + 309 MB is above the 64 MB limit." with the Settings link and the JSONPath hint) and the boxes say "Not loaded". Inside the limit, each side's `loadValue` gets `maxBytes = limit × side / (left + right)`, so the two value-count budgets add up to one limit. A `TooLargeError` from `loadValue` (too many values, too deep) is shown in the same banner with its own message.
- **Swap sides** swaps the two sides; after a result it swaps and compares again in a new session. Rejected: mirroring the finished tree, a second code path whose tie-breaking would not match a fresh run.
- **Running**: the boxes stay, the button becomes Cancel with the phase ("Loading left…", "Loading right…", "Comparing…"). Cancel terminates the worker. Changing either side while running (typing, a paste, a file, another tab, Swap sides) ends the run the same way, so a result for the replaced side never shows as current.
- **Stale**: if a compared document is edited, the result shows "orders.json changed since this comparison." with "Compare again", and the session stays: rows, folds, Only changes, change navigation, details and Copy as JSON Patch keep working on the values that were compared, which the banner names as old. Closing a compared document ends the session and returns to the inputs; it is not a stale state.
- `needsDocument` is `true`: with nothing open the shell's empty state shows, and a first paste there becomes the left document. Comparing two pastes with no document open is left for later.

## 6. Decision 3: how each part derives from the model

| Part                                            | Derived from                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pills `~ 3 changed`, `+ 1 added`, `− 1 removed` | `RunResult.summary`. Each pill has its mark and its word; color is extra.                                                                                                                                                                                                                                                                                                                |
| Two aligned columns                             | One `VirtualList` (`role="tree"`) over `rows.split`, headed by the two documents' names (or "Pasted text"), which the list's label also reads; each row draws a left cell and a right cell, so the columns cannot scroll apart and no scroll sync exists. A `null` cell is the hatched gap. In the unified layout the status line names the sides instead (`orders.json ↔ Pasted text`). |
| Only changes (on by default)                    | `setOnlyChanges`. On: runs show as `fold` rows. Off: every run shows its members and no header. The reply gives the new count and the row to keep in view.                                                                                                                                                                                                                               |
| `▸ N unchanged: names…` and expanding it        | A `fold` row is one `SameRun`. Enter, Space, Right or a click calls `setFold(id, true)`; its members follow as `same` rows; Left on the header or on a member closes it.                                                                                                                                                                                                                 |
| Folding a container                             | `setFold` on a `nested` row, with the tree's arrow-key rules.                                                                                                                                                                                                                                                                                                                            |
| Change k of N                                   | N is `changed + added + removed`. k is the `change` of the active row. Next and previous call `locate(k ± 1)`, or `step` when the active row is not a change, then scroll to the returned row and focus it. They stop at the ends (the buttons disable) and do not wrap.                                                                                                                 |
| Unified list (narrow)                           | `rows.unified` in a `VirtualList` (`role="list"`). Same `change` ordinals, so the same `locate` and the same keys. No folds; Only changes is hidden there.                                                                                                                                                                                                                               |
| Details panel                                   | `detail(k)` for the active change: kind, path, both values. Compare draws it as its own right-hand column in the split layout; in the unified layout the card is the detail and the three copy buttons sit under the focused card.                                                                                                                                                       |
| Copy path / Copy left / Copy right              | The path from `ChangeDetail`; the values from `value(k, side)`, the whole value as pretty JSON. Disabled on the side that has nothing.                                                                                                                                                                                                                                                   |
| Copy as JSON Patch                              | `comparePatch()` → the `patch` op → `comparisonToPatch`. Above 2 MiB it says the size instead of copying.                                                                                                                                                                                                                                                                                |
| Identical (c3)                                  | `summary` all zero: "The two documents have the same 23 values." from `values.left`, then one line from `keyOrderDiffers` and `textDiffers` (section 7).                                                                                                                                                                                                                                 |
| Status bar                                      | "5 changes · key order ignored · array items matched in order"; "0 changes" when identical; "Left 577 B · Right empty" on the inputs; "Nothing loaded" for c5.                                                                                                                                                                                                                           |
| Row announcement                                | Built on the page from the row (section 7).                                                                                                                                                                                                                                                                                                                                              |

```ts
type ChangeDetail = {
  change: number;
  kind: "changed" | "added" | "removed";
  /** JSONPath, as the tree shows paths ("$.items[0].price"). null on the side that has nothing. */
  leftPath: string | null;
  rightPath: string | null;
  /** Pretty JSON cut at 8 KiB for display. */
  left: { text: string; cut: boolean } | null;
  right: { text: string; cut: boolean } | null;
  /** Why this counts, when that is not obvious. */
  note?: "number-text" | "type";
};
```

The panel shows the right path, or the left one for a removed value; when a changed pair sits at different indexes (`$.items[2]` and `$.items[3]`) it shows both, labelled. `note: "number-text"` (both numbers, exactly the same number by their decimal digits, not as doubles, with different text) prints the mockup's line: "79.0 vs 79 counts as a change: the text differs, and numbers keep their exact text." `note: "type"` prints "The type changed: object to array."

**Width.** Compare measures its own content box with a `ResizeObserver`: under 720 px it uses the unified layout. The shell's `useWidth` is not used, because it reads the window (narrow under 640 px) and Compare's box is the window less the rail and its own details column. The active change carries over when the layout flips.

## 7. Words

- Identical, second line: text identical → "The two texts are the same, byte for byte."; key order and text differ → "Key order and formatting differ, and those never count as changes."; only the text differs → "Formatting differs (whitespace or escapes), and that never counts as a change."
- Announcements (`aria-label` of the row; the visible marks `~`, `+`, `−` are `aria-hidden`):
  - changed: "changed, status, paid to refunded"
  - added: "added, items 3, object with 3 members"
  - removed: "removed, tier, null"
  - type change: both values, then the types when both are scalars: "changed, k1000, 1000 to x, number to string"; "changed, payload, object with 2 members to array with 3 items"
  - nested: "items, 2 changes inside", with `aria-expanded`
  - fold: "4 unchanged: id, payload, token, total", with `aria-expanded`
  - same: "unchanged, id, 48213"

  Values are spoken without their JSON quotes and cut at 80 characters.

- Stepping announces "Change 2 of 5" through a polite live region.
- JSON values are rendered as text nodes only, as everywhere else.

## 8. Entry points, actions and keys

`compareMode`: `id: "compare"`, label "Compare", `needsDocument: true`, lazy `CompareMode`, registered in `app/registry.ts` as `modes = [compareMode, jwtMode]`. Mode shortcuts follow rail order, so Compare takes `Alt+2` and JWT moves to `Alt+3`; `registry.test.ts`, the help dialog and TARGET.md change with it.

| Action                   | Label                       | Shortcut        | Where                                                                                                                     |
| ------------------------ | --------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `compare.open`           | Compare with…               |                 | palette, View toolbar overflow; `when` a document is open. Sets the left side to the active document and goes to Compare. |
| `compare.run`            | Compare                     | `Mod+Enter`     | bound by the inputs                                                                                                       |
| `compare.nextChange`     | Next change                 | `Alt+ArrowDown` | bound by the result                                                                                                       |
| `compare.previousChange` | Previous change             | `Alt+ArrowUp`   | bound by the result                                                                                                       |
| `compare.onlyChanges`    | Turn Only changes on or off | `Alt+O`         | bound by the split result                                                                                                 |
| `compare.editInputs`     | Edit inputs                 |                 | palette (store-run, so it works from the identical state too); `Escape` is handled by the Compare section itself          |
| `compare.swap`           | Swap sides                  |                 | palette                                                                                                                   |
| `compare.copyPatch`      | Copy as JSON Patch          |                 | palette; `when` there is a result with changes                                                                            |

**The three Alt shortcuts are the tree's, on purpose.** The mockup's table gives Compare the tree's keys ("same key as Only matches"), and `registry.test.ts` today fails on any shortcut used twice. The rule becomes: a shortcut may be used by `tree` and `compare` both, and by no other pair, for exactly `Alt+ArrowDown`, `Alt+ArrowUp` and `Alt+O`. It is safe because none of these actions has a `run`: each is bound by its mounted component, `Workspace` mounts either a mode or the document view and never both, and `actionForKey` takes the first action that is available. The compare namespace becomes `Mod+Enter`, `Alt+ArrowUp/Down`, `Alt+O`. A test presses `Alt+ArrowDown` in Compare while a tree search has matches and expects the next change. Letters go through `shortcutOf`, which reads `event.code`, so Option on macOS works.

Rejected: new keys for Compare (`Alt+N`, `Alt+P`, `Alt+U`). It keeps the test rule untouched, but the same three ideas (next, previous, show only what matters) would have two sets of keys in one app, against the approved table. If review refuses the shared rule, these are the fallback.

Unmodified keys are handled by the result list, not the registry, as the tree does: Up, Down, PageUp, PageDown, Home, End move; Right opens a container or a fold, or moves into it; Left closes it or moves to its parent or header; Enter and Space toggle; `Escape`, handled on the whole Compare section, goes back to the inputs from a result or the identical state and cancels a run in flight, unless a dialog or the palette is open or the event was already handled. Focus never falls to the page: a new result focuses its first change, the identical state focuses Edit inputs, Cancel takes focus from Compare while running, and back on the inputs the right box takes it. The active row is scrolled in whenever it moves but takes focus only on a step, a key or a new result, so turning Only changes off leaves focus on the chip. When the active row is scrolled out of the mounted rows another row is the tab stop, as in the tree, and the list itself keeps focus so its keys still work.

## 9. Differences from the mockup

1. **Array wording.** "Arrays compare by position" and "arrays by position" become "array items matched in order" (section 2). The example frames do not change.
2. **Folds stay where the members are.** The mockup shows one "4 unchanged: id, payload, token, total" at the end of the root. Here a fold is a run of neighbours, so the root reads "1 unchanged: id", the changes, then "3 unchanged: payload, token, total". Collecting them at the end would move rows when a fold opens or Only changes turns off.
3. **Every container with changes has a header row.** The mockup skips the `customer` row and labels its fold "customer.name"; here `▾ "customer" {3}` is a row and its fold says "name".
4. **The identical line does not say "the right side is minified"**; it says formatting differs.
5. **Unchanged containers do not open** in Compare (section 4.2).

## 10. Decision 4: test plan

### Core (`packages/core/src/compare.test.ts`, `diff.test.ts`)

Semantics:

1. Equal values in a different key order and different whitespace → `root` null, `keyOrderDiffers` true.
2. `79.0` against `79`, `1e2` against `100`, `-0` against `0` → one `changed` each.
3. `"79"` against `79` → `changed` (fails today). `1` against `[1]` → `changed` (fails today).
4. `{"a":null}` against `{}` → one `removed` with value `null`; `{}` against `{"a":null}` → one `added`; `{"a":null}` against `{"a":null}` → equal.
5. Object against array at a member, and at the root → one `changed`, no children; the reverse too.
6. Scalar against container, `null` against `false`, `""` against `null` → `changed`.
7. Nested change three levels down → `nested` chain with `changes` 1 at each level; siblings are runs.
8. Member order: left order, and a right-only name lands after its right neighbour (`{a,c}` against `{a,b,c}` → `a`, `b`, `c`).
9. Runs: a 10,000-element array with one edit has three children; a run's `keys` or `leftStart`/`rightStart`/`count` are right.
10. `summary` and `values` on the mockup's example: 3 changed, 1 added, 1 removed.
11. Plain JS numbers and `LosslessNumber`s both work.

Alignment (`alignArrays`, exported for the tests):

12. Insert at the head of 3 records → one `added` at right index 0, three unchanged (4 changes today).
13. Insert in the middle, remove at the head, remove in the middle, append, truncate.
14. One record edited in place (same counts) → one `nested` pair.
15. Insert at the head and edit the old first record, in one gap (`[A,B]` against `[X,A′,B]`) → `X` added, `A` nested.
16. `[A,B]` against `[X,A′]` → `X` added, `A` nested, `B` removed.
17. A record with more than half its fields changed, same counts → still paired by position; with different counts → removed and added.
18. Moved element `[A,B,C]` against `[B,C,A]` → `A` removed and `A` added, never equal. A reversed array is not equal.
19. Duplicates: `[A,A,B]` against `[A,B]` → one `removed`; `[1,1,1]` against `[1,1]`; `[A,B,A]` against `[A,A]`; the tie order is pinned.
20. Scalars: `["a","b"]` against `["a","c"]` → `changed` at 1; `["x","b"]` against `["b","y"]` → `x` removed, `y` added.
21. Mixed types inside an array: `[1,{}]` against `[1,[]]` → `changed` at 1.
22. Arrays of arrays: an inner array edited is a `nested` pair.
23. Above the cap: 1,000 unique records with one inserted at 500 → one `added` (anchors). 1,000 elements of two repeated scalars with an insert → falls back to position, and the result is still correct as a patch.
24. `dpCells: 0` forces the large path, so its branches run on small inputs.
25. A forced hash collision (inject the hash function, or two crafted values) never produces a wrong equal.
26. An empty array on either side; both empty.

Patch:

27. Property test over generated pairs (nested objects and arrays, inserts, deletes, edits, type changes, numbers as text): `applyJsonPatch(left, comparisonToPatch(compareJson(left, right)))` equals `right`, and `compareJson` of the result with `right` is null.
28. Fixed cases: the array order of operations (removes high to low, adds low to high, then nested at right indexes); a nested change under a shifted index; a root replace has the path `""`; names with `/` and `~` are escaped.
29. `applyJsonPatch`: `replace` in an array replaces (`[1,2,3,4]` → `[1,4]` round trip), `replace` at `""`.
30. `diffJson` keeps its two existing tests and now reports one `add` for case 12.

Benchmark (`large-data.bench.ts`, not a gate): two 32 MB record arrays with 1% edits and 0.1% inserts; record time and peak heap, and move `dpCells` if needed.

### Worker (`compare-ops.test.ts`, `layout.test.ts`; plain functions and `fakeWorker`)

31. `check`: valid text; invalid text returns the same `ParseIssue` (message, line, column) as `openDocument` gives for the same text, on three fixtures including the mockup's missing comma.
32. `run` on Blobs: summary, values, row counts; a JSONL side compares as its array of records; a side above its share rejects with `TooLargeError`; a side with too many values rejects with the `loadValue` message; progress goes left, right, diff.
33. Split rows for the mockup's example with Only changes on match section 9's reading of c2, row by row (kinds, depths, labels, gaps).
34. `setFold` on a run: the count grows by `count`, members follow the header, ids are stable, closing restores the rows. On a `nested` row: its subtree disappears and `locate` into it reopens it.
35. `setOnlyChanges(false)`: no fold rows, every member present; `keep` returns the same row's new index.
36. `rows` windows at the start, across a page boundary, past the end; a run of 1,000,000 members is read at offset 999,990 without listing the run (assert on time or on a counter of visited members).
37. `locate(k)` for every k equals the index of that change in a full read, in both layouts; `step` from a fold and from a nested row, both directions, null at the ends.
38. Unified rows: 3 for changed, 2 for added and removed, `last` set, paths as JSONPath.
39. `detail`: both paths when the indexes differ; `number-text` and `type` notes; values cut at 8 KiB with `cut`.
40. `value` and `patch`: text; `TooLargeError` above 2 MiB; `patch` applied to the left value gives the right.
41. Results are `Plain` (the op map compiles) and hold no `LosslessNumber`.

### Store (`store/compare.test.ts`)

42. `runCompare` passes each side's Blob, format and share of the limit; a text side is wrapped in a Blob.
43. A second `runCompare` ends the first session; `resetCompare`, closing a compared document and `clearLocalData` end it; `cancelCompare` returns to the inputs.
44. `swapCompareSides` after a result runs again with the sides exchanged.
45. A compared document that is edited marks the result stale and keeps the session (rows and `patch` still answer); closing one ends it (43). Changing a side during a run ends the run and returns to the inputs; an ended session rejects calls without starting a worker.

### Components (`features/compare/*.test.tsx`, with `fakeWorker`)

46. **c1**: Left defaults to the active document and says "Valid"; Right shows the prompt and "Nothing leaves this browser."; Compare is disabled; the status line is "Left 577 B · Right empty"; "Use orders-v2.json" selects that tab.
47. Paste with focus anywhere on the page fills the right box and does not open a document; a paste above 2 MiB opens a tab and selects it; a file dropped on the right box opens a tab and does not reach the shell's drop zone.
48. **c4**: invalid text keeps the text, shows "1 problem", "Line 4, column 3: …" in Raw's words and "Right side is not valid JSON"; Compare stays disabled; fixing the text enables it. An invalid document on the left shows its issue.
49. `Mod+Enter` from the left select and from the right box runs the comparison; while running the button is Cancel and Cancel returns to the inputs.
50. **c5**: two fake Blobs of 312 MB and 309 MB show the banner with both sizes and the limit, no worker is spawned, the boxes say "Not loaded"; raising the limit in the store enables Compare when it fits.
51. **c2**: pills with marks and words; Only changes pressed; "Change 1 of 5"; the rows of the example; gap cells have the hatch class and no text; the focused change has the accent edge and the details show `$.status`, both values and the three copy buttons.
52. Next and previous: `Alt+ArrowDown` moves to change 2, focuses its row and scrolls it in; the buttons disable at the ends; with a tree search still holding matches the key runs Compare's action; on macOS `Alt+O` (code `KeyO`, key `ø`) toggles Only changes.
53. A fold opens with Enter and with a click and closes with Left; focus stays on the header. Arrow keys follow the tree's rules.
54. `Escape` returns to the inputs with both sides kept; with the palette open it closes the palette only.
55. Copy path, Copy left, Copy right and Copy as JSON Patch write the expected text (clipboard stub); Copy left is disabled on an added change; an over-limit patch shows its size.
56. Swap after a result shows the mirrored summary (added and removed exchanged).
57. **c3**: "The two documents have the same 23 values.", the formatting line for each of the three cases, "0 changes", Edit inputs.
58. **c6**: with the content box at 400 px the list is the unified one: five cards with path, `−` and `+` lines; the same keys step; the compact summary shows; resizing to 900 px keeps the current change.
59. Accessibility: each row's `aria-label` reads as in section 7; marks are `aria-hidden`; the live region announces "Change 2 of 5"; no value is set through `innerHTML` (a value of `<img onerror>` renders as text).
60. `registry.test.ts`: `compare` is a mode between View and JWT; `Alt+2` is Compare and `Alt+3` JWT; the shared-shortcut rule allows exactly the three tree and compare pairs and still fails any other duplicate; `compare.open` is in the palette and the View overflow.

### Whole extension

61. `tests/acceptance_extension.py` gains a Compare journey: open the sample, "Compare with…", paste an edited copy, compare, step, copy the patch, then the same at 400 px. `tests/smoke_extension.py` checks the mode mounts and its worker starts under the real CSP.

## 11. Files, docs and budget

- `packages/core/src/compare.ts`, `compare.test.ts`; fixes in `diff.ts`; export from `index.ts`.
- `apps/extension/src/features/compare/`: `index.ts` (`compareMode`, `compareActions`), `CompareMode.tsx`, `Inputs.tsx`, `SideBox.tsx`, `Result.tsx`, `SplitRow.tsx`, `ChangeCards.tsx`, `ChangeDetails.tsx`, `Identical.tsx`, `compare-ops.ts`, `layout.ts`, `compare.worker.ts`, `spawn.ts`, `row-pages.ts`, `view-state.ts`, `compare.css`, and their tests. Test hooks: `compare-left`, `compare-right`, `compare-run`, `compare-summary` (already in TARGET.md), plus `compare-rows`, `compare-cards`, `compare-details`.
- `apps/extension/src/store/compare.ts`; `app/registry.ts` and `registry.test.ts`.
- `docs/architecture/ownership.json`: the `compare` key gains `packages/core/src/compare` and `packages/core/src/diff`.
- `docs/design/DECISIONS.md`: first-release scope gains Compare (approved from frames c1 to c6, built); the "out of the first release" sentence loses it; decision 4 notes that ignore-array-order is not built.
- `docs/architecture/TARGET.md`: the compare entry of section 4, the slice and worker notes of section 3, the shortcut table (compare row, the shared rule, modes on `Alt+2` and `Alt+3`), the test-hook list.
- `docs/STATUS.md` and `docs/TESTING.md`: Compare with the tests above as evidence; nothing is claimed without one.
- `scripts/bundle-budget.mjs`: two new chunks, the lazy mode (`features-compare`) and the worker (`worker-compare`, which carries the core comparison, `loadValue` and the parser). The page imports only types from `compare-ops.ts` and `@json-workbench/core`, so neither reaches the entry chunk; a test or the budget's entry gate should fail if it does. Limits are set from `npm run bundle:budget -- --ratchet` at measured plus about 10%.

Targets for the build to check: no main-thread task over 50 ms while scrolling or stepping a result of a 64 MB pair; a fold or Only changes toggle answered within 100 ms; the page's heap does not grow with the size of the documents.
