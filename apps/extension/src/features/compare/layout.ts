// The rows of one comparison, laid out in the worker (docs/design/compare.md,
// section 4.3). Each container keeps how many rows its subtree shows and where
// each child starts, so row i is a binary search per level; members of an
// unchanged run are addressed by arithmetic and never listed.
import {
  kindOf,
  toJsonPath,
  type DiffChild,
  type DiffNode,
  type JsonComparison,
  type JsonObject,
  type JsonValue,
  type SameRun,
} from "@json-workbench/core";
import type {
  ChangeDetail,
  ChangeKind,
  CompareCell,
  Layout,
  RowCounts,
  SplitRow,
  UnifiedRow,
} from "./rows";
import { changedText, nodeKind, sameNumber, summary } from "./text";
import { LIMITS } from "../../platform/types";

type NestedNode = Extract<DiffNode, { kind: "nested" }>;
type ChangeNode = Exclude<DiffNode, NestedNode>;
type Side = "left" | "right";

type Base = {
  readonly id: number;
  readonly depth: number;
  readonly parent: Nested | null;
  /** Position among the parent's items. */
  readonly index: number;
  /** Changes before this item in pre-order; its own ordinal for a change. */
  readonly firstChange: number;
};
type Nested = Base & {
  readonly t: "nested";
  readonly node: NestedNode;
  readonly items: Item[];
  open: boolean;
  rows: number;
  /** Row of each item counted from the first row after this node's header. */
  starts: number[];
};
type Change = Base & { readonly t: "change"; readonly node: ChangeNode };
type Run = Base & { readonly t: "run"; readonly run: SameRun; open: boolean };
type Item = Nested | Change | Run;

/** A row address: an item, and for a run the member (-1 is its header). */
type Spot = { readonly item: Item; readonly member: number };

/** Details show at most this much of each value. */
const DETAIL_CHARS = 8 * 1024;
/** Unchanged names listed on a fold row before "…". */
const FOLD_NAMES = 6;
const CARD_ROWS: Record<ChangeKind, number> = {
  changed: 3,
  added: 2,
  removed: 2,
};

export class CompareLayout {
  private readonly root: Item | null;
  private readonly byId: Item[] = [];
  private readonly changes: Change[] = [];
  /** First unified row of each change, and the total after the last. */
  private readonly cardStarts: Uint32Array;
  private onlyChanges = true;
  private version = 0;

  constructor(comparison: JsonComparison) {
    this.root = comparison.root
      ? this.build(comparison.root, null, 0, 0)
      : null;
    this.cardStarts = new Uint32Array(this.changes.length + 1);
    this.changes.forEach((change, k) => {
      this.cardStarts[k + 1] =
        this.cardStarts[k]! + CARD_ROWS[change.node.kind];
    });
    this.relayout();
  }

  private build(
    node: DiffChild,
    parent: Nested | null,
    depth: number,
    index: number,
  ): Item {
    const id = this.byId.length;
    const firstChange = this.changes.length;
    let item: Item;
    if (node.kind === "same")
      item = {
        t: "run",
        id,
        depth,
        parent,
        index,
        firstChange,
        run: node,
        open: false,
      };
    else if (node.kind !== "nested") {
      item = { t: "change", id, depth, parent, index, firstChange, node };
      this.changes.push(item);
    } else {
      const nested: Nested = {
        t: "nested",
        id,
        depth,
        parent,
        index,
        firstChange,
        node,
        items: [],
        open: true,
        rows: 1,
        starts: [],
      };
      this.byId.push(nested);
      node.children.forEach((child, at) =>
        nested.items.push(this.build(child, nested, depth + 1, at)),
      );
      return nested;
    }
    this.byId.push(item);
    return item;
  }

  private rowsOf(item: Item): number {
    if (item.t === "change") return 1;
    if (item.t === "nested") return item.rows;
    if (!this.onlyChanges) return item.run.count;
    return item.open ? 1 + item.run.count : 1;
  }

  private sum(nested: Nested) {
    let total = 0;
    nested.starts = nested.items.map((item) => {
      const start = total;
      total += this.rowsOf(item);
      return start;
    });
    nested.rows = nested.open ? 1 + total : 1;
  }

  /** Every container, children first. */
  private relayout() {
    const visit = (item: Item) => {
      if (item.t !== "nested") return;
      item.items.forEach(visit);
      this.sum(item);
    };
    if (this.root) visit(this.root);
    this.version += 1;
  }

  /** One container and its ancestors after a fold changed. */
  private resum(from: Nested | null) {
    for (let at = from; at; at = at.parent) this.sum(at);
    this.version += 1;
  }

