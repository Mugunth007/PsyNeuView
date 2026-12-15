/**
 * Custom Playwright test fixtures for the PsyNeuView E2E suite (#147).
 *
 * Two flavors — pick at the import site:
 *   - `readOnlyTest`: no per-test reset. Use for tests that only read
 *     backend state (the app-shell smoke is the canonical example).
 *   - `mutatingTest`: POSTs /api/test/reset before each test, which
 *     clears PSYNEUVIEW_WORKING_DIR and restarts the warm worker. Use
 *     when a test loads a demo, edits source, runs a model, etc.
 *
 * `mutatingTest` is markedly slower because the warm worker re-imports
 * PsyNeuLink on every restart (~1.7s). Don't reach for it unless the
 * test actually mutates state.
 */

import { test as base, expect } from "@playwright/test";

/**
 * Key holding the Open menu's folded sections (#845, #1135).
 * Kept as a literal rather than imported from src — the e2e suite drives the
 * built app from outside, and shouldn't compile app modules into the tests.
 */
const COLLAPSED_SECTIONS_KEY = "psyneuview.openMenu.collapsedSections";
const SHOWN_DEV_SECTIONS_KEY = "psyneuview.openMenu.shownDevSections";
const DEV_SECTIONS = ["examples", "references", "demos"];
/**
 * Key holding the answer to the first-launch orientation offer (#1310). The
 * harness answers it ("never") so no spec meets the dialog by surprise; a
 * spec about the offer removes the key in its own `addInitScript`.
 */
const ORIENTATION_OFFER_KEY = "psyneuview.orientation.offer";
/** Folded Tutorials-menu sections (#8). Kept literal, like the keys above. */
const TUTORIALS_FOLDED_KEY = "psyneuview.tutorials.foldedSections";
/**
 * Automatic layout (#24). Models now open "Like show_graph"; the suite was
 * written against Layered (positions, the tutorials' screenshots), so it keeps
 * Layered unless a spec asks otherwise. A spec about the default clears the key
 * in its own `addInitScript`.
 */
const LAYOUT_DEFAULT_KEY = "psyneuview.graph.layoutDefault";
/**
 * Keep inputs on the bottom and outputs on top (#219). On in automatic
 * layouts by default, which moves nodes in Layered layouts the suite's
 * positions were written against, so the suite has it off unless a spec asks
 * otherwise. Like show_graph keeps the rule already (io-role-rows.spec.ts).
 * A spec about the setting sets the key in its own `addInitScript`.
 */
const IO_ROWS_KEY = "psyneuview.graph.ioRows";
/**
 * Which panels show (#189). The window now opens with the graph alone; the
 * suite was written with the code editor and the bottom panel (Inspector, Run,
 * Learn…) on screen, so it keeps them on unless a spec asks otherwise. A spec
 * about the default sets the keys in its own `addInitScript`.
 */
/**
 * How the Components panel opens (#113). It now opens as the icon strip by
 * default (#345); the suite was written with the word list showing (search
 * box, sections), so it keeps the word list unless a spec asks otherwise. A
 * spec about the default removes the key in its own `addInitScript`.
 */
const COMPONENTS_START_KEY = "psyneuview.components.start";
const LAYOUT_CODE_VISIBLE_KEY = "psyneuview_layout_code_visible";
const LAYOUT_BOTTOM_VISIBLE_KEY = "psyneuview_layout_bottom_visible";

/**
 * Start with the Open menu's catalog sections expanded.
 *
 * The menu now opens with every section folded (#1135), which is right for
 * someone opening the app and wrong for a test that just wants to reach a
 * model: a spec that clicks Open and then clicks a model label would hang on
 * a label that isn't rendered. Fifteen specs broke exactly that way.
 *
 * Seeding here rather than in each spec keeps the fold state out of tests that
 * aren't about folding, and means a new spec doesn't have to know about it.
 *
 * Two details that matter:
 *  - It writes only when the key is *unset*, so a spec that folds something
 *    and reloads still sees its own state. Unconditional seeding would
 *    overwrite on every navigation and quietly break the persistence check.
 *  - An empty array is what the app reads as "expanded everything on purpose",
 *    which is precisely the state these tests want.
 *
 * A spec that needs the real first-run default can clear the key in its own
 * `addInitScript` — those run after this one.
 */
