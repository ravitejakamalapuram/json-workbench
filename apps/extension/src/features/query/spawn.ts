// The one place the query worker is started, so component tests can replace it
// with fakeWorker (there is no global Worker in tests). A worker URL is not an
// import, so the evaluator stays out of the entry chunk.
export function spawnQueryWorker(): Worker {
  return new Worker(new URL("./query.worker.ts", import.meta.url), {
    type: "module",
  });
}
