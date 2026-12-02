import { lazy, useCallback, useState } from "react";
import { useAppStore } from "../../store";
import type { ViewProps } from "../../platform/types";
import { canEditAnyway, isPaged } from "./paged";
import ProblemBar from "./ProblemBar";

// Two chunks, so a large document loads CodeMirror only on "Edit anyway" (ADR 0004).
const RawEditor = lazy(() => import("./RawEditor"));
const RawPager = lazy(() => import("./RawPager"));

/** The editor up to LIMITS.rawEditChars, the read-only pager above it, which can hand a document up to LIMITS.rawEditAnywayBytes to the editor. */
export default function RawView({ doc }: ViewProps) {
  // Once in the editor, a document stays there while Raw shows it, whatever
  // an edit does to its size; the pager gives way to the editor on "Edit anyway".
  const [opensPaged] = useState(() => isPaged(doc));
  const paged = opensPaged && isPaged(doc);
  const holdInEditor = useAppStore((state) => state.holdInEditor);
  // Stable, as the pager registers it in its controls.
  const editAnyway = useCallback(
    () => holdInEditor(doc.id),
    [holdInEditor, doc.id],
  );
  // The details panel shows the full Problem block when it is open; showing
  // the bar too would say everything twice.
  const detailsOpen = useAppStore((state) => state.detailsOpen);
  return (
    <div className="raw-view">
      {!detailsOpen && <ProblemBar doc={doc} />}
      <div className="raw-view-body">
        {paged ? (
          <RawPager
            doc={doc}
            onEditAnyway={canEditAnyway(doc) ? editAnyway : undefined}
          />
        ) : (
          <RawEditor doc={doc} />
        )}
      </div>
    </div>
  );
}
