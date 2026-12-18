"""Smoke test of the built extension, loaded unpacked in real Chromium.

Proves what a static server could not: Chrome accepts the manifest and starts
the service worker, the workbench page boots under the extension CSP, WASM
may instantiate (jq needs 'wasm-unsafe-eval'), the page cannot load or reach anything
outside the extension, the permissions are exactly the audited list, every mode and view
mounts without a console error, and the layout fits the 400 px side panel.

    npm run build && CHROMIUM_PATH=/path/to/chrome JWB_SKIP_BUILD=1 python3 tests/smoke_extension.py
"""

from __future__ import annotations

import json

from playwright.sync_api import Page, expect, sync_playwright

from e2e_support import ConsoleErrors, Steps, assert_fits, build, extension

PERMISSIONS = ["activeTab", "scripting", "sidePanel", "storage"]
ABSENT = (
    "host_permissions",
    "optional_host_permissions",
    "optional_permissions",
    "content_scripts",
    "devtools_page",
    "web_accessible_resources",
)
EMPTY_WASM = "[0, 97, 115, 109, 1, 0, 0, 0]"  # "\0asm" and version 1


def check_manifest(page: Page) -> None:
    manifest = page.evaluate("() => chrome.runtime.getManifest()")
    assert sorted(manifest["permissions"]) == PERMISSIONS, manifest["permissions"]
    for absent in ABSENT:
        assert absent not in manifest, f"{absent}: {manifest[absent]}"


def check_wasm(page: Page) -> None:
    page.evaluate(
        f"() => WebAssembly.instantiate(new Uint8Array({EMPTY_WASM}).buffer)"
    )


def check_network_blocked(page: Page) -> None:
    result = page.evaluate(
        """async () => {
          const violation = new Promise((resolve) =>
            document.addEventListener("securitypolicyviolation",
              (event) => resolve(event.effectiveDirective), { once: true }));
          try {
            await fetch("https://example.com/");
            return { fetched: true };
          } catch {
            return { fetched: false, directive: await violation };
          }
        }"""
    )
    assert result == {"fetched": False, "directive": "connect-src"}, result


def check_remote_loads_blocked(page: Page) -> None:
    """Stylesheets, media and prefetch are refused too, not only fetch (default-src)."""
    directives = page.evaluate(
        """async () => {
          const seen = [];
          document.addEventListener("securitypolicyviolation",
            (event) => seen.push(event.effectiveDirective));
          const link = (rel) => Object.assign(document.createElement("link"),
            { rel, href: `http://127.0.0.1:9/${rel}` });
          document.head.append(link("stylesheet"), link("prefetch"));
          const audio = Object.assign(new Audio(), { src: "http://127.0.0.1:9/a.wav" });
          audio.load();
          await new Promise((resolve) => setTimeout(resolve, 500));
          return seen.sort();
        }"""
    )
    assert directives == ["default-src", "media-src", "style-src-elem"], directives


def check_modes_and_views(page: Page) -> None:
    modes = page.get_by_role("navigation", name="Modes").get_by_role("button")
    labels = modes.all_inner_texts()
    assert labels == ["View", "Compare", "JWT"], labels
    for label in labels[1:]:
        modes.filter(has_text=label).click()
        expect(page.locator("main")).not_to_be_empty()
    modes.filter(has_text="View").click()
    page.get_by_role("button", name="Try a sample").click()
    expect(
        page.get_by_role("button", name="sample-orders.json", exact=True)
    ).to_be_visible()
    for view in ("Tree", "Raw"):
        page.get_by_role("tab", name=view).click()
        expect(page.get_by_role("tabpanel")).not_to_be_empty()
    # With a document open, Compare mounts its lazy chunk: its inputs, not
    # the shell's empty state or a loading placeholder.
    modes.filter(has_text="Compare").click()
    expect(page.get_by_role("region", name="Compare")).to_be_visible()
    expect(page.get_by_test_id("compare-right")).to_be_visible()
    modes.filter(has_text="View").click()


def check_values_fit(page: Page) -> None:
    """The active change's values wrap inside their box and settle.

    Regression: the values were measured with the wrong gutter, so every row
    scrolled sideways, and the details column's scrollbar coming and going
    made them re-measure without end, starting a pager worker each time.
    """
    # Both sides changed, and each value's pager starts its own worker:
    # wait for both before counting, so only restarts count.
    lists = page.get_by_test_id("compare-details").get_by_role("list")
    expect(lists).to_have_count(2)
    for side in ("Left value", "Right value"):
        rows = page.get_by_role("list", name=side).get_by_test_id("pager-row")
        expect(rows.first).to_be_visible()
        expect(rows.first).not_to_have_text("…")
    # Counted in the page: Playwright does not report an extension page's workers.
    page.evaluate(
        """() => {
          window.jwbWorkers = 0;
          const Base = window.Worker;
          window.Worker = class extends Base {
            constructor(...args) { super(...args); window.jwbWorkers += 1; }
          };
        }"""
    )
    page.wait_for_timeout(1500)
    started = page.evaluate("() => window.jwbWorkers")
    assert started == 0, f"{started} workers started while the page sat idle"
    sideways = lists.evaluate_all(
        "(lists) => lists.map((list) => list.scrollWidth - list.clientWidth)"
    )
    assert sideways and max(sideways) <= 0, f"values scroll sideways by {sideways} px"


