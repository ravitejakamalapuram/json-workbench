// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { installFakeChrome } from "../testing/fake-chrome";
import {
  onPageRequest,
  PAGE_REQUEST_KEY,
  PAGE_REQUEST_TTL_MS,
  readJsonPage,
  readPage,
  recordPageRequest,
  takePageRequest,
} from "./page-source";
import { LIMITS } from "./types";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("the pending toolbar click", () => {
  const request = { tabId: 7, windowId: 1, at: 1_000, panelWasOpen: false };

  it("is taken once, by the panel of the window it was made in", async () => {
    const chrome = installFakeChrome();
    await recordPageRequest(request);
    expect(await takePageRequest(2, 1_000)).toBeNull();
    expect(chrome.storage.session.data.has(PAGE_REQUEST_KEY)).toBe(true);
    expect(await takePageRequest(1, 1_000)).toEqual(request);
    expect(await takePageRequest(1, 1_000)).toBeNull();
  });

  it("is dropped, not acted on, once it is older than the TTL", async () => {
    const chrome = installFakeChrome();
    await recordPageRequest(request);
    expect(await takePageRequest(1, 1_001 + PAGE_REQUEST_TTL_MS)).toBeNull();
    expect(chrome.storage.session.data.has(PAGE_REQUEST_KEY)).toBe(false);
  });

  it("ignores a malformed slot", async () => {
    const chrome = installFakeChrome();
    chrome.storage.session.data.set(PAGE_REQUEST_KEY, { tabId: "7" });
    expect(await takePageRequest(1)).toBeNull();
  });

  it("calls back on each new click until stopped", async () => {
    installFakeChrome();
    const callback = vi.fn();
    const stop = onPageRequest(callback);
    await recordPageRequest(request);
    stop();
    await recordPageRequest(request);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe("readJsonPage, run inside the page", () => {
  function page(contentType: string, text: string, tag = "pre") {
    vi.spyOn(document, "contentType", "get").mockReturnValue(contentType);
    const pre = document.createElement(tag);
    pre.textContent = text;
    document.body.replaceChildren(pre);
  }

  it("reads a JSON response from its <pre>, as sent", () => {
    page("application/json", '{"a": 1,\n "b": [true]}');
    expect(readJsonPage(100)).toEqual({
      kind: "json",
      url: location.href,
      text: '{"a": 1,\n "b": [true]}',
    });
  });

  it("reads +json types and invalid JSON too, so the workbench can show the error", () => {
    page("application/problem+json", "{oops");
    expect(readJsonPage(100)).toMatchObject({ kind: "json", text: "{oops" });
  });

  it("reads plain text only when it starts like JSON", () => {
    page("text/plain", "  [1, 2]");
    expect(readJsonPage(100)).toMatchObject({ kind: "json" });
    page("text/plain", "hello");
    expect(readJsonPage(100)).toEqual({ kind: "not-json" });
    for (const text of [
      "[2026-12-02] INFO started",
      "[section]\nkey=value",
      "{ not json",
    ]) {
      page("text/plain", text);
      expect(readJsonPage(100), text).toEqual({ kind: "not-json" });
    }
    for (const text of [
      '{"a":1}',
      "{}",
      "[]",
      "[1, 2]",
      "[-1.5e3]",
      '["x"]',
      "[true]",
    ]) {
      page("text/plain", text);
      expect(readJsonPage(100), text).toMatchObject({ kind: "json" });
    }
  });

  it("never reads an HTML page, even one that shows JSON", () => {
    page("text/html", "{}");
    expect(readJsonPage(100)).toEqual({ kind: "not-json" });
    page("application/json", "{}", "div");
    expect(readJsonPage(100)).toEqual({ kind: "not-json" });
  });

  it("returns only the size above the limit", () => {
    page("application/json", `[${"1,".repeat(10)}1]`);
    expect(readJsonPage(10)).toEqual({ kind: "too-large", bytes: 23 });
  });

  it("never calls a large plain-text log JSON that is too large", () => {
    page("text/plain", "[2026-12-02] INFO");
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { decodedBodySize: 5000 } as PerformanceNavigationTiming,
    ]);
    expect(readJsonPage(4000)).toEqual({ kind: "not-json" });
  });

  it("answers from the response size, before reading the text", () => {
    page("application/json", "[]");
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([
      { decodedBodySize: 5000 } as PerformanceNavigationTiming,
    ]);
    expect(readJsonPage(4000)).toEqual({ kind: "too-large", bytes: 5000 });
  });
});

describe("readPage", () => {
  it("runs readJsonPage in the clicked tab with the panel's limit", async () => {
    const chrome = installFakeChrome();
    chrome.scripting.executeScript.mockResolvedValue([
      { result: { kind: "json", url: "https://api.test/x", text: "[]" } },
    ]);
    expect(await readPage(7)).toEqual({
      kind: "json",
      url: "https://api.test/x",
      text: "[]",
    });
    expect(chrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      func: readJsonPage,
      injectImmediately: true,
      args: [LIMITS.activeTabBytes],
    });
  });

  it("treats a page Chrome will not script as not JSON", async () => {
    const chrome = installFakeChrome();
    chrome.scripting.executeScript.mockRejectedValue(
      new Error("Cannot access a chrome:// URL"),
    );
    expect(await readPage(7)).toEqual({ kind: "not-json" });
  });
});
