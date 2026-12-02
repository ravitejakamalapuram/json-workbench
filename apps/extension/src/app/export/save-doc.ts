// Save and Save as. Chrome's save picker writes the file where the user
// chooses and hands back a handle, so the next Save writes it again without
// asking. Where there is no picker, or the write fails, the text downloads.
import { indexedFormat } from "../../platform/formats";
import type { AppState, DocFormat, DocumentModel } from "../../platform/types";
import { exportName, saveFile } from "./save-file";

type SavePicker = (options: {
  readonly suggestedName: string;
}) => Promise<FileSystemFileHandle>;

/** The name Save suggests: the document's, with the extension of the text it holds ("config.yaml" holds JSON, so "config.json"). */
export function saveName(name: string, format: DocFormat): string {
  return exportName(name, indexedFormat(format));
}

/** A YAML input holds its JSON conversion only once indexing settles, or after an edit. */
function holdsYaml(doc: DocumentModel): boolean {
  return (
    doc.format === "yaml" &&
    !doc.edited &&
    doc.status.kind !== "ready" &&
    doc.status.kind !== "invalid"
  );
}

/** One save per document at a time: a second picker is refused, and two writes to one file race. */
const inFlight = new Map<string, Promise<boolean>>();

/**
 * Saves the document's current text. Returns false when the user cancelled
 * the picker, so a closing tab stays open. A save asked for while one runs
 * gets that save's answer.
 */
export function saveDocument(
  state: AppState,
  id: string,
  saveAs = false,
): Promise<boolean> {
  const running = inFlight.get(id);
  if (running) return running;
  const saving = save(state, id, saveAs).finally(() => inFlight.delete(id));
  inFlight.set(id, saving);
  return saving;
}

async function save(
  state: AppState,
  id: string,
  saveAs: boolean,
): Promise<boolean> {
  const doc = state.docs.find((d) => d.id === id);
  if (!doc) return false;
  const { source } = doc;
  const name = holdsYaml(doc) ? doc.name : saveName(doc.name, doc.format);
  let handle = saveAs ? undefined : doc.handle;
  const pick = (globalThis as { showSaveFilePicker?: SavePicker })
    .showSaveFilePicker;
  if (!handle && pick)
    try {
      handle = await pick({ suggestedName: name });
    } catch (error) {
      if ((error as Error).name === "AbortError") return false;
      handle = undefined;
    }
  if (handle)
    try {
      const writable = await handle.createWritable();
      await writable.write(source);
      await writable.close();
      state.markSaved(id, source, handle.name, handle);
      return true;
    } catch {
      // Permission refused or the disk failed: the download still keeps the text.
    }
  saveFile(source, name);
  state.markSaved(id, source, name);
  return true;
}