async function expandOpenMenuSections(page: import("@playwright/test").Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "[]");
  }, COLLAPSED_SECTIONS_KEY);
  // #1228: catalogs under development are hidden outside developer mode, and
  // specs open reference and demo models from them. Switch them on the way a
  // user can in Settings — same "only when unset" rule, so a spec about the
  // hiding clears the key in its own init script.
  await page.addInitScript(
    ([key, ids]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(ids));
    },
    [SHOWN_DEV_SECTIONS_KEY, [...DEV_SECTIONS]] as const,
  );
  // #8: the Tutorials menu's sections all open, so specs that pick a
  // walkthrough from it needn't unfold one first. A spec about folding clears
  // the key in its own init script.
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "[]");
  }, TUTORIALS_FOLDED_KEY);
  // #1310: the orientation offer is for a person's first launch, never a test's.
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "never");
  }, ORIENTATION_OFFER_KEY);
  // #24: the suite's layouts are Layered unless a spec chooses (see above).
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "layered");
  }, LAYOUT_DEFAULT_KEY);
  // #219: inputs and outputs left where the layout puts them (see above).
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "off");
  }, IO_ROWS_KEY);
  // #345: the Components panel as the word list, as the suite expects.
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "open");
  }, COMPONENTS_START_KEY);
  // #189: the code editor and the bottom panel on, as the suite expects.
  await page.addInitScript(
    (keys) => {
      for (const key of keys) {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, "true");
      }
    },
    [LAYOUT_CODE_VISIBLE_KEY, LAYOUT_BOTTOM_VISIBLE_KEY],
  );
}

/** Where the page keeps the assistant's page secret (#381); utils/pageSecret.ts. */
const PAGE_SECRET_KEY = "psyneuview.pageSecret";

/**
 * Give the page this launch's assistant secret (#381), as the Mac app's user
 * script and the printed one-time link do for real: from the harness's
 * test-only route, into sessionStorage before the page's scripts run. Without
 * it every assistant route answers 403. A spec about a page without the
 * secret removes the key in its own `addInitScript`.
 */
async function holdPageSecret(page: import("@playwright/test").Page, request: import("@playwright/test").APIRequestContext) {
  const resp = await request.get("/api/test/page-secret").catch(() => null);
  if (!resp || !resp.ok()) return;
  const { secret } = (await resp.json()) as { secret?: string };
  if (!secret) return;
  await page.addInitScript(
    ([key, value]) => {
      try {
        if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, value);
      } catch {
        // A page that refuses storage simply has no secret.
      }
    },
    [PAGE_SECRET_KEY, secret] as const,
  );
}

export const readOnlyTest = base.extend({
  page: async ({ page, request }, use) => {
    await expandOpenMenuSections(page);
    await holdPageSecret(page, request);
    await use(page);
  },
});

export const mutatingTest = base.extend({
  page: async ({ page, request }, use) => {
    // 30s (vs the 20s action default) — the reset can be slow when the CI
    // backend is briefly busy, and a timeout here fails the whole test in the
    // fixture, unrelated to what it's testing (#160).
    const resp = await request.post("/api/test/reset", { timeout: 30_000 });
    if (!resp.ok()) {
      throw new Error(
        `mutatingTest beforeEach: /api/test/reset returned ${resp.status()} — ` +
          `is the backend running with PSYNEUVIEW_TEST_MODE=1?`,
      );
    }
    await expandOpenMenuSections(page);
    await holdPageSecret(page, request);
    await use(page);
  },
});

/**
 * Scheduling-condition arrows start hidden (#123). A spec about those arrows,
 * their badges or the legend that explains them shows them the way a user
 * would choose to in Settings ▸ Appearance — only when unset, so a spec that
 * hides them and reloads still sees its own choice.
 */
const SCHEDULING_ARROWS_KEY = "psyneuview.graph.schedulingArrows";
export async function showSchedulingArrows(page: import("@playwright/test").Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "shown");
  }, SCHEDULING_ARROWS_KEY);
}

/**
 * The Cognitive Neuroscience Course is hidden from the Tutorials menu by
 * default (#136). A spec that picks a course walkthrough from the menu, or
 * checks the menu's sections, shows it the way a user would, by unticking
 * Settings ▸ Tutorials and Voice ▸ Hide the Cognitive Neuroscience Course.
 * Only when unset, so a spec that hides it and reloads keeps its choice.
 */
const HIDE_COURSE_KEY = "psyneuview.tutorials.hideCourse";
export async function showCourse(page: import("@playwright/test").Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "off");
  }, HIDE_COURSE_KEY);
}

/**
 * The toolbar's Tutorials ▾ and Save buttons are hidden by default (#772). The
 * suite runs without them, as a person does: reach the walkthroughs with
 * `openTutorials` and save with `saveModel`. A spec about one of the buttons
 * shows it as Settings ▸ Appearance ▸ Toolbar would, only when unset.
 */
const TUTORIALS_BUTTON_KEY = "psyneuview.toolbar.tutorialsMenu";
export async function showTutorialsButton(page: import("@playwright/test").Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "shown");
  }, TUTORIALS_BUTTON_KEY);
}
const SAVE_BUTTON_KEY = "psyneuview.toolbar.saveButton";
export async function showSaveButton(page: import("@playwright/test").Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, "always");
  }, SAVE_BUTTON_KEY);
}

