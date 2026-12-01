// One 28 px row of the side-by-side list: a left and a right cell in one
// element, so the two columns cannot scroll apart. JSON reaches the DOM only
// as React text.
import type { CSSProperties, Ref } from "react";
import type { CompareCell, SplitRow } from "./rows";
import { MARKS, rowLabel } from "./speak";

type SplitRowProps = {
  readonly row: SplitRow | undefined;
  readonly active: boolean;
  /** The list's one tab stop: the active row, or a stand-in while it is scrolled away. */
  readonly tabStop: boolean;
  readonly focusRef: Ref<HTMLDivElement> | undefined;
  readonly onSelect: () => void;
  readonly onToggle: () => void;
};

function Cell({
  cell,
  row,
  onToggle,
}: {
  readonly cell: CompareCell | null;
  readonly row: Exclude<SplitRow, { kind: "fold" }>;
  readonly onToggle: () => void;
}) {
  const style = { "--level": row.depth } as CSSProperties;
  if (!cell) return <span className="compare-cell" data-gap="" style={style} />;
  const container = cell.type === "object" || cell.type === "array";
  return (
    <span className="compare-cell" style={style}>
      {row.kind === "nested" ? (
        <span
          className="compare-toggle"
          data-open={row.open ? "" : undefined}
          aria-hidden="true"
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
        />
      ) : row.kind !== "same" ? (
        <span className="compare-mark" aria-hidden="true">
          {MARKS[row.kind]}
        </span>
      ) : null}
      {cell.label !== null && (
        <>
          <span className="compare-key">{cell.label}</span>
          {!container && <span className="compare-punct">:</span>}
        </>
      )}
      <span className={`compare-value compare-${cell.type}`}>{cell.text}</span>
    </span>
  );
}

export function SplitRowView({
  row,
  active,
  tabStop,
  focusRef,
  onSelect,
  onToggle,
}: SplitRowProps) {
  const common = {
    role: "treeitem",
    className: "compare-row",
    "aria-selected": active,
    tabIndex: tabStop ? 0 : -1,
    ref: active ? focusRef : undefined,
    "data-active": active ? "" : undefined,
    // A stand-in tab stop reached with Tab becomes the active row, so the keys start from it.
    onFocus: active ? undefined : onSelect,
  } as const;
  if (!row)
    return (
      <div {...common} aria-busy="true" aria-label="Loading">
        <span className="compare-cell muted">…</span>
      </div>
    );
  const level = row.depth + 1;
  if (row.kind === "fold")
    return (
      <div
        {...common}
        data-kind="fold"
        aria-level={level}
        aria-expanded={row.open}
        aria-label={rowLabel(row)}
        onClick={() => {
          onSelect();
          onToggle();
        }}
      >
        <span
          className="compare-fold"
          style={{ "--level": row.depth } as CSSProperties}
        >
          <span aria-hidden="true">{row.open ? "▾" : "▸"}</span> {row.count}{" "}
          unchanged: {row.names}
        </span>
      </div>
    );
  return (
    <div
      {...common}
      data-kind={row.kind}
      data-testid={"change" in row ? "compare-change" : undefined}
      aria-level={level}
      aria-expanded={row.kind === "nested" ? row.open : undefined}
      aria-label={rowLabel(row)}
      onClick={onSelect}
    >
      <Cell cell={row.left} row={row} onToggle={onToggle} />
      <Cell cell={row.right} row={row} onToggle={onToggle} />
    </div>
  );
}
