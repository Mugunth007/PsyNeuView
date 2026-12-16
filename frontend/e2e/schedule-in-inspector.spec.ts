/**
 * The model's schedule in the Inspector (#770): every condition PsyNeuLink
 * offers can be added, changed, removed and undone, and is there when the
 * model is opened again; several on one node; conflicts; what can't be changed
 * says so; all of it from the keyboard. That the sentences and the run order
 * are PsyNeuLink's own is test_condition_catalog.py's.
 */
import type { Page } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect, closePalette, clickCanvasNode, canvasNode } from "./test-base";
import { openModel } from "./showGraphViews";

const MODEL = `import psyneulink as pnl

A = pnl.TransferMechanism(name='A')
B = pnl.TransferMechanism(name='B')
C = pnl.TransferMechanism(name='C')
comp = pnl.Composition(name='comp', pathways=[[A, B]])
comp.add_node(C)
`;
const NESTED = `import psyneulink as pnl

cue = pnl.TransferMechanism(name='CUE')
settle = pnl.TransferMechanism(name='SETTLE')
attend = pnl.TransferMechanism(name='ATTEND')
attention = pnl.Composition(name='Attention', pathways=[[settle, attend]])
response = pnl.TransferMechanism(name='RESPONSE')
task = pnl.Composition(name='Task', pathways=[[cue, attention, response]])
attention.scheduler.add_condition(attend, pnl.EveryNCalls(settle, 3))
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
test.describe.configure({ timeout: 300_000 });

test("a condition is there when the model is opened again @ci", async ({ page }) => {
  const file = await open(page, MODEL);
  await select(page, "B");
  await add(page, "EveryNCalls", "A");
  await onDisk(file).toContain("comp.scheduler.add_condition(B, pnl.EveryNCalls(A, ");
  await page.reload();
  await openModel(page, file);
  await page.getByTestId("tab-inspector").click();
  await expect(inspector(page).getByTestId("schedule-condition")).toContainText("B runs each time A has run");
  // Its name selects it, and the way back is the whole schedule.
  await inspector(page).getByTestId("schedule-condition").getByRole("button", { name: "B", exact: true }).click();
  await expect(section(page).getByTestId("node-schedule-place")).toHaveText("Step 2 of 2, after A");
  await expect(section(page).getByTestId("node-schedule-waiting")).toHaveText("Nothing.");
  await section(page).getByTestId("schedule-whole").click();
  await expect(inspector(page).getByTestId("schedule-overview")).toBeVisible();
});

test("several conditions are one list: both, either or replace, and a Remove each @ci", async ({ page }) => {
  const file = await open(page, MODEL + "comp.scheduler.add_condition(B, pnl.AfterNCalls(A, 2))\n");
  await select(page, "B");
  await add(page, "AtPass");
  await expect(question(page)).toContainText("B already has a condition");
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  expect(readFileSync(file, "utf8"), "cancelled: nothing written").toContain("(B, pnl.AfterNCalls(A, 2))");

  // Both, the choice offered first.
  await form(page).getByTestId("condition-form-save").click();
  await question(page).getByTestId("schedule-question-go").click();
  await onDisk(file).toContain("(B, pnl.All(pnl.AfterNCalls(A, 2), pnl.AtPass(0)))");
  await expect(section(page).getByTestId("node-condition-line")).toHaveCount(2);

  // A third joins the list, not a list inside it.
  await add(page, "JustRan", "A");
  await question(page).getByTestId("schedule-question-go").click();
  await onDisk(file).toContain("(B, pnl.All(pnl.AfterNCalls(A, 2), pnl.AtPass(0), pnl.JustRan(A)))");

  await expect(section(page).getByTestId("node-condition-line")).toHaveCount(3);
  await section(page).getByTestId("condition-how").selectOption("Any");
  await onDisk(file).toContain("(B, pnl.Any(pnl.AfterNCalls(A, 2), pnl.AtPass(0), pnl.JustRan(A)))");
  await expect(section(page).getByTestId("condition-how")).toHaveValue("Any");

  // The graph's menu says each in words.
  await canvasNode(page, "B").first().click({ button: "right" });
  await page.getByTestId("node-menu-remove-condition").click();
  await expect(page.getByTestId("node-menu-remove-condition-0")).toHaveText("Runs after A has run 2 times");
  await page.getByTestId("node-menu-remove-condition-1").click();
  await onDisk(file).toContain("(B, pnl.Any(pnl.AfterNCalls(A, 2), pnl.JustRan(A)))");
  await expect(section(page).getByTestId("node-condition-line")).toHaveCount(2);
  await select(page, "B");
  await section(page).getByTestId("condition-remove").first().click();
  await onDisk(file).toContain("(B, pnl.JustRan(A))");

  await undo(page);
  await expect(section(page).getByTestId("node-condition-line")).toHaveCount(2);
});

test("a condition that can never be met asks first @ci", async ({ page }) => {
  const file = await open(page, MODEL + "comp.scheduler.add_condition(B, pnl.AtPass(1))\n");
  await select(page, "B");
  await add(page, "AtPass");
  const warning = question(page).getByTestId("schedule-question-warning");
  await expect(warning).toHaveText("B could never run, and the model might not stop.");
  await question(page).getByTestId("schedule-choice-Any").check();
  await expect(warning).toHaveCount(0);
  await question(page).getByTestId("schedule-choice-All").check();
  await expect(question(page).getByTestId("schedule-question-go")).toHaveText("Add anyway");
  await question(page).getByTestId("schedule-question-go").click();
  await onDisk(file).toContain("pnl.All(pnl.AtPass(1), pnl.AtPass(0))");
  await expect(section(page).getByTestId("condition-never")).toHaveText("B could never run, and the model might not stop.");
});

test("orders that contradict ask which to keep; one against an arrow says so @ci", async ({ page }) => {
  const file = await open(page, MODEL + "comp.scheduler.add_condition(C, pnl.BeforeNode(A))\n");
  await select(page, "C");
  const order = async (type: string, node: string) => {
    await section(page).getByTestId("ordering-add").click();
    await choose(page, type);
    await form(page).getByTestId("condition-nodes").getByLabel(node, { exact: true }).check();
    for (const other of ["A", "B", "C"].filter((n) => n !== node)) {
      const box = form(page).getByTestId("condition-nodes").getByLabel(other, { exact: true });
      if (await box.count()) await box.uncheck();
    }
  };
  await order("AfterNodes", "A");
  await form(page).getByTestId("condition-form-save").click();
  await expect(question(page)).toContainText("These orders contradict each other");
  await question(page).getByTestId("schedule-choice-new").check();
  await question(page).getByTestId("schedule-question-go").click();
  await onDisk(file).toContain("(C, pnl.AfterNode(A))");
  expect(readFileSync(file, "utf8")).not.toContain("BeforeNode");
  await undo(page);
  await expect(section(page).getByTestId("node-ordering")).toContainText("before A");

  await select(page, "A");
  await order("AfterNodes", "B");
  await expect(form(page).getByTestId("condition-form-against")).toContainText("A feeds B");
  await form(page).getByTestId("condition-form-save").click();
  await expect(section(page).getByTestId("ordering-against-arrow")).toContainText("This order comes first");
});

test("a nested composition has its own schedule @ci", async ({ page }) => {
  const file = await open(page, NESTED);
  await select(page, "SETTLE");
  await expect(section(page).getByTestId("node-schedule-waiting")).toContainText("ATTEND runs each time SETTLE has run 3 more times");
  await add(page, "AtPass");
  await onDisk(file).toContain("attention.scheduler.add_condition(settle, pnl.AtPass(0))");
  // Model time can't be used in a nested model, so it isn't offered.
  await select(page, "ATTEND");
  await section(page).getByTestId("condition-edit").click();
  await expect(form(page).getByTestId("condition-type").locator('option[value="TimeInterval"]')).toHaveCount(0);
});

test("what the code does its own way is shown, with why it can't be changed here @ci", async ({ page }) => {
  await open(page, MODEL + `
