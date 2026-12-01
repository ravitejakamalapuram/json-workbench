// Validates a pasted side in a terminable worker 150 ms after the last
// keystroke, with the doc engine's parser, so the problem reads as Raw's does.
import { useEffect, useMemo, useState } from "react";
import {
  detectFormat,
  indexedFormat,
  SNIFF_BYTES,
} from "../../platform/formats";
import type { ParseIssue } from "../../platform/types";
import { createWorkerClient } from "../../platform/workers/client";
import type { CompareOps } from "./compare-ops";
import { spawnCompareWorker } from "./spawn";

export type Check =
  | { readonly kind: "empty" }
  | { readonly kind: "checking" }
  | { readonly kind: "valid" }
  | { readonly kind: "invalid"; readonly issue: ParseIssue }
  | { readonly kind: "failed"; readonly message: string };

const DELAY_MS = 150;

export function useCheck(text: string | null): Check {
  const client = useMemo(
    () =>
      createWorkerClient<CompareOps>(spawnCompareWorker, { terminable: true }),
    [],
  );
  useEffect(() => () => client.terminate(), [client]);
  const [result, setResult] = useState<{ text: string; check: Check } | null>(
    null,
  );

  useEffect(() => {
    if (text === null || text.trim() === "") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const format = indexedFormat(
        detectFormat("", text.slice(0, SNIFF_BYTES)),
      );
      client
        .call("check", { text, format }, { signal: controller.signal })
        .then(
          (answer) =>
            setResult({
              text,
              check: answer.ok
                ? { kind: "valid" }
                : { kind: "invalid", issue: answer.issue },
            }),
          (error: unknown) => {
            if (controller.signal.aborted) return;
            setResult({
              text,
              check: {
                kind: "failed",
                message: error instanceof Error ? error.message : String(error),
              },
            });
          },
        );
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, text]);

  if (text === null || text.trim() === "") return { kind: "empty" };
  return result?.text === text ? result.check : { kind: "checking" };
}
