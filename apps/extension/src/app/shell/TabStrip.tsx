import { useEffect, useRef, useState } from "react";
import { useAppStore, useAppStoreApi } from "../../store";
import { Button } from "../ui/Button";
import { Kbd } from "../ui/Kbd";
import { Modal } from "../ui/Modal";
import { saveDoc } from "./actions";
import { statusLabel } from "./format";

/**
 * Open documents as a list of buttons, each with its own close button (a
 * close control inside an ARIA tab would be a nested interactive element),
 * and the command palette's button on the right. Closing a document whose
 * text was edited offers to save it first: its edits live only in memory.
 *
 * "+ New" shows the start screen in a "New tab" (no active document), so
 * paste and the sample are one click away, not only the file picker. The tab
 * is not a document: whatever opens from it takes its place, and it is never
 * saved or listed in recents.
 */
export function TabStrip() {
  const docs = useAppStore((state) => state.docs);
  const activeDocId = useAppStore((state) => state.activeDocId);
  const setActiveDocument = useAppStore((state) => state.setActiveDocument);
  const closeDocument = useAppStore((state) => state.closeDocument);
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen);
  const store = useAppStoreApi();
  const active = useRef<HTMLLIElement>(null);
  const newTab = activeDocId === null;
  const [closing, setClosing] = useState<string | null>(null);
  const anyEdited = docs.some((doc) => doc.edited);
  const closingDoc = docs.find((doc) => doc.id === closing);

  // A few documents overflow the strip in the side panel; the one shown stays in sight.
  useEffect(() => {
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeDocId]);

  // Closing the tab or the side panel would drop the edits just as silently.
  useEffect(() => {
    if (!anyEdited) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [anyEdited]);

  const close = (id: string) => {
    closeDocument(id);
    setClosing(null);
  };
  const requestClose = (id: string, edited: boolean) =>
    edited ? setClosing(id) : closeDocument(id);

  return (
    <nav className="tab-strip" aria-label="Documents">
      <ul className="tab-strip-list">
        {docs.map((doc) => {
          // The toolbar's status, for every open document: a ring while it
          // loads, a dot once valid, "!" when invalid or failed (shape, not
          // colour alone).
          const { tone, text } = statusLabel(doc);
          return (
            <li
              key={doc.id}
              ref={doc.id === activeDocId ? active : undefined}
              className="doc-tab"
              data-active={doc.id === activeDocId || undefined}
            >
              <button
                type="button"
                className="doc-tab-name"
                aria-current={doc.id === activeDocId ? "page" : undefined}
                title={text}
                onClick={() => setActiveDocument(doc.id)}
              >
                <span
                  className="doc-tab-status"
                  data-tone={tone}
                  aria-hidden="true"
                >
                  {tone === "danger" && "!"}
                </span>
                {doc.name}
                {tone === "danger" && (
                  <span className="visually-hidden">
                    {doc.status.kind === "invalid"
                      ? ", invalid"
                      : ", not loaded"}
                  </span>
                )}
                {doc.edited && (
                  <span className="doc-tab-edited" title="Unsaved changes">
                    {" •"}
                    <span className="visually-hidden">, unsaved</span>
                  </span>
                )}
              </button>
              <button
                type="button"
                className="doc-tab-close"
                aria-label={`Close ${doc.name}`}
                onClick={() => requestClose(doc.id, doc.edited)}
              >
                ×
              </button>
            </li>
          );
        })}
        {newTab && (
          <li ref={active} className="doc-tab" data-active>
            <button type="button" className="doc-tab-name" aria-current="page">
              New tab
            </button>
            <button
              type="button"
              className="doc-tab-close"
              aria-label="Close New tab"
              onClick={() => setActiveDocument(docs.at(-1)?.id ?? null)}
            >
              ×
            </button>
          </li>
        )}
        <li>
          <button
            type="button"
            className="doc-tab-new"
            title="New tab: open, paste or drop JSON"
            onClick={() => setActiveDocument(null)}
          >
            + New
          </button>
        </li>
      </ul>
      <button
        type="button"
        className="palette-button"
        onClick={() => setPaletteOpen(true)}
      >
        Commands <Kbd shortcut="Mod+K" />
      </button>
      {closingDoc && (
        <Modal title="Save changes?" onClose={() => setClosing(null)}>
          <p>{closingDoc.name} has changes that are not saved.</p>
          <div className="dialog-actions">
            <Button onClick={() => setClosing(null)}>Cancel</Button>
            <Button onClick={() => close(closingDoc.id)}>Don’t save</Button>
            <Button
              variant="primary"
              onClick={() =>
                void saveDoc(store.getState(), closingDoc.id)
                  .then((saved) => saved && close(closingDoc.id))
                  .catch(console.error)
              }
            >
              Save
            </Button>
          </div>
        </Modal>
      )}
    </nav>
  );
}
