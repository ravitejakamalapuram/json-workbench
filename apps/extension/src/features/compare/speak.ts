// How each row reads to a screen reader (docs/design/compare.md, section 7):
// "changed, status, paid to refunded". Values are spoken without their JSON
// quotes and cut at 80 characters; the visible marks are aria-hidden.
import type { CompareCell, SplitRow } from "./rows";

const MOST = 80;

function name(cell: CompareCell | null): string {
  const label = cell?.label;
  if (label === null || label === undefined) return "root";
  return label.startsWith('"')
    ? label.slice(1, label.endsWith('"') ? -1 : undefined)
    : `item ${label}`;
}

export function spokenValue(cell: CompareCell): string {
  const count = /^[[{](\d+)[\]}]/.exec(cell.text)?.[1];
  if (cell.type === "object")
    return `object with ${count} member${count === "1" ? "" : "s"}`;
  if (cell.type === "array")
    return `array with ${count} item${count === "1" ? "" : "s"}`;
  let text = cell.text;
  if (cell.type === "string") text = text.replace(/^"/, "").replace(/"$/, "");
  return text.length > MOST ? `${text.slice(0, MOST)}…` : text;
}

export function rowLabel(row: SplitRow): string {
  switch (row.kind) {
    case "nested":
      return `${name(row.right)}, ${row.changes} change${row.changes === 1 ? "" : "s"} inside`;
    case "fold":
      return `${row.count} unchanged: ${row.names}`;
    case "same":
      return `unchanged, ${name(row.left)}, ${spokenValue(row.left)}`;
    case "added":
      return `added, ${name(row.right)}, ${row.right ? spokenValue(row.right) : ""}`;
    case "removed":
      return `removed, ${name(row.left)}, ${row.left ? spokenValue(row.left) : ""}`;
    default: {
      const { left, right } = row;
      if (!left || !right) return `changed, ${name(left ?? right)}`;
      const values = `${spokenValue(left)} to ${spokenValue(right)}`;
      // A container already says its type; two scalars need it ("79" to 79).
      const scalars = ![left.type, right.type].some(
        (type) => type === "object" || type === "array",
      );
      const types =
        left.type !== right.type && scalars
          ? `, ${left.type} to ${right.type}`
          : "";
      return `changed, ${name(right)}, ${values}${types}`;
    }
  }
}

/** The mark drawn before a change; color is extra. */
export const MARKS = { changed: "~", added: "+", removed: "−" } as const;
