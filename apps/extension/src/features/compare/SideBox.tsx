// One input box (c1, c4, c5): a source select, its validity in words and
// either the whole document, scrollable in the shared read-only pager rows
// (app/ui/pager), or the pasted text, editable in place.
import type { ClipboardEvent, DragEvent } from "react";
import { Button } from "../../app/ui/Button";
import { DocText } from "../../app/ui/pager/DocText";
import { sizeText } from "../../platform/doc/size-text";
import { LIMITS, type DocumentModel } from "../../platform/types";
import type { CompareSide } from "../../store/compare";
import { bytesText, docOf, issueLine, type SideState } from "./sides";

type SideBoxProps = {
  readonly side: "left" | "right";
  readonly value: CompareSide;
  readonly state: SideState;
  readonly docs: readonly DocumentModel[];
  /** c5: both sides are over the limit together, so neither is read. */
  readonly notLoaded: boolean;
  readonly onChange: (value: CompareSide) => void;
  /** Open file…, a dropped file and a paste too large to keep as text. */
  readonly onOpenFile?: () => void;
  readonly onFiles?: (files: readonly File[]) => void;
  readonly onLargeText?: (text: string) => void;
  /** Fills this side with its half of the sample pair. */
  readonly onSample?: () => void;
  /** Right only: the most recent other tab, for "Use orders-v2.json". */
  readonly suggestion?: DocumentModel;
};

const TEXT = "text";
const FILE = "file";

function Validity({ state }: { readonly state: SideState }) {
  if (state.kind === "valid")
    return <span className="compare-valid">Valid</span>;
  if (state.kind === "checking")
    return <span className="muted">Checking…</span>;
  if (state.kind === "invalid")
    return <span className="compare-invalid">1 problem</span>;
  if (state.kind === "failed")
    return <span className="compare-invalid">Cannot be read</span>;
  return null;
}

export function SideBox(props: SideBoxProps) {
  const { side, value, state, docs, notLoaded, onChange } = props;
  const title = side === "left" ? "Left" : "Right";
  const doc = docOf(value, docs);
  const issueId = `compare-${side}-issue`;

  function onSelect(choice: string) {
    if (choice === FILE) props.onOpenFile?.();
    else if (choice === TEXT) onChange({ kind: "text", text: "" });
    else onChange({ kind: "doc", docId: choice, pointer: "" });
  }

  function onDrop(event: DragEvent) {
    const files = [...event.dataTransfer.files];
    if (!props.onFiles || files.length === 0) return;
    // The shell's drop zone leaves a drop that was taken here alone.
    event.preventDefault();
    props.onFiles(files);
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const text = event.clipboardData.getData("text/plain");
    if (text.length <= LIMITS.compareTextChars || !props.onLargeText) return;
    event.preventDefault();
    props.onLargeText(text);
  }

  return (
    <div
      className="compare-box"
      role="group"
      aria-label={title}
      data-testid={`compare-${side}`}
      data-invalid={
        state.kind === "invalid" || state.kind === "failed" ? "" : undefined
      }
      onDragOver={(event) => {
        if (props.onFiles && event.dataTransfer.types.includes("Files"))
          event.preventDefault();
      }}
      onDrop={onDrop}
    >
      <div className="compare-box-head">
        <strong>{title}</strong>
        <select
          aria-label={`${title} source`}
          value={value.kind === "doc" ? value.docId : TEXT}
          onChange={(event) => onSelect(event.target.value)}
        >
          <option value={TEXT}>
            {value.kind === "text" && value.text ? "Pasted" : "Paste or drop"}
          </option>
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {notLoaded
                ? `${d.name} · ${sizeText(d.source.size)}`
                : `${d.name} (open tab)`}
            </option>
          ))}
          {props.onOpenFile && <option value={FILE}>Open file…</option>}
        </select>
        <span className="compare-spacer" />
        {!notLoaded && <Validity state={state} />}
      </div>
      {value.kind === "text" ? (
        <>
          <textarea
            className="compare-text"
            aria-label={`${title} JSON`}
            value={value.text}
            spellCheck={false}
            autoComplete="off"
            placeholder="Paste JSON, drop a file, or pick an open tab"
            aria-invalid={state.kind === "invalid" ? true : undefined}
            aria-describedby={state.kind === "invalid" ? issueId : undefined}
            onPaste={onPaste}
            onChange={(event) =>
              onChange({ kind: "text", text: event.target.value })
            }
          />
          {value.text === "" && (
            <div className="compare-prompt">
              <p className="muted">
                Ctrl/⌘ V pastes here. Nothing leaves this browser.
              </p>
              <div className="compare-prompt-actions">
                {props.suggestion && (
                  <Button
                    onClick={() =>
                      onChange({
                        kind: "doc",
                        docId: props.suggestion!.id,
                        pointer: "",
                      })
                    }
                  >
                    Use {props.suggestion.name}
                  </Button>
                )}
                {props.onOpenFile && (
                  <Button variant="primary" onClick={props.onOpenFile}>
                    Open file…
                  </Button>
                )}
                {props.onSample && (
                  <Button onClick={props.onSample}>Try a sample</Button>
                )}
              </div>
            </div>
          )}
        </>
      ) : notLoaded ? (
        <p className="compare-empty muted">Not loaded</p>
      ) : doc ? (
        <DocText source={doc.source} label={`${title} document text`} />
      ) : (
        <p className="compare-empty muted">That document is closed.</p>
      )}
      {!notLoaded && state.kind === "invalid" && (
        <p id={issueId} className="compare-issue">
          {issueLine(state.issue)}
        </p>
      )}
      {!notLoaded && state.kind === "failed" && (
        <p className="compare-issue">{state.message}</p>
      )}
      {doc && !notLoaded && (
        <p className="compare-box-foot muted">
          {bytesText(doc.source.size, sizeText)}
        </p>
      )}
    </div>
  );
}
