// The query worker: disposable, one query each (TARGET.md section 5).
import type { WorkerScope } from "../../platform/workers/protocol";
import { serveWorker } from "../../platform/workers/serve";
import { queryHandlers } from "./query-ops";

// A dedicated worker's global scope; the DOM lib types `self` as a window.
serveWorker(queryHandlers, self as unknown as WorkerScope);