  counts(): RowCounts {
    return {
      split: this.root ? this.rowsOf(this.root) : 0,
      unified: this.cardStarts[this.changes.length]!,
      version: this.version,
    };
  }

  private spotAt(row: number): Spot | null {
    if (!this.root || row < 0 || row >= this.rowsOf(this.root)) return null;
    let item = this.root;
    let at = row;
    for (;;) {
      if (item.t === "change") return { item, member: -1 };
      if (item.t === "run")
        return { item, member: this.onlyChanges ? at - 1 : at };
      if (at === 0) return { item, member: -1 };
      at -= 1;
      // The last item whose start is at or before the row.
      let lo = 0;
      let hi = item.items.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (item.starts[mid]! <= at) lo = mid;
        else hi = mid - 1;
      }
      at -= item.starts[lo]!;
      item = item.items[lo]!;
    }
  }

  private rowOf(item: Item, member = -1): number {
    let row = 0;
    for (let at: Item = item; at.parent; at = at.parent)
      row += 1 + at.parent.starts[at.index]!;
    if (item.t === "run" && member >= 0)
      row += (this.onlyChanges ? 1 : 0) + member;
    return row;
  }

  private find(id: string): Spot | null {
    const [itemId, member] = id.split(":");
    const item = this.byId[Number(itemId)];
    if (!item) return null;
    return { item, member: member === undefined ? -1 : Number(member) };
  }

  splitRows(offset: number, limit: number): SplitRow[] {
    const rows: SplitRow[] = [];
    const end = Math.min(offset + limit, this.counts().split);
    for (let row = Math.max(0, offset); row < end; row += 1) {
      const spot = this.spotAt(row);
      if (spot) rows.push(this.splitRow(spot));
    }
    return rows;
  }

  private splitRow({ item, member }: Spot): SplitRow {
    const id = String(item.id);
    if (item.t === "nested")
      return {
        kind: "nested",
        id,
        depth: item.depth,
        open: item.open,
        changes: item.node.changes,
        left: this.cell(item, "left", item.node.left!),
        right: this.cell(item, "right", item.node.right!),
      };
    if (item.t === "change") {
      const { node } = item;
      return {
        kind: node.kind,
        id,
        depth: item.depth,
        change: item.firstChange,
        left:
          node.left === undefined
            ? null
            : this.cell(item, "left", node.left, node.right),
        right:
          node.right === undefined
            ? null
            : this.cell(item, "right", node.right, node.left),
      };
    }
    const { run } = item;
    if (member < 0)
      return {
        kind: "fold",
        id,
        depth: item.depth,
        open: item.open,
        count: run.count,
        names: foldNames(run),
      };
    const container = item.parent!.node;
    const [left, right, leftLabel, rightLabel] = run.keys
      ? [
          (container.left as JsonObject)[run.keys[member]!]!,
          (container.right as JsonObject)[run.keys[member]!]!,
          JSON.stringify(run.keys[member]),
          JSON.stringify(run.keys[member]),
        ]
      : [
          (container.left as JsonValue[])[run.leftStart! + member]!,
          (container.right as JsonValue[])[run.rightStart! + member]!,
          String(run.leftStart! + member),
          String(run.rightStart! + member),
        ];
    return {
      kind: "same",
      id: `${id}:${member}`,
      depth: item.depth,
      left: { label: leftLabel, text: summary(left), type: nodeKind(left) },
      right: { label: rightLabel, text: summary(right), type: nodeKind(right) },
    };
  }

  private label(item: Item, side: Side): string | null {
    const { node } = item as Nested | Change;
    if (node.key !== null) return JSON.stringify(node.key);
    const index = side === "left" ? node.leftIndex : node.rightIndex;
    return index === null ? null : String(index);
  }

  /** `other` is the changed value on the far side, so two long strings show where they differ. */
  private cell(
    item: Item,
    side: Side,
    value: JsonValue,
    other?: JsonValue,
  ): CompareCell {
    return {
      label: this.label(item, side),
      text:
        typeof value === "string" && typeof other === "string"
          ? changedText(value, other, LIMITS.previewChars).text
          : summary(value),
      type: nodeKind(value),
    };
  }

  unifiedRows(offset: number, limit: number): UnifiedRow[] {
    const rows: UnifiedRow[] = [];
    const end = Math.min(offset + limit, this.counts().unified);
    for (let row = Math.max(0, offset); row < end; row += 1) {
      const change = this.cardAt(row);
      const { node } = this.changes[change]!;
      const line = row - this.cardStarts[change]!;
      const last = row === this.cardStarts[change + 1]! - 1;
      if (line === 0) {
        const path = this.path(
          change,
          node.kind === "removed" ? "left" : "right",
        )!;
        rows.push({ kind: "path", change, path, of: node.kind });
      } else {
        const side: Side =
          node.kind === "added" || line === 2 ? "right" : "left";
        const [value, other] =
          side === "left" ? [node.left!, node.right] : [node.right!, node.left];
        rows.push({
          kind: side,
          change,
          text: changedText(value, other, LIMITS.previewChars).text,
          type: nodeKind(value),
          last,
        });
      }
    }
    return rows;
  }

  private cardAt(row: number): number {
    let lo = 0;
    let hi = this.changes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cardStarts[mid]! <= row) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  setFold(id: string, open: boolean): RowCounts & { readonly row: number } {
    const spot = this.find(id);
    if (spot && spot.item.t !== "change") {
      spot.item.open = open;
      this.resum(spot.item.t === "nested" ? spot.item : spot.item.parent);
    }
    return { ...this.counts(), row: spot ? this.rowOf(spot.item) : 0 };
  }

  setOnlyChanges(
    on: boolean,
    keep: string | null,
  ): RowCounts & { readonly row: number } {
    this.onlyChanges = on;
    this.relayout();
    const spot = keep === null ? null : this.find(keep);
    let row = 0;
    if (spot) {
      // A member of a closed run is shown by its header.
      const hidden = spot.item.t === "run" && on && !spot.item.open;
      row = this.rowOf(spot.item, hidden ? -1 : spot.member);
    }
    return { ...this.counts(), row };
  }

  locate(change: number, layout: Layout): RowCounts & { readonly row: number } {
    const item = this.changes[change];
    if (!item) throw new RangeError(`No change ${change + 1}.`);
    if (layout === "unified")
      return { ...this.counts(), row: this.cardStarts[change]! };
    let closed: Nested | null = null;
    for (let at = item.parent; at; at = at.parent)
      if (!at.open) {
        at.open = true;
        closed ??= at;
      }
    if (closed) this.resum(closed);
    return { ...this.counts(), row: this.rowOf(item) };
  }

  /** The nearest change after (1) or before (-1) a row; null when there is none that way. */
  step(layout: Layout, row: number, direction: 1 | -1): number | null {
    let current: number;
    let isChange: boolean;
    if (layout === "unified") {
      if (!this.changes.length) return null;
      current = this.cardAt(row);
      isChange = true;
    } else {
      const spot = this.spotAt(row);
      if (!spot) return null;
      current = spot.item.firstChange;
      isChange = spot.item.t === "change";
    }
    const next = isChange || direction === -1 ? current + direction : current;
    return next >= 0 && next < this.changes.length ? next : null;
  }

  private path(change: number, side: Side): string | null {
    const segments: (string | number)[] = [];
    for (
      let item: Item | null = this.changes[change]!;
      item?.parent;
      item = item.parent
    ) {
      const { node } = item as Nested | Change;
      if (node.key !== null) segments.push(node.key);
      else {
        const index = side === "left" ? node.leftIndex : node.rightIndex;
        if (index === null) return null;
        segments.push(index);
      }
    }
    return toJsonPath(segments.reverse());
  }

  detail(change: number): ChangeDetail {
    const item = this.changes[change];
    if (!item) throw new RangeError(`No change ${change + 1}.`);
    const { node } = item;
    const show = (
      value: JsonValue | undefined,
      other: JsonValue | undefined,
    ) =>
      value === undefined
        ? null
        : changedText(value, other, DETAIL_CHARS, true);
    const leftType = node.left === undefined ? null : kindOf(node.left);
    const rightType = node.right === undefined ? null : kindOf(node.right);
    let note: ChangeDetail["note"];
    if (leftType && rightType && leftType !== rightType) note = "type";
    else if (
      leftType === "number" &&
      rightType === "number" &&
      sameNumber(String(node.left), String(node.right))
    )
      note = "number-text";
    return {
      change,
      kind: node.kind,
      leftPath: node.left === undefined ? null : this.path(change, "left"),
      rightPath: node.right === undefined ? null : this.path(change, "right"),
      left: show(node.left, node.right),
      right: show(node.right, node.left),
      leftType,
      rightType,
      ...(note ? { note } : {}),
    };
  }

  /** One side's whole value, for Copy left and Copy right. */
  value(change: number, side: Side): JsonValue | undefined {
    const node = this.changes[change]?.node;
    if (!node) throw new RangeError(`No change ${change + 1}.`);
    return side === "left" ? node.left : node.right;
  }
}

function foldNames(run: SameRun): string {
  const names = run.keys
    ? run.keys.slice(0, FOLD_NAMES)
    : Array.from(
        { length: Math.min(run.count, FOLD_NAMES) },
        (_, k) => `[${run.rightStart! + k}]`,
      );
  return names.join(", ") + (run.count > FOLD_NAMES ? ", …" : "");
}
