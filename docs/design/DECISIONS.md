# Design decisions: UI rebuild

Decided with the product owner on 2026-10-23, one at a time, each with a recommendation. They are the inputs of `docs/architecture/TARGET.md`; where a decision needed an architecture record, the ADR is named. A change to any of them is a new decision recorded here, not an edit of the old line.

## Product answers

- **DuckDB SQL**: removed from the default build; an optional add-on is allowed but not planned (ADR 0006).
- **Full-tab workbench**: added alongside the side panel. It is the same `index.html` opened with `?surface=tab`.
- **Store status**: the extension is published on the Chrome Web Store (the "draft" in `app-metadata.json` is stale), so every permission change is a user-visible update.
- **Goal**: a portfolio-grade codebase, delivered as soon as possible; no fixed deadline.

## Feature decisions

1. **In-page JSON formatter**: keep and redesign (item `content`), inside a closed shadow root, Lumen colors, text nodes only.
2. **Views**: Tree, Raw and Table. No graph view.
3. **Raw editor**: CodeMirror 6 replaces Monaco (ADR 0004).
4. **Diff**: a full two-pane Compare mode with highlights, ignore-key-order and ignore-array-order toggles, and RFC 6902 patch export. Built in the first release with key order always ignored and arrays matched in order; the ignore-array-order toggle is not built (`docs/design/compare.md`).
5. **Transform pipeline**: kept, behind a Transform mode.
6. **Query engines**: jq (lazy WASM) and JSONata stay.
7. **Schema**: validate and infer stay, with inline error markers in Tree and Raw.
8. **Structure insights**: merged into Tree and Table as a details section; no separate panel.
9. **Codegen**: pipeline-to-code is replaced by types from JSON, TypeScript and Zod first.
10. **Rule-based assistant**: removed from the UI. Opt-in AI is revisited after the redesign ships.
11. **Network capture**: the `debugger` permission is dropped; a DevTools panel lists JSON responses instead (ADR 0005).
12. **Active tab import**: reads the rendered page text through `scripting`; the credentialed re-fetch is dropped once big-number fidelity of the rendered path is verified (ADR 0005).
13. **JWT**: decode only, no signature verification.
14. **Embedded JSON in strings**: an inline "Expand as JSON" on string rows, plus expand all.
15. **Formats**: YAML in and out is added; JSON, JSONL, NDJSON, CSV and TSV stay (CSV and TSV as export only).
16. **Command palette and shortcuts**: `Mod+K` opens a palette, and every shortcut comes from one action registry.
17. **CLI and VS Code packages**: frozen. They keep building and passing CI; no new features.
18. **UI architecture**: React with a Zustand store in slices (document, view, compare, transform, settings) and small tested components (ADR 0003).

## Visual design: Lumen v3

The first mockups were judged "not great": the content, formats and tabs were right, the look was not. The brief became very simple, easy on the eyes, developer-friendly, with better colors, and the references the owner liked were Postman and jsondiff.com.

Lumen v3 (tokens in `docs/design/lumen/tokens.json`, mockups in `docs/design/mockups/`, generated into `apps/extension/src/theme/` by `npm run gen:tokens`):

- Light first: white canvas, a `#f6f6f7` rail, one orange accent (`#c2410c`). Dark is the secondary theme with the same structure.
- Muted syntax colors, hairlines instead of boxes, Inter for UI text and JetBrains Mono for code, both bundled (no font requests).
- Layout: a 208 px left rail (modes, then recent files), a document tab strip, a toolbar row with the Tree, Raw and Table tabs on the left and view controls on the right, and a details panel on the right. Rows are 28 px everywhere.
- Compare is two input boxes, a Compare button and a semantic diff below.
- Dialogs dim the page with the `scrim` token, which darkens in both themes (the first build used a light overlay that lightened the dark theme).
- In the side panel (about 400 px) the rail becomes a top mode strip below 640 px and the details panel becomes an overlay.

Approved for build on 2026-10-23.

## First release scope (2026-11-27)

The owner chose a simple first release over parity with the version on the Store, which they found complex and hard to follow. Features are built one at a time, in this order, each shown before the next starts:

1. Shell: open, paste or drop a file, the command palette and shortcuts, settings, export.
2. Tree view, including "Expand as JSON" for JSON inside strings.
3. Raw editor.
4. Large files: the range index, so files up to 1 GB open (the memory index alone refuses files over 2 MB).
5. JWT decode.
6. YAML in and out.

7. JSONPath query in the tree search (approved 2026-12 from the query mockups, frames q1 to q7): a "$" toggle runs the search text as RFC 9535 JSONPath with the core evaluator in a disposable worker, up to the memory limit; "Only matches" (text or JSONPath) hides branches without a hit; a "Query results · N" details section, above Selected, lists the paths with Copy results and Open as new tab. Shipped in this build. Choices made in review: hits and results are listed in text order (an object lists integer-like keys first, which the RFC leaves open); Copy results and Open as new tab read the listed results' values by pointer rather than run the query again, and refuse output over the memory limit; under Only matches a hit that is a container shows open one level; the palette labels say "Turn ... on or off" since the palette shows no toggle state; on macOS the query's Alt shortcuts (Alt+J, Alt+O, Alt+Shift+C) do not fire from a text field where Option types a character, so Copy results from the focused search box is by button or palette there; the app's view and mode shortcuts still do. Under Only matches, a text search filters once it ends rather than on each batch of hits; closing the search row turns Only matches off, and in the row Escape clears the query before it closes. A JSONPath reference (added 2026-12 on the owner's request) opens only on request, from the "?" beside "$" (shown while $ is on, in the scope menu's room), the examples' "JSONPath syntax" link (q2) or the palette, with no shortcut since none free is safe in a macOS text field; its entries are tested against the engine, and a query from another dialect (a script, =~, arithmetic) fails with a message naming the RFC way. It loads apart (features-query); its openers took the entry budget from 103 to 104 KB. Not done: a marker on hits other than the current one (the current hit is the selected row); the no-match banner's second line naming the values present (q4); the "Source" block and the lossless-number note on the opened results tab (q6).

8. Compare, a side-by-side semantic diff (approved 2026-12 from the query and compare mockups, frames c1 to c6; built to `docs/design/compare.md`): a rail mode between View and JWT, two inputs (an open tab on the left; a paste, a dropped or opened file, or another tab on the right) with validity in Raw's words, the size guard on the memory limit, and a result with Only changes, Change k of N stepping, details, Copy as JSON Patch and Swap, which becomes a unified list of change cards below 720 px. Array items are matched in order (an inserted record is one added row, a moved one is removed and added); ignore-array-order, a text diff, editing and three-way compare are not built (decision 4 stands for array order only as "not built").

Transform, Types, Table, field insights, schema, the in-page viewer and tab import with the DevTools panel are out of the first release. One narrow form of tab import was approved on 2026-12-02: clicking the toolbar icon on a page showing a JSON response opens that page in the side panel (`activeTab` and `scripting`, no host permissions; TARGET.md 3.6, "Open this page"). Their stubs stay in the tree and are not registered, so nothing unfinished shows in the UI. Each one returns only after the owner approves it again. Features that the Store version has and this release lacks are accepted as dropped.
