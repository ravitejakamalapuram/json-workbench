import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../../store";
import { Button } from "../ui/Button";
import { Kbd } from "../ui/Kbd";
import { Modal } from "../ui/Modal";
import { statusLabel } from "./format";

/**
 * Open documents as a list of buttons, each with its own close button (a
 * close control inside an ARIA tab would be a nested interactive element),
 * and the command palette's button on the right. Closing a document whose
 * text was edited asks first: its edits live only in memory.
 */
export function TabStrip({ openFile }: { readonly openFile: () => void }) {
  const docs = useAppStore((state) => state.docs);
  const activeDocId = useAppStore((state) => state.activeDocId);
  const setActiveDocument = useAppStore((state) => state.setActiveDocument);
  const closeDocument = useAppStore((state) => state.closeDocument);
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen);
  const active = useRef<HTMLLIElement>(null);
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
                  <span className="doc-tab-edited" aria-hidden="true">
                    {" •"}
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
        <li>
          <button
            type="button"
            className="doc-tab-new"
            title="Open another file"
            onClick={openFile}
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
        <Modal title="Close without saving?" onClose={() => setClosing(null)}>
          <p>
            {closingDoc.name} has edits that are not saved. Export it first to
            keep them.
          </p>
          <div className="dialog-actions">
            <Button onClick={() => setClosing(null)}>Keep editing</Button>
            <Button
              variant="primary"
              onClick={() => {
                closeDocument(closingDoc.id);
                setClosing(null);
              }}
            >
              Close without saving
            </Button>
          </div>
        </Modal>
      )}
    </nav>
  );
}
