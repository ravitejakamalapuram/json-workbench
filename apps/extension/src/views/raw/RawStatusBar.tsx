import { Button } from "../../app/ui/Button";
import { LIMITS, MiB, type ViewProps } from "../../platform/types";
import { useRaw } from "./raw-state";

const MB = LIMITS.rawEditChars / MiB;
const MAX_MB = LIMITS.rawEditAnywayBytes / MiB;

/** "Ln 7, Col 24" in the bar under the view (Errors mockup), why the last rewrite did nothing, and Go to line over the pager. */
export function RawStatusBar({ doc }: ViewProps) {
  const cursor = useRaw((state) => state.cursor);
  const readOnly = useRaw((state) => state.readOnly);
  const paged = useRaw((state) => state.paged);
  const notice = useRaw((state) => state.notice);
  const goToLine = useRaw((state) => state.controls?.goToLine);
  const editAnyway = useRaw((state) => state.controls?.editAnyway);
  const readOnlyText =
    doc.format === "yaml"
      ? "Read only · converted from YAML"
      : paged && !editAnyway
        ? `Read only: files over ${MAX_MB} MB are not edited`
        : `Read only: files over ${MB} MB open for reading`;
  return (
    <>
      {cursor && (
        <span className="raw-status-cursor" data-testid="raw-cursor">
          Ln {cursor.line.toLocaleString("en-US")}
          {cursor.column !== undefined && `, Col ${cursor.column}`}
          {cursor.continued && " (continued)"}
        </span>
      )}
      {readOnly && (
        <span className="raw-status-note" title={readOnlyText}>
          {readOnlyText}
        </span>
      )}
      {notice && (
        <span role="status" className="raw-status-note" title={notice}>
          {notice}
        </span>
      )}
      {editAnyway && (
        <Button
          className="raw-status-action"
          title="Editing a file this large can be slow"
          onClick={editAnyway}
        >
          Edit anyway
        </Button>
      )}
      {goToLine && (
        <Button className="raw-status-action" onClick={goToLine}>
          Go to line
        </Button>
      )}
    </>
  );
}
