// The compare worker: a checker for pasted text, or one session per comparison (TARGET.md section 5).
import type { WorkerScope } from "../../platform/workers/protocol";
import { serveWorker } from "../../platform/workers/serve";
import { createCompareHandlers } from "./compare-ops";

// A dedicated worker's global scope; the DOM lib types `self` as a window.
serveWorker(createCompareHandlers(), self as unknown as WorkerScope);
