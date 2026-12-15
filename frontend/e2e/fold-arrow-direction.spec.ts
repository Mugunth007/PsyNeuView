/**
 * Fold arrows turn with the fold (#463).
 *
 * A row's arrow points right (▸) when its section is closed and down (▾) when
 * it is open; a panel tab's arrow points the way the content will move
 * (#418). In 0.6.16-rc2 every row arrow stayed ▸, because the shared Chevron
 * set an inline rotation that beat the CSS turn. These tests read what the
 * browser actually draws, the arrow's computed rotation, for every fold the
 * #418 standard lists, closed and open, and check it agrees with the
 * control's `aria-expanded`.
 *
 * Set FOLD_ARROW_SHOTS to a folder, and FOLD_ARROW_LABEL to "before" or
 * "after", to also save numbered screenshots of a few folds.
 */
import path from "path";
import type { Locator, Page } from "@playwright/test";
import { readOnlyTest as test, mutatingTest, expect, closePalette, fitGraph, openTutorials, closeTutorials } from "./test-base";

const SHOTS = process.env.FOLD_ARROW_SHOTS;
const LABEL = process.env.FOLD_ARROW_LABEL === "after" ? "after" : "before";

async function openStroop(page: Page) {
  await page.goto("/");
  await page.getByTestId("open-menu").click();
  await page.getByTestId("file-menu-open").click(); // the catalogs are in File ▸ Open (#712)
  await page.getByText("Stroop").first().click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

/** Run the model and wait for its five trials, so Run State has a trace to show. */
async function runStroop(page: Page) {
  await page.getByTestId("tab-run").click();
  const run = page.getByRole("button", { name: /Run Model/ });
  await expect(run).toBeEnabled({ timeout: 30_000 });
  await run.click();
  await expect(page.getByTestId("run-panel").getByText(/^Trial 5( · \d+\.\d\d s)?$/)).toBeVisible({ timeout: 60_000 });
}

/** Select a mechanism on the graph, for the Inspector. */
async function selectANode(page: Page) {
  await closePalette(page);
  await fitGraph(page);
  await page.locator(".react-flow__node").filter({ hasNot: page.locator(".react-flow__node") }).first().click();
}

/** The angle the browser turns an element by, in whole degrees, 0 to 359. */
async function angleOf(el: Locator): Promise<number> {
  return el.evaluate((node) => {
    const t = getComputedStyle(node).transform;
    if (!t || t === "none") return 0;
    const m = new DOMMatrixReadOnly(t);
    const deg = Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI);
    return ((deg % 360) + 360) % 360;
  });
}

/**
 * A row's arrow (the first in `host`, a button or summary) is turned 90° when
 * `host` says it is open and not at all when it says it is closed, and its
 * own data-open agrees. Polled, since the turn takes 0.12s.
 */
async function expectRowArrowMatches(host: Locator, want?: "true" | "false") {
  const arrow = host.locator("[data-disclosure-arrow]").first();
  const svg = arrow.locator("svg");
  const expanded = await host.getAttribute("aria-expanded");
  expect(expanded === "true" || expanded === "false", "the control says whether it is open").toBe(true);
  if (want) expect(expanded).toBe(want);
  await expect(arrow).toHaveAttribute("data-open", expanded!);
  await expect.poll(() => angleOf(svg), { message: `arrow turned for aria-expanded=${expanded}` }).toBe(expanded === "true" ? 90 : 0);
}

/** Closed and open, in either order: the arrow follows the control. */
async function expectFoldTurns(host: Locator) {
  const first = (await host.getAttribute("aria-expanded")) as "true" | "false";
  const other = first === "true" ? "false" : "true";
  await expectRowArrowMatches(host, first);
  await host.click();
  await expect(host).toHaveAttribute("aria-expanded", other);
  await expectRowArrowMatches(host, other);
  await host.click();
  await expect(host).toHaveAttribute("aria-expanded", first);
  await expectRowArrowMatches(host, first);
}

