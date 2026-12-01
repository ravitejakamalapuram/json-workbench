// Mounts the JSONPath reference while it is open. The panel and its content
// load apart on first use, so the entry chunk does not carry them.
import { lazy, Suspense } from "react";
import type { DocumentIndex } from "../../platform/types";
import { useSearch } from "../../views/tree/search";

const Reference = lazy(() => import("./Reference"));

export function ReferenceHost({ index }: { readonly index: DocumentIndex }) {
  const open = useSearch(index, (state) => state.reference);
  return open ? (
    <Suspense fallback={null}>
      <Reference index={index} />
    </Suspense>
  ) : null;
}
