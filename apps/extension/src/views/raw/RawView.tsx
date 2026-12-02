import { lazy, useCallback, useState } from "react";
import { useAppStore } from "../../store";
import type { ViewProps } from "../../platform/types";
import { canEditAnyway, holdInEditor, isPaged } from "./paged";
import ProblemBar from "./ProblemBar";

// Two chunks, so a large document never loads CodeMirror (ADR 0004).
const RawEditor = lazy(() => import("./RawEditor"));
const RawPager = lazy(() => import("./RawPager"));

/** The editor up to LIMITS.rawEditChars, the read-only pager above it, which can hand a document up to LIMITS.rawEditAnywayBytes to the editor. */
export default function RawView({ doc }: ViewProps) {
  const [paged, setPaged] = useState(() => isPaged(doc));
  // Stable, as the pager registers it in its controls.
  const editAnyway = useCallback(() => {
    holdInEditor(doc.id);
    setPaged(false);
  }, [doc.id]);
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
