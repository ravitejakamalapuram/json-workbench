// The examples popover under an empty JSONPath box (mockup q2). The input
// keeps focus as a combobox: the arrows move aria-activedescendant, Enter
// fills the example in, Escape closes the list.
import { useEffect, useState, type KeyboardEvent } from "react";
import type { DocumentIndex } from "../../platform/types";
import {
  openReference,
  patchSearch,
  setQuery,
  useSearch,
} from "../../views/tree/search";
import { ignoreAbort } from "../../views/tree/tree-model";
import { examplesFor, type Example } from "./examples";

export const EXAMPLES_ID = "tree-query-examples";
export const optionId = (at: number) => `${EXAMPLES_ID}-${at}`;

export type ExamplePicker = {
  readonly shown: boolean;
  readonly examples: readonly Example[];
  readonly active: number;
  choose(at: number): void;
  /** The footer's "JSONPath syntax" link. */
  reference(): void;
  /** Handles a key of the input while the list shows; true when it did. */
  onKey(event: KeyboardEvent): boolean;
};

export function useExamplePicker(index: DocumentIndex): ExamplePicker {
  const open = useSearch(
    index,
    (state) => state.jsonPath && state.examples && state.query.text === "",
  );
  const [examples, setExamples] = useState<readonly Example[]>([]);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    setActive(-1);
    if (!open) return;
    let live = true;
    examplesFor(index).then((found) => live && setExamples(found), ignoreAbort);
    return () => {
      live = false;
    };
  }, [index, open]);

  const shown = open && examples.length > 0;
  const choose = (at: number) => {
    const example = examples[at];
    if (!example) return;
    setQuery(index, { text: example.query });
    patchSearch(index, { examples: false });
  };
  const onKey = (event: KeyboardEvent): boolean => {
    if (!shown) return false;
    const last = examples.length - 1;
    if (event.key === "ArrowDown") setActive((at) => (at >= last ? 0 : at + 1));
    else if (event.key === "ArrowUp")
      setActive((at) => (at <= 0 ? last : at - 1));
    else if (event.key === "Enter" && active >= 0) choose(active);
    else if (event.key === "Escape") patchSearch(index, { examples: false });
    else return false;
    return true;
  };
  const reference = () => openReference(index);
  return { shown, examples, active, choose, reference, onKey };
}

export function ExampleList({ picker }: { readonly picker: ExamplePicker }) {
  if (!picker.shown) return null;
  return (
    <div className="query-examples">
      <p className="caption">Try a JSONPath</p>
      <ul id={EXAMPLES_ID} role="listbox" aria-label="JSONPath examples">
        {picker.examples.map((example, at) => (
          <li
            key={example.query}
            id={optionId(at)}
            role="option"
            aria-selected={at === picker.active}
            className="query-example"
            // The input keeps focus, so typing goes on where it was.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => picker.choose(at)}
          >
            <code>{example.query}</code>
            <span className="muted">{example.note}</span>
          </li>
        ))}
      </ul>
      <div className="query-examples-footer">
        <p className="query-examples-keys muted" aria-hidden="true">
          ↑↓ pick · Enter run · Esc close
        </p>
        <button
          type="button"
          className="query-banner-link"
          aria-haspopup="dialog"
          // The input keeps focus, so closing the reference returns it there.
          onMouseDown={(event) => event.preventDefault()}
          onClick={picker.reference}
        >
          JSONPath syntax
        </button>
      </div>
    </div>
  );
}
