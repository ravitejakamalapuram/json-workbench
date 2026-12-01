// The compare session worker, started by the slice. A worker URL is not an
// import, so the comparison code stays out of the entry chunk; tests replace
// this module or pass SliceDeps.spawn.
export function spawnCompareSession(): Worker {
  return new Worker(
    new URL("../features/compare/compare.worker.ts", import.meta.url),
    { type: "module" },
  );
}