/** Help ▾ ▸ Tutorials, where the walkthroughs are. */
export async function openTutorials(page: import("@playwright/test").Page) {
  if (!(await page.getByTestId("help-menu-list").isVisible())) await page.getByTestId("help-menu-button").click();
  await page.getByTestId("help-menu-tutorials").click();
  await expect(page.getByTestId("walkthrough-menu-list")).toBeVisible();
}

/** Close the walkthroughs' list and the menu it is in: Escape takes the innermost first. */
export async function closeTutorials(page: import("@playwright/test").Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("walkthrough-menu-list")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("help-menu-list")).toHaveCount(0);
}

/** File ▸ Save: waits until there is something to save. */
export async function saveModel(page: import("@playwright/test").Page) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("file-menu-save").click();
}

/**
 * The test ids of the graph's view options that used to be More ▾ rows, by the
 * name the More menu gave them. They live in Advanced Graph View Options now
 * (#123): open it with `graph-view-options-button`, then click the checkbox.
 */
export const VIEW_OPTION_IDS: Record<string, string> = {
  Controller: "graph-view-option-controller",
  Learning: "graph-view-option-learning",
  CIMs: "graph-view-option-cims",
  Inactive: "graph-view-option-inactive",
};

/** Exported so a spec about folding, or about the panels, can opt out of the seeding above. */
export {
  COLLAPSED_SECTIONS_KEY,
  SHOWN_DEV_SECTIONS_KEY,
  ORIENTATION_OFFER_KEY,
  TUTORIALS_FOLDED_KEY,
  LAYOUT_CODE_VISIBLE_KEY,
  LAYOUT_BOTTOM_VISIBLE_KEY,
};

/**
 * Fold the Components panel to its icon strip, if it's open.
 *
 * The suite opens the panel in full (260px), which takes room from the
 * canvas, so depending on how the loaded layout zooms the graph a node a test
 * wants to click can sit by the panel (#160). The panel is never hidden now
 * (#553): folded, it is the 48px strip, with its tab on its edge, as a person
 * would fold it.
 *
 * Call this in any spec that clicks canvas nodes and doesn't need the palette.
 */
export async function closePalette(page: import("@playwright/test").Page) {
  const palette = page.getByTestId("palette-sidebar");
  const fold = palette.getByTestId("palette-fold");
  if (!(await fold.isVisible().catch(() => false))) return;
  await fold.click();
  await expect(palette.getByTestId("palette-strip-expand")).toBeVisible({ timeout: 5000 });
  await expect.poll(async () => (await palette.boundingBox())?.width ?? 0, { timeout: 5000 }).toBe(48);
}

/**
 * Locate a canvas node by the name the model gives it.
 *
 * React Flow sets `data-id` from the node id, but an id can pick up a
 * session-counter suffix once several models have loaded in one run
 * ("STATE-7", "input_node-10"). So match the exact name **or** name + "-<n>" —
 * deliberately not a bare `^=` prefix, which would also catch a sibling like
 * "LC_objective" when you asked for "LC".
 *
 * This pattern was written correctly in two specs and loosely in two others;
 * it lives here now so there is one answer to "how do I address a node".
 */
export function canvasNode(page: import("@playwright/test").Page, name: string) {
  return page.locator(
    `.react-flow__node[data-id="${name}"], .react-flow__node[data-id^="${name}-"]`,
  );
}

/**
 * Fit the graph into the canvas, and wait for the transform to settle.
 */
export async function fitGraph(page: import("@playwright/test").Page) {
  const fitView = page.locator(".react-flow__controls-fitview");
  await expect(fitView).toBeVisible({ timeout: 10_000 });
  await fitView.click();
  await page.waitForTimeout(300);
}

/**
 * Select a canvas node — with the two guards #999 taught us to need.
 *
 * Clicking a React Flow node is geometry-dependent in ways that bite only on
 * some runners, which is why #999 read as a flake for three weeks:
 *
 *  1. **The palette overlays the canvas.** It can sit on top of the target,
 *     which stays "visible, enabled and stable" while the palette swallows
 *     every pointer event, burning the full actionTimeout (#160).
 *  2. **A node outside the viewport keeps its bounding box.** React Flow clips
 *     it visually, but Playwright still judges it visible and aims at a point
 *     the graph toolbar owns — the click is then intercepted by "Reset Custom
 *     Layout" until the action times out. Fitting first is what a user would
 *     do, and it makes the target depend on the graph rather than on how tall
 *     the results panel happens to be.
 *
 * The visibility assertion runs first so a missing node fails with "never
 * rendered" instead of a bare click timeout. If the click is intercepted
 * anyway, Playwright's call log names the intercepting element — read the
 * uploaded CI artifact, not just the Actions summary line.
 */
export async function clickCanvasNode(page: import("@playwright/test").Page, name: string) {
  const node = canvasNode(page, name).first();
  await expect(node, `canvas node "${name}" never rendered`).toBeVisible({ timeout: 30_000 });
  await closePalette(page);
  await fitGraph(page);
  await node.click();
  return node;
}

export { expect };
