"""The first release's user journey, against the built extension: open a file,
browse the tree, fix a broken file in Raw, export, compare two documents and
fit the narrow side panel.

Each step prints PASS or FAIL and the run continues, so one broken item does
not hide the others; the exit code is non-zero if any step failed. Steps use
the data-testid hooks listed per item in TARGET.md section 4. Not a CI gate
(the smoke test is); JWT and YAML steps are added by the items that build them.

    npm run build && CHROMIUM_PATH=/path/to/chrome JWB_SKIP_BUILD=1 python3 tests/acceptance_extension.py
"""

from __future__ import annotations

import json
import re
import tempfile
from pathlib import Path

from playwright.sync_api import Download, Page, expect, sync_playwright

from e2e_support import ConsoleErrors, Steps, assert_fits, build, extension

# Larger than 2^64, so it only survives if no step passes it through a double.
BIG = "900719925474099312345"
# A key and value wider than the details column: the results list must keep them inside it.
# No spaces, like an id or a URL: nothing to break the line at.
LONG = "a_key_long_enough_that_its_path_and_value_cannot_share_one_line_of_the_details_column"
FILES = {
    "numbers.json": '{"id":%s,"items":[{"name":"Ada","age":36},{"name":"Bruno","age":41}],'
    '"nested":{"deep":{"flag":true}},"%s":"%s"}' % (BIG, LONG, LONG),
    "broken.json": '{\n  "id": 1,\n  "name": "Ada",\n}\n',
    "people.json": '[{"id":1,"name":"Ada"},{"id":2,"name":"Bruno"},{"id":3,"name":"Chen"}]',
}
DARK_BACKGROUND = "rgb(28, 29, 33)"  # Lumen dark --bg, #1c1d21


def open_file(page: Page, path: Path) -> None:
    """Through Open file when the empty state shows it, else through the shell's file input."""
    button = page.get_by_test_id("shell-open-file")
    if button.is_visible():
        with page.expect_file_chooser() as chooser:
            button.click()
        chooser.value.set_files(str(path))
    else:
        page.locator('input[type="file"]').first.set_input_files(str(path))


def go_to_mode(page: Page, label: str) -> None:
    page.get_by_role("navigation", name="Modes").get_by_role(
        "button", name=label, exact=True
    ).click()


def show_document(page: Page, name: str) -> None:
    go_to_mode(page, "View")
    page.get_by_role("navigation", name="Documents").get_by_role(
        "button", name=name, exact=True
    ).click()


def run_command(page: Page, name: str) -> None:
    """Runs a command from the palette with the keyboard alone."""
    page.keyboard.press("ControlOrMeta+k")
    page.keyboard.type(name)
    expect(
        page.get_by_role("listbox", name="Commands").get_by_role("option").first
    ).to_contain_text(name)
    page.keyboard.press("Enter")


def row(page: Page, pointer: str):
    return page.locator(f'[data-testid="tree-row"][data-pointer="{pointer}"]')