/** Every visible row arrow on the page is turned as its control says. */
async function expectEveryArrowMatches(page: Page) {
  const read = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-disclosure-arrow]")]
        .filter((a) => (a as HTMLElement).checkVisibility({ visibilityProperty: true }))
        .flatMap((arrow) => {
          const host = arrow.closest("button, summary");
          const svg = arrow.querySelector("svg");
          const what = (host ?? arrow.parentElement)?.textContent?.trim().slice(0, 40) ?? "?";
          if (!host || !svg) return [`"${what}": no control or no arrow`];
          const t = getComputedStyle(svg).transform;
          const m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
          const deg = m ? (((Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI)) % 360) + 360) % 360 : 0;
          const want = host.getAttribute("aria-expanded") === "true" ? 90 : 0;
          return deg === want ? [] : [`"${what}": aria-expanded=${host.getAttribute("aria-expanded")} but the arrow is at ${deg}°`];
        }),
    );
  await expect.poll(read, { message: "row arrows that disagree with their control" }).toEqual([]);
}

const ROTATION = { right: 0, down: 90, left: 180, up: 270 } as const;
type Dir = keyof typeof ROTATION;

/** A panel tab's arrow points `open` when the pane is open and `closed` when it is collapsed. */
async function expectTabArrow(tab: Locator, open: Dir, closed: Dir) {
  const dir = (await tab.getAttribute("aria-expanded")) === "true" ? open : closed;
  const svg = tab.locator("svg");
  await expect(svg).toHaveAttribute("data-direction", dir);
  await expect.poll(() => angleOf(svg), { message: `tab arrow points ${dir}` }).toBe(ROTATION[dir]);
}

async function shot(page: Page, n: number, name: string, target?: Locator) {
  if (!SHOTS) return;
  // Pairs: before and after of the same fold sit side by side.
  const num = String(n * 2 + (LABEL === "after" ? 2 : 1)).padStart(2, "0");
  await page.waitForTimeout(250);
  await (target ?? page).screenshot({ path: path.join(SHOTS, `${num}-${LABEL}-${name}.png`) });
}

test.describe("fold arrows turn with the fold (#463)", { tag: "@ci" }, () => {
  test("each listed row and section: ▸ closed, ▾ open, as aria-expanded says", async ({ page }) => {
    await openStroop(page);

    // The Components tree.
    const treeRow = page.getByTestId("palette-sidebar").locator("button[aria-expanded]").filter({ hasText: /mechanisms/i }).first();
    await expectFoldTurns(treeRow);
    await expectEveryArrowMatches(page);

    // The Model Diagnostics bar: closed, its arrow is ▸.
    const diag = page.getByTestId("diagnostics-toggle");
    await expectRowArrowMatches(diag, "false");

    // The Inspector: a node's inherited parameters.
    await selectANode(page);
    await page.getByTestId("tab-inspector").click();
    const inherited = page.getByTestId("panel-inspector").locator("summary").filter({ hasText: "Inherited" }).first();
    await expectFoldTurns(inherited);
    await expectEveryArrowMatches(page);

    // The Run panel: Paste CSV, a <details>.
    await page.getByTestId("tab-run").click();
    const byNode = page.getByTestId("run-grouping").getByRole("button", { name: "By node" });
    if ((await byNode.getAttribute("aria-pressed")) !== "true") await byNode.click();
    const paste = page.getByTestId("run-panel").locator("summary").filter({ hasText: "Paste CSV" }).first();
    await expectFoldTurns(paste);
    await expectEveryArrowMatches(page);

    // The Open menu: section headings.
    await page.getByTestId("open-menu").click();
    // The catalogs are in File ▸ Open (#712).
    await page.getByTestId("file-menu-open").click();
    const section = page.locator('[data-testid^="open-menu-section-"] button[aria-expanded]').first();
    await expectFoldTurns(section);
    await expectEveryArrowMatches(page);
    // Escape closes the innermost first (#712): File ▸ Open, then File. With
    // File still open, the pointer reaching Tutorials would open it on hover
    // and the click below would close it again.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("open-menu-list")).toHaveCount(0);

    // The Tutorials menu: its groups.
    await openTutorials(page);
    const group = page.locator('[data-testid^="tutorials-section-"]').first();
    await expectFoldTurns(group);
    await expectEveryArrowMatches(page);
    await closeTutorials(page);

    // Settings: a section's heading.
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-appearance").click();
    const heading = page.locator('[data-testid^="settings-group-"] > button[aria-expanded]').first();
    await expectFoldTurns(heading);
    await expectEveryArrowMatches(page);
  });

  test("panel tabs point the way the content will move, open and collapsed", async ({ page }) => {
    await openStroop(page);
    // The code pane folds to the left: ◂ open, ▸ collapsed.
    const code = page.getByTestId("code-pane-toggle");
    await expectTabArrow(code, "left", "right");
    await code.click();
    await expect(code).toHaveAttribute("aria-expanded", "false");
    await expectTabArrow(code, "left", "right");
    await code.click();
    await expect(code).toHaveAttribute("aria-expanded", "true");
    await expectTabArrow(code, "left", "right");

    // The bottom panel folds down: ▾ open, ▴ collapsed.
    const bottom = page.getByTestId("bottom-panel-collapse");
    await expectTabArrow(bottom, "down", "up");
    await bottom.click();
    await expect(bottom).toHaveAttribute("aria-expanded", "false");
    await expectTabArrow(bottom, "down", "up");
    await bottom.click();
    await expect(bottom).toHaveAttribute("aria-expanded", "true");

    // The Components panel folds left to its strip: ◂ open, ▸ as the strip.
    const palette = page.getByTestId("palette-sidebar");
    await expectTabArrow(palette.getByTestId("palette-fold"), "left", "right");
    await palette.getByTestId("palette-fold").click();
    await expect.poll(async () => (await palette.boundingBox())?.width).toBe(48);
    await expectTabArrow(palette.getByTestId("palette-strip-expand"), "left", "right");
  });

  // Running the model writes results; hence a mutating test.
  mutatingTest("Run State's sections and History steps", async ({ page }) => {
    test.setTimeout(120_000);
    await openStroop(page);
    await runStroop(page);
    await page.getByTestId("tab-run-state").click();
    const state = page.getByTestId("panel-run-state");
    const fold = state.locator("summary").first();
    await expect(fold).toBeVisible({ timeout: 60_000 });
    await expectFoldTurns(fold);
    await expectEveryArrowMatches(page);

    // A History step that opens.
    await page.evaluate(() => {
      const hook = (window as any).__pnvUndoTest;
      hook.recordCodeEdit(hook.source() + "# an edit\n", "An edit");
    });
    await page.getByTestId("edit-menu-button").click(); // History is in Edit (#712)
    await page.getByTestId("history-button").click();
    const step = page.getByTestId("history-step").filter({ hasText: "An edit" }).first();
    await expectFoldTurns(step);
    await expectEveryArrowMatches(page);
  });
});

