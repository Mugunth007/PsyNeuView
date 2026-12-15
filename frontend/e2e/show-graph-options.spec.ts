/**
 * The show_graph tab's options, pressed in the page (#773).
 *
 * Each can be turned on and off, quickly too, and the picture returns to what
 * it was. One with nothing to show on a model is grayed out and says why; one
 * that is ticked but can't be drawn is named in one plain sentence, with the
 * press that settles it, and the rest are still drawn. What PsyNeuLink can and
 * can't draw is `backend/tests/test_show_graph_options.py`; every model is
 * `show-graph-options-sweep.spec.ts`.
 */
import type { Page } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect } from "./test-base";
import { BACKEND_DIR, loaded, openModel, settledBoxes, toggleOption, viewSelect } from "./showGraphViews";

const option = (page: Page, key: string) => page.getByTestId(`show-graph-option-show_${key}`);
const picture = (page: Page) => page.getByTestId("show-graph-picture");
const error = (page: Page) => page.getByTestId("show-graph-error");

/** The picture, once it is the one for the boxes as they are. */
async function drawn(page: Page): Promise<string> {
  await expect(page.getByRole("button", { name: "Loading…" })).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByTestId("show-graph-viewport")).toHaveAttribute("data-stale", "false");
  return picture(page).innerHTML();
}

async function openTab(page: Page, model: string) {
  await page.goto("/");
  await openModel(page, model);
  await page.getByTestId("tab-show_graph").click();
  await expect(picture(page)).toBeVisible({ timeout: 60_000 });
  return drawn(page);
}

test("options go on and off, quickly too, and the picture comes back @ci", async ({ page }) => {
  test.setTimeout(240_000);
  const start = await openTab(page, "demos/stroop_with_control.py");

  // The controller is shown to begin with; Types used to end in an error then.
  await expect(option(page, "controller")).toBeChecked();
  await option(page, "types").click();
  await expect(picture(page)).toContainText("ControlMechanism", { timeout: 60_000 });
  await expect(error(page)).toHaveCount(0);

  // Dimensions used to do nothing.
  await option(page, "dimensions").click();
  await expect(picture(page)).toContainText("in (", { timeout: 60_000 });

  await option(page, "types").click();
  await option(page, "dimensions").click();
  await expect.poll(() => picture(page).innerHTML(), { timeout: 60_000 }).toBe(start);

  // Without waiting for any of them.
  const keys = ["cim", "node_structure", "types", "projection_labels"];
  for (const key of keys) await option(page, key).click();
  await expect(picture(page)).toContainText("InputPorts", { timeout: 60_000 });
  for (const key of [...keys].reverse()) await option(page, key).click();
  await expect.poll(() => picture(page).innerHTML(), { timeout: 60_000 }).toBe(start);
  await drawn(page);
});

test("an option with nothing to show is grayed out with the reason @ci", async ({ page }) => {
  await openTab(page, "demos/stroop_with_control.py");
  for (const [key, why] of [
    ["learning", "This composition has no learning to show."],
    ["pytorch", "Only an AutodiffComposition has a PyTorch view."],
  ]) {
    await expect(option(page, key)).toBeDisabled();
    await expect(page.getByTestId(`show-graph-option-label-show_${key}`)).toHaveAttribute("data-tip", why);
  }
  await expect(option(page, "controller")).toBeEnabled();
});

test("learning ticked for the graph points to PyTorch View, and one press shows it @ci", async ({ page }) => {
  test.setTimeout(180_000);
  await openTab(page, "demos/autodiff_feedforward.py");
  await toggleOption(page, "Learning"); // in the graph's own options
  const note = page.getByTestId("show-graph-left-off-show_learning");
  await expect(note).toContainText("only in PyTorch View", { timeout: 60_000 });
  await expect(picture(page)).toBeVisible();
  await expect(error(page)).toHaveCount(0);

  await page.getByTestId("show-graph-left-off-show_learning-action").click();
  await expect(note).toHaveCount(0, { timeout: 60_000 });
  await expect(option(page, "pytorch")).toBeChecked();
  await expect(option(page, "learning")).toBeChecked();
});

