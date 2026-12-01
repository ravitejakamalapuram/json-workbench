import { describe, expect, it } from "vitest";
import {
  parseJsonPath,
  parseJsonValue,
  queryJsonPath,
  stringifyJsonValue,
} from "@json-workbench/core";
import { REFERENCE, SAMPLE } from "./reference";

// The panel's results are written by hand; this runs every one through the
// engine the search uses, so the reference cannot say what the search does not do.
const sample = parseJsonValue(SAMPLE);
const entries = REFERENCE.flatMap((group) =>
  group.entries.map((entry) => ({ group: group.title, ...entry })),
);

describe("JSONPath reference", () => {
  // About 44 mono characters fit the 400 px side panel's sheet; a longer
  // line wraps to the left edge and the items stop reading as JSON.
  it("lays the sample out in lines that fit the side panel", () => {
    const long = SAMPLE.split("\n").filter((line) => line.length > 44);
    expect(long).toEqual([]);
  });

  it("covers every group the panel promises", () => {
    expect(REFERENCE.map((group) => group.title)).toEqual([
      "Basics",
      "Arrays",
      "Filters",
      "Functions",
      "Notes",
    ]);
    expect(new Set(entries.map((e) => e.query)).size).toBe(entries.length);
  });

  it.each(entries.filter((e) => e.error === undefined))(
    "$group: $query gives the documented result",
    ({ query, result }) => {
      const parsed = parseJsonPath(query);
      expect(parsed.ok ? "parsed" : parsed.message).toBe("parsed");
      const values = queryJsonPath(sample, query).matches.map((m) => m.value);
      expect(stringifyJsonValue(values)).toBe(result);
    },
  );

  it.each(entries.filter((e) => e.error !== undefined))(
    "$group: $query fails with a message naming the RFC way",
    ({ query, error, result }) => {
      expect(result).toBeUndefined();
      const parsed = parseJsonPath(query);
      if (parsed.ok) throw new Error(`${query} parsed`);
      expect(parsed.message.startsWith(error ?? "")).toBe(true);
      // The hint goes past the bare "Unexpected ..." to what to write instead.
      expect(parsed.message).toMatch(/(is|are) not JSONPath: .+/);
    },
  );
});