test.describe("fold arrow screenshots (#463)", () => {
  test.skip(!SHOTS, "set FOLD_ARROW_SHOTS to take them");
  mutatingTest("Inspector, Settings, Run State and the Open menu, closed and open", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1400, height: 900 });
    await openStroop(page);

    // 1. The Inspector's Inherited section.
    await selectANode(page);
    await page.getByTestId("tab-inspector").click();
    const panel = page.getByTestId("panel-inspector");
    const inherited = panel.locator("summary").filter({ hasText: "Inherited" }).first();
    await inherited.scrollIntoViewIfNeeded();
    await shot(page, 0, "inspector-closed", panel);
    await inherited.click();
    await shot(page, 1, "inspector-open", panel);

    // 2. Run State, after a run.
    await runStroop(page);
    await page.getByTestId("tab-run-state").click();
    const state = page.getByTestId("panel-run-state");
    const fold = state.locator("summary").first();
    await expect(fold).toBeVisible({ timeout: 60_000 });
    if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
    await fold.scrollIntoViewIfNeeded();
    const details = fold.locator("xpath=..");
    await shot(page, 2, "run-state-closed", details);
    await fold.click();
    await shot(page, 3, "run-state-open", details);

    // 3. The Open menu's sections.
    await page.getByTestId("open-menu").click();
    // The catalogs are in File ▸ Open (#712).
    await page.getByTestId("file-menu-open").click();
    const section = page.locator('[data-testid^="open-menu-section-"] button[aria-expanded]').first();
    const menu = page.locator('[data-testid^="open-menu-section-"]').first().locator("xpath=..");
    if ((await section.getAttribute("aria-expanded")) === "true") await section.click();
    await shot(page, 4, "open-menu-closed", menu);
    await section.click();
    await shot(page, 5, "open-menu-open", menu);
    await page.keyboard.press("Escape");

    // 4. Settings: a section's heading.
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-appearance").click();
    const heading = page.locator('[data-testid^="settings-group-"] > button[aria-expanded]').first();
    const dialog = page.getByRole("dialog").first();
    if ((await heading.getAttribute("aria-expanded")) === "true") await heading.click();
    await shot(page, 6, "settings-closed", dialog);
    await heading.click();
    await shot(page, 7, "settings-open", dialog);
  });
});