test("the tab follows the composition entered on the graph, options on @ci", async ({ page }) => {
  test.setTimeout(180_000);
  await openTab(page, "demos/nested_compositions.py");
  await option(page, "cim").click();
  await expect(picture(page)).toContainText("outer_comp INPUT", { timeout: 60_000 });
  await Promise.all([loaded(page), viewSelect(page).selectOption("inner_comp")]);
  await settledBoxes(page);
  await expect(picture(page)).not.toContainText("outer_comp", { timeout: 60_000 });
  await drawn(page);
  await expect(picture(page)).toContainText("inner_comp");
  await expect(error(page)).toHaveCount(0);
});

test("another model opened with options on is drawn with them, and nothing of the last one @ci", async ({ page }) => {
  test.setTimeout(180_000);
  await openTab(page, "demos/stroop_with_control.py");
  for (const key of ["cim", "types", "dimensions"]) await option(page, key).click();
  await expect(picture(page)).toContainText("ControlMechanism", { timeout: 60_000 });

  // This one has no controller: the box that was ticked is grayed out, the others still count.
  await openModel(page, "demos/nested_compositions.py");
  await expect(picture(page)).toContainText("outer_comp INPUT", { timeout: 60_000 });
  const drawing = await drawn(page);
  expect(drawing).toContain("TransferMechanism");
  expect(drawing).toContain("in (");
  expect(drawing).not.toContain("ControlMechanism");
  await expect(option(page, "controller")).toBeDisabled();
  await expect(error(page)).toHaveCount(0);

  // Back to the first, which has one.
  await openModel(page, "demos/stroop_with_control.py");
  await expect(picture(page)).toContainText("ControlMechanism", { timeout: 60_000 });
  await expect(option(page, "controller")).toBeEnabled();
  await expect(error(page)).toHaveCount(0);
});

test("turning Learning on keeps code that isn't saved yet @ci", async ({ page }) => {
  test.setTimeout(180_000);
  const file = path.join(mkdtempSync(path.join(tmpdir(), "options773-")), "xor_learning.py");
  const code = readFileSync(path.join(BACKEND_DIR, "demos/xor_learning.py"), "utf8");
  writeFileSync(file, code);
  await openTab(page, file);

  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(`${code}\nextra_773 = pnl.TransferMechanism(name='extra_773')\nxor_comp.add_node(extra_773)\n`);
  const extra = page.locator('.react-flow__node[data-id^="extra_773"]');
  await expect(extra).toBeVisible({ timeout: 60_000 });
  await expect(picture(page)).toContainText("extra_773", { timeout: 60_000 });

  await option(page, "learning").click();
  await expect(picture(page)).toContainText("Learning Mechanism", { timeout: 60_000 });
  await drawn(page);
  await settledBoxes(page);
  await expect(extra).toBeVisible();
  await expect(picture(page)).toContainText("extra_773");
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+End");
  await expect(page.locator(".cm-content")).toContainText("extra_773");
  expect(readFileSync(file, "utf8"), "and it isn't saved behind your back").toBe(code);
});

test("a server fault is told in plain words, and the next press recovers @ci", async ({ page }) => {
  const start = await openTab(page, "demos/stroop_with_control.py");
  await page.route("**/api/model/show-graph", (route) => route.abort());
  await option(page, "cim").click();
  await expect(error(page)).toContainText("server didn't answer");
  await expect(picture(page), "no old picture under the error").toHaveCount(0);
  await page.unroute("**/api/model/show-graph");
  await option(page, "cim").click();
  await expect.poll(() => picture(page).innerHTML().catch(() => ""), { timeout: 60_000 }).toBe(start);
  await expect(error(page)).toHaveCount(0);
});