def journey(page: Page, files: dict[str, Path], steps: Steps) -> None:
    status = page.get_by_test_id("shell-status")

    def big_number() -> None:
        open_file(page, files["numbers.json"])
        expect(status).to_contain_text("Valid")
        expect(row(page, "/id")).to_contain_text(BIG)

    def expand() -> None:
        row(page, "/nested").click()
        page.keyboard.press("ArrowRight")
        expect(row(page, "/nested/deep")).to_be_visible()

    def search() -> None:
        page.get_by_test_id("tree-search").fill("Bruno")
        page.keyboard.press("Enter")
        expect(row(page, "/items/1/name")).to_be_visible()

    def jsonpath() -> None:
        page.get_by_role("button", name="JSONPath", exact=True).click()
        search = page.get_by_test_id("tree-search")
        search.fill("$.id")
        expect(page.get_by_test_id("tree-search-count")).to_have_text("1 of 1")
        # Cleared first, so a value left from an earlier run cannot pass the wait.
        page.evaluate("navigator.clipboard.writeText('')")
        page.get_by_role("button", name="Copy results").click()
        # The values are read in a worker first, so the copy lands a moment later.
        page.wait_for_function(
            "(big) => navigator.clipboard.readText().then((text) => text.includes(big))",
            arg=BIG,
        )
        search.fill(f"$['{LONG}']")
        expect(page.get_by_test_id("tree-search-count")).to_have_text("1 of 1")
        results = page.get_by_role("complementary", name="Details").locator(".query-results")
        expect(results).to_contain_text(LONG[:20])
        wider = page.evaluate(
            """(list) => {
              const details = list.closest("aside");
              const edge = details.getBoundingClientRect().right;
              return [list, ...list.querySelectorAll("*")]
                .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
                .map((el) => el.textContent.slice(0, 30));
            }""",
            results.element_handle(),
        )
        assert not wider, f"results wider than the details column: {wider}"
        page.get_by_role("button", name="JSONPath", exact=True).click()
        search.fill("")

    def fix_malformed() -> None:
        open_file(page, files["broken.json"])
        expect(status).to_contain_text("Invalid")
        page.get_by_role("tab", name="Raw").click()
        expect(page.get_by_test_id("raw-error")).to_have_text(
            re.compile(r"Line \d+, column \d+")
        )
        page.get_by_test_id("raw-apply-fix").click()
        expect(status).to_contain_text("Valid")

    def export(name: str, to: str) -> Download:
        show_document(page, name)
        page.get_by_role("button", name="Export", exact=True).click()
        dialog = page.get_by_role("dialog", name="Export")
        try:
            # A format's label also holds its hint ("JSON Indented"); "JSONL" must not match "JSON".
            dialog.get_by_role("radio", name=re.compile(rf"^{to}(?!\w)")).check()
            with page.expect_download() as download:
                dialog.get_by_role("button", name="Export", exact=True).click()
            expect(dialog).to_have_count(0)
            return download.value
        finally:
            # A failed step must not leave the dialog open over the steps after it.
            if dialog.count():
                page.keyboard.press("Escape")

    def export_json() -> None:
        download = export("numbers.json", "JSON")
        assert download.suggested_filename == "numbers.json", download.suggested_filename
        assert BIG in Path(download.path()).read_text(encoding="utf-8")

    def export_csv() -> None:
        open_file(page, files["people.json"])
        expect(status).to_contain_text("Valid")
        download = export("people.json", "CSV")
        assert download.suggested_filename == "people.csv", download.suggested_filename
        lines = Path(download.path()).read_text(encoding="utf-8").splitlines()
        assert lines[0] == "id,name", lines
        assert lines[1:] == ["1,Ada", "2,Bruno", "3,Chen"], lines

    def compare() -> None:
        show_document(page, "numbers.json")
        page.get_by_role("tab", name="Tree").click()
        run_command(page, "Compare with")
        # The right box has focus; the pasted side adds a first item and
        # changes the big number by one, digit for digit.
        right = FILES["numbers.json"].replace(BIG, BIG[:-1] + "6").replace(
            '"items":[', '"items":[{"name":"Zoe","age":20},'
        )
        # Compare is a lazy chunk; a paste before it mounts opens a new tab.
        expect(page.get_by_label("Right JSON")).to_be_focused()
        page.evaluate("(text) => navigator.clipboard.writeText(text)", right)
        page.keyboard.press("ControlOrMeta+v")
        expect(page.get_by_test_id("compare-right")).to_contain_text("Valid")
        page.keyboard.press("ControlOrMeta+Enter")
        summary = page.get_by_test_id("compare-summary")
        expect(summary.get_by_role("listitem")).to_have_text(
            ["~ 1 changed", "+ 1 added", "− 0 removed"]
        )
        expect(summary).to_contain_text("Change 1 of 2")
        page.keyboard.press("Alt+ArrowDown")
        expect(summary).to_contain_text("Change 2 of 2")
        # Cleared first: the clipboard still holds the pasted right side,
        # which also contains the new number.
        page.evaluate("navigator.clipboard.writeText('')")
        run_command(page, "Copy as JSON Patch")
        page.wait_for_function(
            "() => navigator.clipboard.readText().then((text) => text.startsWith('['))"
        )
        # Numbers as text, so the big one is checked digit for digit.
        patch = json.loads(
            page.evaluate("navigator.clipboard.readText()"),
            parse_int=str,
            parse_float=str,
        )
        ops = sorted((operation["op"], operation["path"]) for operation in patch)
        assert ops == [("add", "/items/0"), ("replace", "/id")], patch
        values = {operation["path"]: operation["value"] for operation in patch}
        assert values["/id"] == BIG[:-1] + "6", patch
        assert values["/items/0"] == {"name": "Zoe", "age": "20"}, patch
        page.keyboard.press("Escape")
        expect(page.get_by_test_id("compare-right")).to_be_visible()

    def side_panel_width() -> None:
        show_document(page, "numbers.json")
        page.set_viewport_size({"width": 400, "height": 800})
        try:
            expect(status).to_be_visible()
            assert_fits(page)
        finally:
            page.set_viewport_size({"width": 1280, "height": 800})

    def dark_theme() -> None:
        page.evaluate("() => chrome.storage.local.set({ 'jwb.theme': 'dark' })")
        page.reload()
        try:
            expect(page.locator("html")).to_have_attribute("data-theme", "dark")
            background = page.evaluate(
                "() => getComputedStyle(document.body).backgroundColor"
            )
            assert background == DARK_BACKGROUND, background
        finally:
            page.evaluate("() => chrome.storage.local.remove('jwb.theme')")

    steps.run(f"the tree shows {BIG} digit for digit", big_number)
    steps.run("the tree expands a node", expand)
    steps.run("tree search reveals a match", search)
    steps.run("JSONPath copies every digit and its results fit the details column", jsonpath)
    steps.run('a malformed file says "Line N, column M" and Apply fix repairs it', fix_malformed)
    steps.run("Export saves JSON with every digit", export_json)
    steps.run("Export converts a list of records to CSV", export_csv)
    steps.run("Compare shows one added item and the big number change, and copies the patch", compare)
    steps.run("the layout fits the 400 px side panel", side_panel_width)
    steps.run("the dark theme renders", dark_theme)


def main() -> None:
    build()
    steps = Steps()
    with tempfile.TemporaryDirectory() as folder:
        files = {name: Path(folder, name) for name in FILES}
        for name, path in files.items():
            path.write_text(FILES[name], encoding="utf-8")
        with sync_playwright() as playwright, extension(playwright) as (context, id):
            context.grant_permissions(["clipboard-read", "clipboard-write"])
            page = context.new_page()
            # Expectations give up quickly: a stub never shows what a step waits for.
            page.set_default_timeout(5_000)
            expect.set_options(timeout=5_000)
            errors = ConsoleErrors(page)
            page.set_viewport_size({"width": 1280, "height": 800})
            page.goto(f"chrome-extension://{id}/index.html?surface=tab")
            journey(page, files, steps)
            steps.run("no console errors", lambda: _assert_none(errors.messages))
    steps.exit()


def _assert_none(messages: list[str]) -> None:
    assert not messages, messages


if __name__ == "__main__":
    main()
