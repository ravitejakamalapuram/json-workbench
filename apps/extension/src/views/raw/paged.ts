import { LIMITS, type DocId, type DocumentModel } from "../../platform/types";

type Sized = Pick<DocumentModel, "id" | "bytes">;

/** The documents the editor has held: they stay in it however they grow, up to LIMITS.rawEditAnywayBytes. */
const edited = new Set<DocId>();

/** The editor holds the document from now on (it opened in it, or "Edit anyway" was chosen). */
export const holdInEditor = (id: DocId) => void edited.add(id);

/**
 * Raw is the read-only pager, not the editor, above LIMITS.rawEditChars,
 * unless the editor already holds the document: it is never swapped for the
 * pager while it is edited. Above LIMITS.rawEditAnywayBytes it is always paged.
 */
export const isPaged = (doc: Sized) =>
  doc.bytes > LIMITS.rawEditAnywayBytes ||
  (doc.bytes > LIMITS.rawEditChars && !edited.has(doc.id));

/** The pager may hand the document to the editor: it is JSON text the editor can take. */
export const canEditAnyway = (doc: Sized & Pick<DocumentModel, "format">) =>
  doc.format !== "yaml" && doc.bytes <= LIMITS.rawEditAnywayBytes;
