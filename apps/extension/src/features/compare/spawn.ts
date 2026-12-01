// The one place the compare worker is started, so component tests can replace
// it with fakeWorker (there is no global Worker in tests). A worker URL is not
// an import, so the comparison code stays out of the entry chunk.
export function spawnCompareWorker(): Worker {
  return new Worker(new URL("./compare.worker.ts", import.meta.url), {
    type: "module",
  });
}
