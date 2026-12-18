// The rows and details the compare worker sends (docs/design/compare.md,
// sections 4.2 and 6). Plain types only: values never cross the boundary.
import type { NodeKind } from "../../platform/types";

export type Layout = "split" | "unified";
export type ChangeKind = "changed" | "added" | "removed";

/** One side of a split row. */
export type CompareCell = {
  /** The member name as JSON ("\"status\""), the array index ("3"), or null at the root. */
  readonly label: string | null;
  /** Scalar text, or a container summary such as `{3} "sku": "GC-010"…` or `[4]`; cut at LIMITS.previewChars. */
  readonly text: string;
  readonly type: NodeKind;
};

export type SplitRow =
  /** A container with changes inside. Not a change. */
  | {
      readonly kind: "nested";
      readonly id: string;
      readonly depth: number;
      readonly open: boolean;
      readonly changes: number;
      readonly left: CompareCell;
      readonly right: CompareCell;
    }
  /** A change. `left` is null for added, `right` for removed: that side is the hatched gap. */
  | {
      readonly kind: ChangeKind;
      readonly id: string;
      readonly depth: number;
      readonly change: number;
      readonly left: CompareCell | null;
      readonly right: CompareCell | null;
    }
  /** The header of an unchanged run, shown while Only changes is on. */
  | {
      readonly kind: "fold";
      readonly id: string;
      readonly depth: number;
      readonly open: boolean;
      readonly count: number;
      /** "id, payload, token, total", cut with "…". */
      readonly names: string;
    }
  /** One unchanged member, shown when its run is open or Only changes is off. */
  | {
      readonly kind: "same";
      readonly id: string;
      readonly depth: number;
      readonly left: CompareCell;
      readonly right: CompareCell;
    };

/** The narrow list: each change is a path line and one or two value lines, drawn as one card. */
export type UnifiedRow =
  | {
      readonly kind: "path";
      readonly change: number;
      readonly path: string;
      readonly of: ChangeKind;
    }
  | {
      readonly kind: "left" | "right";
      readonly change: number;
      readonly text: string;
      readonly type: NodeKind;
      readonly last: boolean;
    };

export type CompareRow = SplitRow | UnifiedRow;

export type RowCounts = {
  readonly split: number;
  readonly unified: number;
  /** Changes whenever the rows do, so cached pages of an older layout are dropped. */
  readonly version: number;
};

export type ChangeDetail = {
  readonly change: number;
  readonly kind: ChangeKind;
  /** JSONPath, as the tree shows paths ("$.items[0].price"). null on the side that has nothing. */
  readonly leftPath: string | null;
  readonly rightPath: string | null;
  /** Pretty JSON cut at 8 KiB, for the number note; the details show the whole value from valueText. */
  readonly left: { readonly text: string; readonly cut: boolean } | null;
  readonly right: { readonly text: string; readonly cut: boolean } | null;
  readonly leftType: NodeKind | null;
  readonly rightType: NodeKind | null;
  /** Why this counts, when that is not obvious. */
  readonly note?: "number-text" | "type";
};

export type RunResult = {
  readonly summary: {
    readonly changed: number;
    readonly added: number;
    readonly removed: number;
  };
  readonly values: { readonly left: number; readonly right: number };
  readonly rows: RowCounts;
  /** For the identical state: what differed that did not count. */
  readonly keyOrderDiffers: boolean;
  /** null when only selected values were compared, so their text was not checked. */
  readonly textDiffers: boolean | null;
};
