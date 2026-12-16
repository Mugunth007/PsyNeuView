/**
 * How the model is displayed never changes its code (#780).
 *
 * Learning in the graph's options, the view, folding or entering a
 * composition: each draws the graph again, and used to do it by reading the
 * file again, which put the saved text over code not saved yet, in the editor
 * and on the graph. Every such choice, with code not saved: afterwards the
 * code, the unsaved mark and Undo are all there, the graph shows that code,
 * and the file hasn't been written. Code that doesn't build keeps the last
 * graph and says so.
 */
import type { Page } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect, VIEW_OPTION_IDS } from "./test-base";
import { BACKEND_DIR, openModel, settledBoxes, viewSelect } from "./showGraphViews";

const canvas = (page: Page) => page.getByTestId("graph-canvas");
const editor = (page: Page) => page.locator(".cm-content");
const unsaved = (page: Page) => page.getByTestId("unsaved-dot");
/** The node typed into the editor, on the graph. */
const extra = (page: Page) => canvas(page).locator('.react-flow__node[data-id*="extra_780"]');

/** The code in the editor, all of it: CodeMirror draws only the lines in view. */
const code = (page: Page) =>
  editor(page).evaluate((el) => {
    type Held = { root?: { view: EditorView } };
    type EditorView = { state: { doc: { toString(): string } } };
    const held = (el as unknown as { cmTile?: Held }).cmTile;
    return (held?.root?.view)!.state.doc.toString();
  });

async function typeCode(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

interface Opened {
  file: string;
  saved: string;
  typed: string;
}

/** Open a copy of a demo and type a node into it, not saved, until the graph shows it. */
async function openAndType(page: Page, demo: string, comp: string): Promise<Opened> {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "display780-")), `${demo}.py`);
  const saved = readFileSync(path.join(BACKEND_DIR, `demos/${demo}.py`), "utf8");
  writeFileSync(file, saved);
  await page.goto("/");
  await openModel(page, file);
  const typed = `${saved}\nextra_780 = pnl.TransferMechanism(name='extra_780')\n${comp}.add_node(extra_780)\n`;
  await typeCode(page, typed);
  await expect(extra(page)).toHaveCount(1, { timeout: 60_000 });
  await settledBoxes(page);
  return { file, saved, typed };
}

/** Wait for the graph to be drawn again after `press`. */
async function redraws(page: Page, press: () => Promise<void>) {
  await Promise.all([
    page.waitForResponse((r) => /\/api\/model\/(load|preview)$/.test(new URL(r.url()).pathname), { timeout: 60_000 }),
    press(),
  ]);
  await settledBoxes(page);
}

async function kept(page: Page, { file, saved, typed }: Opened, after: string) {
  await expect.poll(() => code(page), { message: `${after}: the code in the editor` }).toBe(typed);
  await expect(unsaved(page), `${after}: the unsaved mark`).toBeVisible();
  expect(readFileSync(file, "utf8"), `${after}: the file isn't written`).toBe(saved);
}

/** Undo reaches back past the edit, and Redo brings it again. */
async function undoes(page: Page, { typed }: Opened) {
  const key = async (k: string, until: () => Promise<boolean>) => {
    for (let i = 0; i < 12 && !(await until()); i++) {
      await page.getByRole("button", { name: k }).first().click();
      await page.waitForTimeout(700);
    }
    expect(await until(), k).toBe(true);
  };
  await key("Undo", async () => !(await code(page)).includes("extra_780"));
  await key("Redo", async () => (await code(page)) === typed);
}

async function graphOption(page: Page, label: string) {
  await page.getByTestId("graph-view-options-button").click();
  await page.getByTestId(VIEW_OPTION_IDS[label]).click();
  await page.keyboard.press("Escape");
}

const frameButton = (page: Page, name: string) => canvas(page).getByRole("button", { name, exact: true }).first();

