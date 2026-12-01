// The JSONPath reference (opened by the "?" beside $, the examples' "JSONPath
// syntax" link and the palette). Loaded on first use: most sessions never
// open it. Every result shown is checked against the engine in reference.test.ts.
import { useId } from "react";
import { Button } from "../../app/ui/Button";
import { Modal } from "../../app/ui/Modal";
import type { DocumentIndex } from "../../platform/types";
import {
  closeReference,
  patchSearch,
  tryQuery,
  useSearch,
} from "../../views/tree/search";
import {
  REFERENCE,
  SAMPLE,
  type ReferenceEntry,
  type ReferenceGroup,
} from "./reference";
import "./reference.css";

const has = (text: string, find: string) => text.toLowerCase().includes(find);

/** The groups narrowed to the entries and notes that hold the filter text. */
function narrow(filter: string): readonly ReferenceGroup[] {
  const find = filter.trim().toLowerCase();
  if (!find) return REFERENCE;
  return REFERENCE.map((group) =>
    // A heading the panel shows ("Functions") finds its whole group.
    has(group.title, find)
      ? group
      : {
          ...group,
          ...group,
          entries: group.entries.filter(
            (entry) => has(entry.query, find) || has(entry.note, find),
          ),
          notes: (group.notes ?? []).filter((note) => has(note, find)),
        },
  ).filter(
    (group) => group.entries.length > 0 || (group.notes ?? []).length > 0,
  );
}

function Entry({
  entry,
  onTry,
}: {
  readonly entry: ReferenceEntry;
  readonly onTry: (query: string) => void;
}) {
  return (
    <li className="reference-entry">
      <code className="reference-query">{entry.query}</code>
      <p>{entry.note}</p>
      {entry.error === undefined ? (
        <p className="reference-result muted">
          Gives <code>{entry.result}</code>
        </p>
      ) : (
        <p className="reference-result muted">Not supported: a syntax error</p>
      )}
      {/* Try even an unsupported one: the message it gets names the RFC way. */}
      <Button
        className="reference-try"
        aria-label={`Try ${entry.query}`}
        onClick={() => onTry(entry.query)}
      >
        Try
      </Button>
    </li>
  );
}

export default function Reference({
  index,
}: {
  readonly index: DocumentIndex;
}) {
  const filter = useSearch(index, (state) => state.referenceFilter);
  const groups = narrow(filter);
  const shown = groups.reduce((sum, group) => sum + group.entries.length, 0);
  const sampleId = useId();
  const onTry = (query: string) => tryQuery(index, query);

  return (
    <Modal
      title="JSONPath reference"
      variant="sheet"
      onClose={() => closeReference(index)}
    >
      <input
        type="search"
        className="reference-filter"
        aria-label="Find in the reference"
        placeholder="Find: slice, filter, match…"
        spellCheck={false}
        value={filter}
        onChange={(event) =>
          patchSearch(index, { referenceFilter: event.target.value })
        }
      />
      {/* Always mounted, so a screen reader announces each change of count. */}
      <p className="reference-count muted" role="status">
        {groups.length === 0
          ? `No entry matches ${filter.trim()}.`
          : filter.trim()
            ? `${shown} entries`
            : ""}
      </p>
      <figure className="reference-figure" aria-labelledby={sampleId}>
        <figcaption className="caption" id={sampleId}>
          Sample document: every result below is for this
        </figcaption>
        <pre className="reference-sample">{SAMPLE}</pre>
      </figure>
      {groups.map((group) => (
        <section key={group.title} className="reference-group">
          <h3 className="caption">{group.title}</h3>
          <ul>
            {group.entries.map((entry) => (
              <Entry key={entry.query} entry={entry} onTry={onTry} />
            ))}
          </ul>
          {group.notes?.map((note) => (
            <p key={note} className="reference-note">
              {note}
            </p>
          ))}
        </section>
      ))}
    </Modal>
  );
}
