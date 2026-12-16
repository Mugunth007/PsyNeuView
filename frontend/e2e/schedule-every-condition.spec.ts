/**
 * Every condition the Inspector offers for a node (#770), through its form:
 * added, a number changed, that undone, and removed, leaving the code as it
 * was. PNV_CONDITIONS=AtPass,JustRan tries only those.
 *
 * Not in CI: slow: about four minutes, and what each one writes, reads back as and
 * runs like is test_condition_catalog.py's, in CI, for every condition;
 * schedule-in-inspector.spec.ts has the form itself.
 */
import type { Page } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect, closePalette, clickCanvasNode } from "./test-base";
import { openModel } from "./showGraphViews";

const MODEL = `import psyneulink as pnl

A = pnl.TransferMechanism(name='A')
B = pnl.TransferMechanism(name='B')
C = pnl.TransferMechanism(name='C')
comp = pnl.Composition(name='comp', pathways=[[A, B]])
comp.add_node(C)
`;

const inspector = (page: Page) => page.getByTestId("panel-inspector");
const section = (page: Page) => inspector(page).getByTestId("node-schedule");
const form = (page: Page) => inspector(page).getByTestId("condition-form");
const question = (page: Page) => page.getByTestId("schedule-question");
const undo = (page: Page) => page.getByTestId("undo-button").click();

async function open(page: Page, source: string) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "sched770-")), "model.py");
  writeFileSync(file, source);
  await page.goto("/");
  await openModel(page, file);
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 2000 }).catch(() => {});
  await closePalette(page);
  await page.getByTestId("tab-inspector").click();
  return file;
}
const onDisk = (file: string) => expect.poll(() => readFileSync(file, "utf8"), { timeout: 30_000 });
/** The code as it was, but for the heading the first condition was put under. */
const expectGone = (file: string) =>
  expect.poll(() => readFileSync(file, "utf8").replace("# Scheduling\n", "").trimEnd(), { timeout: 30_000 }).toBe(MODEL.trimEnd());
const select = async (page: Page, name: string) => {
  await clickCanvasNode(page, name);
  await expect(section(page)).toBeVisible();
};
/** Choose a condition in the form, and its nodes by their variables. */
async function choose(page: Page, type: string, dependency?: string) {
  await form(page).getByTestId("condition-type").first().selectOption(type);
  if (type === "AtPass") await form(page).getByTestId("condition-n").fill("0");
  if (dependency) await form(page).getByTestId("condition-dependency").selectOption(dependency);
}
async function add(page: Page, type: string, dependency?: string) {
  await section(page).getByTestId("condition-add").click();
  await choose(page, type, dependency);
  await form(page).getByTestId("condition-form-save").click();
}

test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 900_000 });

test("every condition offered can be added, changed, undone and removed", async ({ page }) => {
  const file = await open(page, MODEL);
  await select(page, "B");
  await section(page).getByTestId("condition-add").click();
  const offered = await form(page).getByTestId("condition-type").locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(offered.length).toBeGreaterThan(35);
  await form(page).getByRole("button", { name: "Cancel" }).click();

  const only = process.env.PNV_CONDITIONS?.split(",");
  for (const type of offered.filter((t) => !only || only.includes(t))) {
    await test.step(type, async () => {
      await add(page, type);
      // What can never be met is asked about first; this is about writing it.
      if (type === "Never") await question(page).getByTestId("schedule-question-go").click();
      await onDisk(file).toMatch(new RegExp(`add_condition\\(B, pnl\\.${type}\\(`));
      const several = ["All", "Any"].includes(type);
      await expect(section(page).getByTestId("node-condition")).toContainText(several ? /of these (are|is) true/ : `pnl.${type}(`);
      const added = readFileSync(file, "utf8");

      const number = section(page).getByTestId("schedule-number").first();
      if (await number.count()) {
        await number.fill("7");
        await number.press("Enter");
        await onDisk(file).toMatch(/\b7\b/);
        await expect(section(page).getByTestId("node-condition")).toContainText(/pnl\..*\b7\b/);
        await undo(page);
        await expect(number).not.toHaveValue("7");
      }
      await section(page).getByTestId("condition-remove").first().click();
      // A list of two leaves the other, and then nothing.
      if (several) {
        await expect(section(page).getByTestId("condition-remove")).toHaveCount(1);
        await section(page).getByTestId("condition-remove").click();
      }
      await expectGone(file);
      expect(added).not.toBe(MODEL);
      await expect(section(page).getByTestId("node-condition-default")).toBeVisible();
    });
  }
});