def compare_long_value_in_tab(page: Page) -> None:
    page.get_by_role("navigation", name="Modes").get_by_role(
        "button", name="Compare", exact=True
    ).click()
    sample = json.loads(page.get_by_label("Left JSON").input_value())
    sample[0]["status"] = "x" * 3000
    page.get_by_label("Right JSON").fill(json.dumps(sample))
    expect(page.get_by_test_id("compare-right")).to_contain_text("Valid")
    page.get_by_role("button", name="Compare Ctrl Enter").click()
    check_values_fit(page)


def main() -> None:
    build()
    steps = Steps()
    with sync_playwright() as playwright, extension(playwright) as (context, id):
        page = context.new_page()
        errors = ConsoleErrors(page)
        page.set_viewport_size({"width": 1280, "height": 800})
        page.goto(f"chrome-extension://{id}/index.html?surface=tab")

        steps.run(
            "the workbench page boots in a full tab",
            lambda: expect(
                page.get_by_role("heading", name="Drop a file to start")
            ).to_be_visible(),
        )
        steps.run("the manifest has exactly the audited permissions", lambda: check_manifest(page))
        steps.run("WebAssembly instantiates under the CSP", lambda: check_wasm(page))
        steps.run("every mode and view mounts", lambda: check_modes_and_views(page))
        page.set_viewport_size({"width": 1280, "height": 500})
        steps.run(
            "Compare shows a long changed value whole, wrapped, and settles",
            lambda: compare_long_value_in_tab(page),
        )
        steps.run("no console errors", lambda: _assert_none(errors.messages))
        # Last on this page: the blocked fetch logs a CSP console error by design.
        steps.run("the page cannot reach the network", lambda: check_network_blocked(page))
        steps.run(
            "remote stylesheets, media and prefetch are blocked",
            lambda: check_remote_loads_blocked(page),
        )

        panel = context.new_page()
        panel_errors = ConsoleErrors(panel)
        panel.set_viewport_size({"width": 400, "height": 800})
        panel.goto(f"chrome-extension://{id}/index.html")

        def fits_side_panel() -> None:
            expect(panel.get_by_test_id("shell-open-file")).to_be_visible()
            assert_fits(panel)
            panel.get_by_role("button", name="Try a sample").click()
            expect(panel.get_by_test_id("shell-status")).to_be_visible()
            assert_fits(panel)
            _assert_none(panel_errors.messages)

        def compare_cards_fit() -> None:
            # Regression: a card with a long line grew past its row, so its
            # right border and badge were cut off at the panel's edge.
            panel.get_by_role("navigation", name="Modes").get_by_role(
                "button", name="Compare", exact=True
            ).click()
            # The sample with one value made long: a long line in a card
            # widened it past its row.
            sample = json.loads(panel.get_by_label("Left JSON").input_value())
            sample[0]["status"] = "x" * 300
            panel.get_by_label("Right JSON").fill(json.dumps(sample))
            expect(panel.get_by_test_id("compare-right")).to_contain_text("Valid")
            panel.get_by_role("button", name="Compare Ctrl Enter").click()
            cards = panel.locator(".compare-card-line")
            expect(cards.first).to_be_visible()
            # How far a card's border reaches past its row, which clips it.
            past = panel.evaluate(
                """() => Math.max(...[...document.querySelectorAll('.compare-card-line')]
                  .map((card) => card.getBoundingClientRect().right
                    - card.parentElement.getBoundingClientRect().right))"""
            )
            assert past <= 0, f"a change card runs {past} px past its row"
            check_values_fit(panel)
            # A short panel: the values under the cards leave the cards room.
            panel.set_viewport_size({"width": 400, "height": 500})
            try:
                height = panel.locator(".compare-list").evaluate(
                    "(list) => list.getBoundingClientRect().height"
                )
                assert height >= 100, f"the change cards have {height} px"
            finally:
                panel.set_viewport_size({"width": 400, "height": 800})
            assert_fits(panel)
            _assert_none(panel_errors.messages)

        steps.run("the side panel layout fits 400 px", fits_side_panel)
        steps.run("Compare's change cards fit the 400 px side panel", compare_cards_fit)
    steps.exit()


def _assert_none(messages: list[str]) -> None:
    assert not messages, messages


if __name__ == "__main__":
    main()
