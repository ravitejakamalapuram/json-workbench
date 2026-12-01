// What each input box knows about its side: the Blob it would compare, its
// size and whether it is valid, from the document's status or the checker.
import type { DocumentModel, ParseIssue } from "../../platform/types";
import type { CompareSide } from "../../store/compare";
import type { Check } from "./use-check";

export type SideState = Check | { readonly kind: "missing" };

export function docOf(
  side: CompareSide,
  docs: readonly DocumentModel[],
): DocumentModel | undefined {
  return side.kind === "doc"
    ? docs.find((d) => d.id === side.docId)
    : undefined;
}

export function sideState(
  side: CompareSide,
  docs: readonly DocumentModel[],
  check: Check,
): SideState {
  if (side.kind === "text") return check;
  const doc = docOf(side, docs);
  if (!doc) return { kind: "missing" };
  const { status } = doc;
  if (status.kind === "ready") return { kind: "valid" };
  if (status.kind === "invalid")
    return status.issues[0]
      ? { kind: "invalid", issue: status.issues[0] }
      : { kind: "failed", message: "This document is not valid JSON." };
  if (status.kind === "failed")
    return { kind: "failed", message: status.message };
  return { kind: "checking" };
}

/** UTF-8 bytes, as the memory limit counts them. */
export function sideBytes(
  side: CompareSide,
  docs: readonly DocumentModel[],
): number {
  if (side.kind === "text") return new TextEncoder().encode(side.text).length;
  return docOf(side, docs)?.source.size ?? 0;
}

/** The parser's message as a sentence, as Raw words it (views/raw/ProblemDetails.tsx). */
export const sentence = (message: string) =>
  message.endsWith(".") ? message : `${message}.`;

/** "Line 4, column 3: Expected ',' or '}' after property value." */
export const issueLine = (issue: ParseIssue) =>
  `Line ${issue.line.toLocaleString("en-US")}, column ${issue.column.toLocaleString("en-US")}: ${sentence(issue.message)}`;

/** "577 B" under a kilobyte, else as the rest of the app writes sizes. */
export function bytesText(
  bytes: number,
  sizeText: (n: number) => string,
): string {
  return bytes < 1024 ? `${bytes} B` : sizeText(bytes);
}
