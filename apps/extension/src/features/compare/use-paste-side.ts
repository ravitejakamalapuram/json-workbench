// The shell opens whatever is pasted outside a text field as a document. On
// the inputs, a paste fills the left side while it is empty, else the right
// (c1): small text stays text, larger text and files open as tabs and the
// side becomes that tab.
import { useEffect } from "react";
import { isTextField } from "../../app/actions";
import { LIMITS } from "../../platform/types";
import { useAppStoreApi } from "../../store";

const DIALOG = '[role="dialog"][aria-modal="true"]';

export function usePasteSide(active: boolean): void {
  const store = useAppStoreApi();
  useEffect(() => {
    if (!active) return;
    function onPaste(event: ClipboardEvent) {
      const data = event.clipboardData;
      if (
        !data ||
        event.defaultPrevented ||
        isTextField(event.target) ||
        document.querySelector(DIALOG)
      )
        return;
      const [file] = [...data.files];
      const text = data.getData("text/plain");
      if (!file && text.trim() === "") return;
      event.preventDefault();
      const state = store.getState();
      const left = state.compareLeft;
      const side =
        left.kind === "text" && left.text.trim() === "" ? "left" : "right";
      if (!file && text.length <= LIMITS.compareTextChars) {
        state.setCompareSide(side, { kind: "text", text });
        return;
      }
      const docId = file
        ? state.openDocument({ name: file.name, origin: "file", source: file })
        : state.openDocument({
            name: "Pasted text",
            origin: "paste",
            source: new Blob([text], { type: "text/plain" }),
          });
      state.setCompareSide(side, { kind: "doc", docId, pointer: "" });
    }
    // Capturing on the window runs before the shell's listener on the document.
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  }, [store, active]);
}