test.describe("a display choice keeps code that isn't saved (#780)", () => {
  test.describe.configure({ timeout: 240_000 });

  test("Learning, from the graph's options and from the line that says it is hidden @ci", async ({ page }) => {
    const opened = await openAndType(page, "xor_learning", "xor_comp");
    const before = await canvas(page).locator(".react-flow__node").count();
    await redraws(page, () => graphOption(page, "Learning"));
    await kept(page, opened, "Learning on");
    await expect(extra(page)).toHaveCount(1);
    await expect.poll(() => canvas(page).locator(".react-flow__node").count()).toBeGreaterThan(before);
    await redraws(page, () => graphOption(page, "Learning"));
    await kept(page, opened, "Learning off");
    await redraws(page, () => page.getByTestId("hidden-parts-show-learning").click());
    await kept(page, opened, "Show learning");
    await expect(extra(page)).toHaveCount(1);
    await undoes(page, opened);
  });

  test("Controller, interface nodes, inactive lines and the automatic layout @ci", async ({ page }) => {
    const opened = await openAndType(page, "stroop_with_control", "Stroop_model");
    for (const label of ["Controller", "CIMs", "Inactive"]) {
      await redraws(page, () => graphOption(page, label));
      await kept(page, opened, label);
      await expect(extra(page), label).toHaveCount(1);
    }
    // A node moved by hand is in the saved layout: Auto leaves it, and Custom
    // brings it back, which a build of unsaved code has to ask for.
    const decision = canvas(page).locator(".react-flow__node-mechanismNode").filter({ hasText: "DECISION" });
    await redraws(page, () => page.getByRole("button", { name: "Layout: Auto" }).click());
    await kept(page, opened, "Layout: Custom");
    const at = async () => (await decision.getAttribute("style"))!.match(/translate\(([^)]*)\)/)![1];
    const box = (await decision.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await settledBoxes(page);
    const moved = await at();
    await redraws(page, () => page.getByRole("button", { name: "Layout: Custom" }).click());
    await kept(page, opened, "Layout: Auto");
    await expect.poll(at).not.toBe(moved);
    await redraws(page, () => page.getByRole("button", { name: "Layout: Auto" }).click());
    await kept(page, opened, "Layout: Custom again");
    await expect.poll(at).toBe(moved);
    await undoes(page, opened);
  });

  test("folding, opening, entering and leaving a composition @ci", async ({ page }) => {
    const opened = await openAndType(page, "nested_compositions", "outer_comp");
    await redraws(page, () => frameButton(page, "Collapse composition inner_comp").click());
    await kept(page, opened, "Collapse");
    await expect(extra(page)).toHaveCount(1);
    await redraws(page, () => frameButton(page, "Expand composition inner_comp").click());
    await kept(page, opened, "Expand");
    await expect(extra(page)).toHaveCount(1);
    await redraws(page, () => frameButton(page, "Inset composition inner_comp").click());
    await kept(page, opened, "Inset");
    await redraws(page, () => frameButton(page, "Enter composition inner_comp").click());
    await kept(page, opened, "Enter");
    await expect(page.getByRole("button", { name: /Full model/ })).toBeVisible();
    await redraws(page, () => page.getByRole("button", { name: /Full model/ }).click());
    await kept(page, opened, "Leave");
    await expect(extra(page)).toHaveCount(1);
    await undoes(page, opened);
  });

  test("the view menu, without asking @ci", async ({ page }) => {
    let asked = 0;
    page.on("dialog", (d) => {
      asked += 1;
      void d.accept();
    });
    const opened = await openAndType(page, "nested_compositions", "outer_comp");
    for (const view of ["outer_comp", "inner_comp", "__flat__"]) {
      await redraws(page, async () => void (await viewSelect(page).selectOption(view)));
      await kept(page, opened, `view ${view}`);
    }
    await expect(extra(page)).toHaveCount(1);
    await undoes(page, opened);
    expect(asked, "nothing is lost, so nothing is asked").toBe(0);
  });

  test("the PyTorch view @ci", async ({ page }) => {
    const opened = await openAndType(page, "autodiff_feedforward", "autodiff_comp");
    await redraws(page, async () => void (await viewSelect(page).selectOption("__pytorch__")));
    await kept(page, opened, "PyTorch view");
  });

  test("code that doesn't build stays, with the last graph and the reason @ci", async ({ page }) => {
    const opened = await openAndType(page, "nested_compositions", "outer_comp");
    const broken = { ...opened, typed: `${opened.typed}\nthis is not python\n` };
    await typeCode(page, broken.typed);
    await expect(page.getByText("Showing the last version that built.")).toBeVisible({ timeout: 60_000 });
    const nodes = await canvas(page).locator(".react-flow__node").count();

    await redraws(page, () => graphOption(page, "CIMs"));
    await kept(page, broken, "CIMs");
    expect(await canvas(page).locator(".react-flow__node").count(), "the last graph").toBe(nodes);
    await expect(page.getByText("Showing the last version that built.")).toBeVisible();

    // A frame's button says it couldn't, and its setting goes back.
    await redraws(page, () => frameButton(page, "Enter composition inner_comp").press("Enter"));
    await expect(page.getByText(/Entering inner_comp failed/)).toBeVisible();
    await kept(page, broken, "Enter");
    expect(await canvas(page).locator(".react-flow__node").count(), "the last graph").toBe(nodes);

    // Mended, the graph has what was asked for meanwhile.
    await typeCode(page, opened.typed);
    await expect.poll(() => canvas(page).locator(".react-flow__node").count(), { timeout: 60_000 }).toBeGreaterThan(nodes);
    await kept(page, opened, "mended");
  });

  test("code typed while the graph is being drawn again stays too @ci", async ({ page }) => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "display780-")), "xor_learning.py");
    const saved = readFileSync(path.join(BACKEND_DIR, "demos/xor_learning.py"), "utf8");
    writeFileSync(file, saved);
    await page.goto("/");
    await openModel(page, file);
    // Nothing unsaved yet, so this one loads the file; its answer is held while the code is typed.
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/model/load", async (route) => {
      const answer = await route.fetch();
      await held;
      await route.fulfill({ response: answer });
    });
    const asked = page.waitForRequest((r) => r.url().includes("/api/model/load"));
    await graphOption(page, "Learning");
    await asked;
    const typed = `${saved}\nextra_780 = pnl.TransferMechanism(name='extra_780')\nxor_comp.add_node(extra_780)\n`;
    await typeCode(page, typed);
    await redraws(page, async () => release());
    await kept(page, { file, saved, typed }, "typed meanwhile");
    await expect(extra(page)).toHaveCount(1, { timeout: 60_000 });
  });
});