for node in (B, C):
    comp.scheduler.add_condition(node, pnl.AtPass(0))
link = B.path_afferents[0]
comp.scheduler.add_condition(link, pnl.AtPass(2))
`);
  await expect(inspector(page).getByTestId("schedule-ignored")).toContainText("has no effect");
  await select(page, "B");
  await expect(section(page).getByTestId("node-condition")).toContainText("on pass 0 of each trial");
  await expect(section(page).getByTestId("condition-remove")).toHaveCount(0);
  await expect(section(page).getByTestId("condition-add")).toBeDisabled();
  await canvasNode(page, "B").first().click({ button: "right" });
  await expect(page.getByTestId("node-context-menu")).toBeVisible();
  await expect(page.getByTestId("node-menu-remove-condition")).toHaveCount(0);
});

test("the last run's counts are PsyNeuLink's, and say when they are out of date @ci", async ({ page }) => {
  await open(page, MODEL + "comp.scheduler.add_condition(B, pnl.AfterNCalls(A, 3))\n");
  await page.getByTestId("tab-run").click();
  await page.getByRole("button", { name: /Run Model/ }).click();
  await page.getByTestId("tab-inspector").click();
  await select(page, "B");
  const last = section(page).getByTestId("node-schedule-last-run");
  await expect(last).toContainText("Ran 1 time in each of 5 trials. A ran 3 times in each of 5 trials.", { timeout: 60_000 });
  await section(page).getByTestId("schedule-number").fill("5");
  await section(page).getByTestId("schedule-number").press("Enter");
  await expect(last.getByTestId("schedule-out-of-date")).toBeVisible();
});

test("add, change and remove with the keyboard alone @ci", async ({ page }) => {
  const file = await open(page, MODEL);
  await select(page, "B");
  await section(page).getByTestId("condition-add").focus();
  await page.keyboard.press("Enter");
  await expect(form(page).getByTestId("condition-type")).toBeFocused();
  await form(page).getByTestId("condition-type").selectOption("AtPass");
  await page.keyboard.press("Tab");
  await expect(form(page).getByTestId("condition-n")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  await onDisk(file).toContain("(B, pnl.AtPass(4))");
  await section(page).getByTestId("condition-remove").focus();
  await page.keyboard.press("Enter");
  await expectGone(file);
});

test("code not saved is read too, and a change to it keeps it @ci", async ({ page }) => {
  const file = await open(page, MODEL);
  const editor = page.locator(".cm-content");
  const type = async (text: string) => {
    await editor.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  };
  await type(MODEL + "comp.scheduler.add_condition(B, pnl.AfterNCalls(A, 4))\n");
  await expect(inspector(page).getByTestId("schedule-condition")).toContainText("A has run 4 times", { timeout: 30_000 });
  expect(readFileSync(file, "utf8")).toBe(MODEL);
  await select(page, "B");
  await expect(section(page).getByTestId("condition-remove")).toBeEnabled();
  await add(page, "JustRan", "A");
  await question(page).getByTestId("schedule-question-go").click();
  await onDisk(file).toContain("(B, pnl.All(pnl.AfterNCalls(A, 4), pnl.JustRan(A)))");

  // Code that can't be built: the last schedule stays, and nothing is written.
  const good = readFileSync(file, "utf8");
  await type(good + "comp.add_node(\n");
  await expect(page.getByTestId("unsaved-dot")).toBeVisible();
  await select(page, "B");
  await section(page).getByTestId("condition-remove").first().click();
  await expect(page.getByText(/can't be built as it stands/).first()).toBeVisible({ timeout: 30_000 });
  expect(readFileSync(file, "utf8")).toBe(good);
});

test("two changes one after the other: the second never undoes the first unsaid @ci", async ({ page }) => {
  const file = await open(page, MODEL + "comp.scheduler.add_condition(B, pnl.All(pnl.AfterNCalls(A, 2), pnl.JustRan(A)))\n");
  await select(page, "B");
  // The first is on its way when the second, worked out from what is still shown, is asked for.
  await page.route("**/api/model/structural-change", async (route) => {
    const reply = await route.fetch();
    await section(page).getByTestId("condition-how").selectOption("Any").catch(() => {});
    await route.fulfill({ response: reply });
  }, { times: 1 });
  await section(page).getByTestId("schedule-number").first().fill("5");
  await section(page).getByTestId("schedule-number").first().press("Enter");
  await expect(page.getByText(/changed while this was being made/).first()).toBeVisible({ timeout: 30_000 });
  expect(readFileSync(file, "utf8")).toContain("(B, pnl.All(pnl.AfterNCalls(A, 5), pnl.JustRan(A)))");
});

test("a read-only model's schedule is read, and not changed @ci", async ({ page }) => {
  const locked = "# PsyNeuView: protected\n" + MODEL + "comp.scheduler.add_condition(B, pnl.AfterNCalls(A, 4))\n";
  const file = await open(page, locked);
  await select(page, "B");
  await expect(section(page).getByTestId("node-condition")).toContainText("pnl.AfterNCalls(A, 4)");
  await section(page).getByTestId("condition-remove").click();
  await expect(page.getByTestId("notification").or(page.getByRole("alert")).filter({ hasText: /read.only|protected/i }).first()).toBeVisible({ timeout: 30_000 });
  await expect(section(page).getByTestId("node-condition")).toContainText("pnl.AfterNCalls(A, 4)");
  expect(readFileSync(file, "utf8")).toBe(locked);
});
