import { LIMITS, type DocumentModel } from "../../platform/types";

type Sized = Pick<DocumentModel, "bytes" | "inEditor">;

/**
 * Raw is the read-only pager, not the editor, above LIMITS.rawEditChars,
 * unless the editor holds the document ("Edit anyway", or an edit made it
 * grow): it is never swapped for the pager while it is edited. Above
 * LIMITS.rawEditAnywayBytes it is always paged.
 */
export const isPaged = (doc: Sized) =>
  doc.bytes > LIMITS.rawEditAnywayBytes ||
  (doc.bytes > LIMITS.rawEditChars && doc.inEditor !== true);

/** The pager may hand the document to the editor: it is JSON text the editor can take. */
export const canEditAnyway = (doc: Pick<DocumentModel, "bytes" | "format">) =>
  doc.format !== "yaml" && doc.bytes <= LIMITS.rawEditAnywayBytes;
