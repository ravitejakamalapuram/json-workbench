// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppState, DocumentModel } from "../../platform/types";
import { saveDocument, saveName } from "./save-doc";
import * as saveFile from "./save-file";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fakeHandle(name: string, fail = false) {
  const written: Blob[] = [];
  const handle = {
    name,
    createWritable: async () => {
      if (fail) throw new DOMException("denied", "NotAllowedError");
      return {
        write: async (blob: Blob) => void written.push(blob),
        close: async () => {},
      };
    },
  } as unknown as FileSystemFileHandle;
  return { handle, written };
}

function fakeState(doc: Partial<DocumentModel>) {
  const full = {
    id: "doc-1",
    name: "Pasted text",
    format: "json",
    source: new Blob(['{"a":1}']),
    edited: false,
    status: { kind: "ready" },
    ...doc,
  } as DocumentModel;
  const markSaved = vi.fn();
  const state = { docs: [full], markSaved } as unknown as AppState;
  return { state, markSaved, source: full.source };
}

describe("saveName", () => {
  it("names the text the document holds", () => {
    expect(saveName("Pasted text", "json")).toBe("Pasted text.json");
    expect(saveName("orders.json", "json")).toBe("orders.json");
    expect(saveName("config.yaml", "yaml")).toBe("config.json");
    expect(saveName("events.ndjson", "jsonl")).toBe("events.jsonl");
  });
});

describe("saveDocument", () => {
  it("asks where to save a pasted document, writes it and keeps the handle", async () => {
    const { handle, written } = fakeHandle("orders.json");
    const pick = vi.fn(async () => handle);
    vi.stubGlobal("showSaveFilePicker", pick);
    const { state, markSaved, source } = fakeState({});
    expect(await saveDocument(state, "doc-1")).toBe(true);
    expect(pick).toHaveBeenCalledWith({ suggestedName: "Pasted text.json" });
    expect(written).toEqual([source]);
    expect(markSaved).toHaveBeenCalledWith(
      "doc-1",
      source,
      "orders.json",
      handle,
    );
  });

  it("writes a saved document's file again without asking", async () => {
    const { handle, written } = fakeHandle("orders.json");
    const pick = vi.fn();
    vi.stubGlobal("showSaveFilePicker", pick);
    const { state } = fakeState({ handle, edited: true });
    expect(await saveDocument(state, "doc-1")).toBe(true);
    expect(pick).not.toHaveBeenCalled();
    expect(written).toHaveLength(1);
  });

  it("asks again on Save as", async () => {
    const old = fakeHandle("orders.json");
    const copy = fakeHandle("copy.json");
    vi.stubGlobal("showSaveFilePicker", async () => copy.handle);
    const { state, markSaved, source } = fakeState({ handle: old.handle });
    await saveDocument(state, "doc-1", true);
    expect(old.written).toHaveLength(0);
    expect(markSaved).toHaveBeenCalledWith(
      "doc-1",
      source,
      "copy.json",
      copy.handle,
    );
  });

  it("returns false and saves nothing when the picker is cancelled", async () => {
    vi.stubGlobal("showSaveFilePicker", async () => {
      throw new DOMException("cancelled", "AbortError");
    });
    const download = vi
      .spyOn(saveFile, "saveFile")
      .mockImplementation(() => {});
    const { state, markSaved } = fakeState({ edited: true });
    expect(await saveDocument(state, "doc-1")).toBe(false);
    expect(download).not.toHaveBeenCalled();
    expect(markSaved).not.toHaveBeenCalled();
  });

  it("downloads where the browser has no save picker", async () => {
    const download = vi
      .spyOn(saveFile, "saveFile")
      .mockImplementation(() => {});
    const { state, markSaved, source } = fakeState({});
    expect(await saveDocument(state, "doc-1")).toBe(true);
    expect(download).toHaveBeenCalledWith(source, "Pasted text.json");
    expect(markSaved).toHaveBeenCalledWith("doc-1", source, "Pasted text.json");
  });

  it("downloads when writing the file fails", async () => {
    const { handle } = fakeHandle("orders.json", true);
    const download = vi
      .spyOn(saveFile, "saveFile")
      .mockImplementation(() => {});
    const { state, markSaved, source } = fakeState({
      name: "orders.json",
      handle,
    });
    expect(await saveDocument(state, "doc-1")).toBe(true);
    expect(download).toHaveBeenCalledWith(source, "orders.json");
    expect(markSaved).toHaveBeenCalledWith("doc-1", source, "orders.json");
  });

  it("keeps a YAML input's name while it still holds the YAML text", async () => {
    const download = vi
      .spyOn(saveFile, "saveFile")
      .mockImplementation(() => {});
    const { state, source } = fakeState({
      name: "config.yaml",
      format: "yaml",
      status: { kind: "failed", message: "bad YAML" },
    });
    await saveDocument(state, "doc-1");
    expect(download).toHaveBeenCalledWith(source, "config.yaml");
  });

  it("runs one save per document at a time", async () => {
    const { handle } = fakeHandle("orders.json");
    let answer: (h: FileSystemFileHandle) => void = () => {};
    const pick = vi.fn(
      () => new Promise<FileSystemFileHandle>((resolve) => (answer = resolve)),
    );
    vi.stubGlobal("showSaveFilePicker", pick);
    const { state, markSaved } = fakeState({});
    const first = saveDocument(state, "doc-1");
    const second = saveDocument(state, "doc-1");
    answer(handle);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(pick).toHaveBeenCalledOnce();
    expect(markSaved).toHaveBeenCalledOnce();
  });
});
