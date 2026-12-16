/**
 * An edit made on the graph keeps code that isn't saved (#784).
 *
 * The server makes these edits to the file, and what it sends back replaces
 * the text in the editor. Deleting a node, drawing a connection, adding a
 * condition or a node and others didn't put the typed code in the file first,
 * so it was lost from the editor and the file was written without it. Each
 * edit of the model from the graph, its menus, and the Inspector,
 * with code not saved: the edit is made to that code, both are in the
 * editor and the file, and one Undo takes back the edit and leaves the code.
 * Code that can't be built refuses the edit, with nothing written.
 *
 * That no edit can go another way is src/modelEditGuard.test.ts.
 */
import type { Page } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { mutatingTest as test, expect, closePalette, fitGraph, showSchedulingArrows } from "./test-base";
import { openModel, settledBoxes } from "./showGraphViews";

const MODEL = `import psyneulink as pnl

a = pnl.TransferMechanism(name='a')
b = pnl.TransferMechanism(name='b')
c = pnl.TransferMechanism(name='c')
d = pnl.TransferMechanism(name='d')
a_to_b = pnl.MappingProjection(sender=a, receiver=b, name='a_to_b')

comp = pnl.Composition(name='comp')
comp.add_node(a)
comp.add_node(b)
comp.add_node(c)
comp.add_node(d)
comp.add_projection(a_to_b)
comp.scheduler.add_condition(c, pnl.AfterNode(a))
comp.scheduler.add_condition(b, pnl.EveryNCalls(a, 2))
`;
const TYPED = `
# typed, not saved
extra_784 = pnl.TransferMechanism(name='extra_784')
comp.add_node(extra_784)
`;

const canvas = (page: Page) => page.getByTestId("graph-canvas");
const editor = (page: Page) => page.locator(".cm-content");
const unsaved = (page: Page) => page.getByTestId("unsaved-dot");
const inspector = (page: Page) => page.getByTestId("panel-inspector");
const node = (page: Page, id: string) => canvas(page).locator(`.react-flow__node[data-id="${id}"], .react-flow__node[data-id^="${id}-"]`).first();

/** The code in the editor, all of it: CodeMirror draws only the lines in view. */
const code = (page: Page) =>
  editor(page).evaluate((el) => {
    type EditorView = { state: { doc: { toString(): string } } };
    const held = (el as unknown as { cmTile?: { root?: { view: EditorView } } }).cmTile;
    return (held?.root?.view)!.state.doc.toString();
  });

async function typeCode(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

const menuOf = (page: Page, id: string) => node(page, id).click({ button: "right" });
async function select(page: Page, id: string) {
  await node(page, id).click();
  await page.getByTestId("tab-inspector").click();
}
async function dragConnect(page: Page, from: string, to: string) {
  await node(page, from).hover();
  const c = (await node(page, from).getByTestId("node-connector").boundingBox())!;
  const t = (await node(page, to).boundingBox())!;
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 12 });
  await page.mouse.up();
}
async function dragPort(page: Page, from: string, to: string) {
  await page.getByTestId("graph-view-options-button").click();
  const box = page.getByTestId("toolbar-show-ports");
  if (!(await box.isChecked())) await box.click();
  await page.keyboard.press("Escape");
  await settledBoxes(page);
  const dot = async (id: string, kind: string) =>
    (await node(page, id).locator(`.react-flow__handle.${kind}:not([data-handleid="__connect__"]):not([data-handleid="__node__"])`).filter({ visible: true }).first().boundingBox())!;
  const s = await dot(from, "source"), t = await dot(to, "target");
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 12 });
  await page.mouse.up();
}
async function pick(page: Page, type: string) {
  if (await page.getByTestId("palette-strip-expand").isVisible().catch(() => false)) await page.getByTestId("palette-strip-expand").click();
  await page.getByPlaceholder("Search components…").fill(type);
  const row = page.locator(`[data-testid="palette-item"][data-type="${type}"]`).first();
  await expect(row).toBeVisible();
  await settledBoxes(page);
  return row;
}
async function emptySpot(page: Page) {
  const pane = (await canvas(page).locator(".react-flow__pane").boundingBox())!;
  return { x: pane.x + 70, y: pane.y + pane.height - 70 };
}
async function arrowMenu(page: Page, id: string) {
  const hit = (await canvas(page).locator(`.react-flow__edge[data-id*="${id}"] .projection-edge-hit`).first().boundingBox())!;
  await page.mouse.click(hit.x + hit.width / 2, hit.y + hit.height / 2, { button: "right" });
}

interface Edit {
  name: string;
  press: (page: Page) => Promise<unknown>;
  /** What the edit leaves in the code; a RegExp in `not` is gone from it. */
  has?: RegExp;
  not?: RegExp;
}

const EDITS: Edit[] = [
  { name: "delete a node with the key", not: /^d = /m, press: async (p) => { await node(p, "d").click(); await p.keyboard.press("Backspace"); } },
  { name: "delete a node from its menu", not: /^d = /m, press: async (p) => { await menuOf(p, "d"); await p.getByTestId("node-menu-delete").click(); } },
  { name: "delete several nodes", not: /^[cd] = /m, press: async (p) => { await node(p, "c").click(); await node(p, "d").click({ modifiers: ["Shift"] }); await p.keyboard.press("Backspace"); } },
  { name: "drag a connection to a node", has: /sender=c\.output_ports\[[^]*receiver=d/, press: (p) => dragConnect(p, "c", "d") },
  { name: "drag a connection to a node that isn't saved", has: /sender=c\.output_ports\[[^]*receiver=extra_784/, press: (p) => dragConnect(p, "c", "extra_784") },
  { name: "drag a connection between ports", has: /c_to_d = /, press: (p) => dragPort(p, "c", "d") },
  { name: "a projection from the Components panel", has: /sender=c[^]*receiver=d/, press: async (p) => { await (await pick(p, "MappingProjection")).click(); await node(p, "c").click(); await node(p, "d").click(); } },
  { name: "Runs when… finishes", has: /add_condition\(d, pnl\.WhenFinished\(a\)\)/, press: async (p) => { await menuOf(p, "d"); await p.getByText("Runs when… finishes").click(); await node(p, "a").click(); } },
  { name: "add a node with a click", has: /^New_ProcessingMechanism_1 = /m, press: async (p) => { await (await pick(p, "ProcessingMechanism")).click(); const at = await emptySpot(p); await p.mouse.click(at.x, at.y); await p.keyboard.press("Escape"); } },
  { name: "add a node by dragging it in", has: /^New_ProcessingMechanism_1 = /m, press: async (p) => { const row = await pick(p, "ProcessingMechanism"); await row.dragTo(canvas(p).locator(".react-flow__pane"), { targetPosition: { x: 70, y: 300 } }); } },
  { name: "add a composition", has: /^New_Composition_1 = /m, press: async (p) => { await (await pick(p, "Composition")).click(); const at = await emptySpot(p); await p.mouse.click(at.x, at.y); await p.keyboard.press("Escape"); } },
  { name: "put a function on a mechanism", has: /^d = .*pnl\.Logistic/m, press: async (p) => { await (await pick(p, "Logistic")).click(); await node(p, "d").click(); await p.keyboard.press("Escape"); } },
  { name: "rename a node", has: /name='delta'/, press: async (p) => { await menuOf(p, "d"); await p.getByTestId("node-context-menu").getByText("Rename").click(); await p.getByTestId("node-context-menu").locator("input").fill("delta"); await p.keyboard.press("Enter"); } },
  { name: "rename a projection", has: /name='sensory_path'/, press: async (p) => { await arrowMenu(p, "a_to_b"); await p.getByTestId("edge-menu-rename").click(); await p.getByTestId("edge-menu-rename-input").fill("sensory_path"); await p.keyboard.press("Enter"); } },
  { name: "delete a projection", not: /^a_to_b = /m, press: async (p) => { await arrowMenu(p, "a_to_b"); await p.getByTestId("edge-menu-delete").click(); } },
  { name: "remove a scheduling arrow's condition", not: /AfterNode\(a\)/, press: async (p) => { await p.getByTestId("gsc-edge-badge").first().click({ button: "right" }); await p.getByTestId("edge-menu-remove-condition").click(); } },
  { name: "remove a condition from the node's menu", not: /EveryNCalls/, press: async (p) => { await menuOf(p, "b"); await p.getByTestId("node-menu-remove-condition").click(); await p.getByTestId("node-menu-remove-condition-0").click(); } },
  { name: "add a port", has: /copy/, press: async (p) => { await menuOf(p, "d"); await p.getByTestId("node-menu-add-port").click(); await p.getByTestId("node-menu-add-port-output").click(); await p.getByTestId("add-port-name").fill("copy"); await p.getByTestId("add-port-confirm").click(); } },
  { name: "add a controller", has: /comp\.add_controller/, press: async (p) => {
    const pane = (await canvas(p).locator(".react-flow__pane").boundingBox())!;
    await p.mouse.click(pane.x + pane.width / 2, pane.y + 60, { button: "right" });
    await p.getByTestId("canvas-menu-controller").click();
    const dialog = p.getByTestId("controller-dialog");
    await dialog.getByTestId("controller-add-monitor").click(); await dialog.getByTestId("controller-monitor-node-0").selectOption("b");
    await dialog.getByTestId("controller-add-signal").click(); await dialog.getByTestId("controller-signal-node-0").selectOption("a");
    await dialog.getByTestId("controller-signal-param-0").selectOption("slope"); await dialog.getByTestId("controller-signal-values-0").fill("1, 2");
    await dialog.getByTestId("controller-save").click(); } },
  { name: "add learning to a pathway", has: /add_backpropagation_learning_pathway/, press: async (p) => { await node(p, "a").click(); await node(p, "b").click({ modifiers: ["Shift"] }); await node(p, "b").click({ button: "right" }); await p.getByTestId("node-menu-add-learning").click(); await p.getByTestId("add-learning-confirm").click(); } },
  { name: "Inspector: size", has: /^d = .*input_shapes=\[?3/m, press: async (p) => { await select(p, "d"); await p.getByTestId("inspector-size").fill("3"); await p.keyboard.press("Enter"); } },
  { name: "Inspector: a parameter", has: /slope=2\.5/, press: async (p) => { await select(p, "d"); await inspector(p).getByTestId("param-slope").fill("2.5"); await p.keyboard.press("Enter"); } },
  { name: "Inspector: remove a condition", not: /EveryNCalls/, press: async (p) => { await select(p, "b"); await inspector(p).getByTestId("condition-remove").click(); } },
  { name: "Inspector: add a condition", has: /add_condition\(d, pnl\.AfterNCalls/, press: async (p) => { await select(p, "d"); await inspector(p).getByTestId("condition-add").click(); await inspector(p).getByTestId("condition-type").selectOption("AfterNCalls"); await inspector(p).getByTestId("condition-form-save").click(); } },
  { name: "Inspector: add an ordering condition", has: /add_condition\(d, pnl\.(Before|After|With|Add|Remove)/, press: async (p) => { await select(p, "d"); await inspector(p).getByTestId("ordering-add").click(); await inspector(p).getByTestId("condition-form-save").click(); } },
  { name: "Inspector: remove an ordering condition", not: /AfterNode\(a\)/, press: async (p) => { await p.getByTestId("gsc-edge-badge").first().click(); await p.getByTestId("tab-inspector").click(); await inspector(p).getByTestId("ordering-remove").click(); } },
  { name: "Inspector: the scheduling mode", has: /EXACT_TIME/, press: async (p) => { await p.locator(".react-flow__pane").click({ position: { x: 300, y: 60 } }); await p.getByTestId("schedule-mode").selectOption("EXACT_TIME"); } },
  { name: "Inspector: when a trial ends", has: /termination/, press: async (p) => { await p.locator(".react-flow__pane").click({ position: { x: 300, y: 60 } }); await p.getByTestId("schedule-stop-trial").getByTestId("schedule-stop-change").click(); await p.getByTestId("condition-form-save").click(); } },
];

async function openAndType(page: Page) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "edits784-")), "edits.py");
  writeFileSync(file, MODEL);
  await showSchedulingArrows(page);
  page.on("dialog", (d) => void d.accept());
  await page.goto("/");
  await openModel(page, file);
  await closePalette(page);
  const typed = MODEL + TYPED;
  await typeCode(page, typed);
  await expect(node(page, "extra_784")).toBeVisible({ timeout: 60_000 });
  await fitGraph(page);
  await settledBoxes(page);
  return { file, typed };
}

test.use({ viewport: { width: 1600, height: 1000 } });

/** One Undo. A re-fit of the canvas is a step of the view's, and goes first (#533). */
async function undoOnce(page: Page) {
  const undo = page.getByTestId("undo-button");
  if (/re-fit/.test((await undo.getAttribute("data-tip")) ?? "")) await undo.click();
  await undo.click();
}

/** Make each edit with the typed code not saved, look at what it left, and undo it. */
async function eachKeeps(page: Page, edits: Edit[]) {
  const { file, typed } = await openAndType(page);
  for (const e of edits) {
    await test.step(e.name, async () => {
      // A component picked before stays picked up until Esc.
      await page.keyboard.press("Escape");
      await closePalette(page);
      await fitGraph(page);
      await settledBoxes(page);
      await expect(unsaved(page), `${e.name}: not saved before it`).toBeVisible();
      await e.press(page);
      if (e.has) await expect.poll(() => code(page), { message: `${e.name}: the edit`, timeout: 30_000 }).toMatch(e.has);
      if (e.not) await expect.poll(() => code(page), { message: `${e.name}: the edit`, timeout: 30_000 }).not.toMatch(e.not);
      await expect(unsaved(page), `${e.name}: saved, as an Inspector edit is`).toHaveCount(0);
      const now = await code(page);
      expect(now, `${e.name}: the typed code`).toContain("# typed, not saved\nextra_784 = ");
      expect(readFileSync(file, "utf8"), `${e.name}: the file`).toBe(now);
      await settledBoxes(page);
      await undoOnce(page);
      await expect.poll(() => code(page), { message: `${e.name}: one Undo` }).toBe(typed);
      await expect(unsaved(page), `${e.name}: the mark after Undo`).toBeVisible();
      await expect(node(page, "d")).toBeVisible();
      await expect(node(page, "extra_784")).toBeVisible();
      await settledBoxes(page);
    });
  }
}

const named = (...names: RegExp[]) => EDITS.filter((e) => names.some((n) => n.test(e.name)));
const GROUPS: [string, Edit[]][] = [
  ["deleting, connecting and scheduling", named(/^(delete|drag|a projection|Runs when)/)],
  ["adding, renaming, ports, a controller and learning", named(/^(add|put|rename|remove)/)],
  ["the Inspector", named(/^Inspector/)],
];

test.describe("an edit made on the graph keeps code that isn't saved (#784)", () => {
  test.describe.configure({ timeout: 300_000 });

  test("every edit is in a group", () => {
    expect(GROUPS.flatMap(([, g]) => g).length).toBe(EDITS.length);
  });

  for (const [name, edits] of GROUPS) {
    test(`${name} @ci`, async ({ page }) => eachKeeps(page, edits));
  }

  test("code that can't be built refuses the edit: nothing is written, and the code stays @ci", async ({ page }) => {
    const { file, typed } = await openAndType(page);
    const broken = `${typed}\nthis is not python\n`;
    await typeCode(page, broken);
    await expect(page.getByText("Showing the last version that built.")).toBeVisible({ timeout: 60_000 });
    const nodes = await canvas(page).locator(".react-flow__node").count();
    for (const e of named(/^delete a node with the key$/, /^drag a connection to a node$/, /^rename a node$/, /^add a node with a click$/, /^Inspector: remove an execution/)) {
      await test.step(e.name, async () => {
        await closePalette(page);
        await fitGraph(page);
        await e.press(page);
        const why = page.getByText(/isn't saved and can't be built as it stands: .*Fix it, then try again\./);
        await expect(why.first(), e.name).toBeVisible();
        expect(await code(page), e.name).toBe(broken);
        expect(readFileSync(file, "utf8"), e.name).toBe(MODEL);
        await expect(unsaved(page)).toBeVisible();
        await expect(canvas(page).locator(".react-flow__node"), `${e.name}: the graph is as it was`).toHaveCount(nodes);
        await page.keyboard.press("Escape");
        // Its notice is closed before the next edit is tried.
        await page.getByTestId("notification").filter({ hasText: "can't be built" }).getByRole("button").last().click();
        await expect(why).toHaveCount(0);
      });
    }
  });

  // Undo pressed after the file is written and before the reply is loaded, as
  // a slow machine allows. Undo took back the typed code, and the reply then
  // put the edit on top. The reply is held, so this doesn't depend on speed.
  test("Undo pressed while an edit is being made takes back the edit, not the typed code @ci", async ({ page }) => {
    const { file, typed } = await openAndType(page);
    for (const e of named(/^delete a node with the key$/, /^drag a connection to a node$/, /^add a node with a click$/, /^Inspector: remove an execution/, /^Inspector: remove a graph/)) {
      await test.step(e.name, async () => {
        await page.keyboard.press("Escape");
        await closePalette(page);
        await fitGraph(page);
        await settledBoxes(page);
        // Typed just before, so it isn't a step in History yet.
        const just = `${typed}# just before: ${e.name}\n`;
        await typeCode(page, just);
        let release = () => {};
        const held = new Promise<void>((r) => (release = r));
        const route = /\/api\/model\/structural-change$/;
        await page.route(route, async (r) => {
          const answer = await r.fetch();
          await held;
          await r.fulfill({ response: answer });
        });
        await e.press(page);
        const onDisk = expect.poll(() => readFileSync(file, "utf8"), { message: `${e.name}: written`, timeout: 30_000 });
        if (e.has) await onDisk.toMatch(e.has);
        if (e.not) await onDisk.not.toMatch(e.not);
        expect(readFileSync(file, "utf8")).toContain(`# just before: ${e.name}`);
        await page.getByTestId("undo-button").click();
        // Long enough for an Undo that doesn't wait to have changed the code.
        await page.waitForTimeout(500);
        expect(await code(page), `${e.name}: Undo waits`).toBe(just);
        const loaded = page.waitForResponse((r) => route.test(r.url()));
        const undone = page.waitForResponse((r) => r.url().endsWith("/api/model/preview"));
        release();
        await loaded;
        await undone;
        await settledBoxes(page);
        expect(await code(page), `${e.name}: only the edit is taken back`).toBe(just);
        await expect(node(page, "d")).toBeVisible();
        await expect(unsaved(page)).toBeVisible();
        await page.unroute(route);
      });
    }
  });

  test("code typed just before an edit, and while it is being made, stays @ci", async ({ page }) => {
    const { file, typed } = await openAndType(page);
    // Before the live preview has built it, so it isn't a step in History yet.
    const just = `${typed}# typed just before\n`;
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route("**/api/model/structural-change", async (route) => {
      const answer = await route.fetch();
      await held;
      await route.fulfill({ response: answer });
    });
    const sent = page.waitForRequest((r) => r.url().endsWith("/structural-change"));
    await typeCode(page, just);
    await EDITS[0].press(page);
    await sent;
    const meanwhile = "# typed meanwhile\n";
    await typeCode(page, meanwhile + just);
    release();
    await expect.poll(() => code(page)).not.toMatch(/^d = /m);
    const now = await code(page);
    expect(now).toContain("# typed just before");
    expect(now.startsWith(meanwhile)).toBe(true);
    // What was typed meanwhile isn't saved; the edit, and what came before it, are.
    await expect(unsaved(page)).toBeVisible();
    expect(readFileSync(file, "utf8")).toBe(now.slice(meanwhile.length));
    // Undo goes back through them in order: what was typed meanwhile, then the edit.
    await settledBoxes(page);
    await undoOnce(page);
    await expect.poll(() => code(page)).toBe(now.slice(meanwhile.length));
    await undoOnce(page);
    await expect.poll(() => code(page)).toBe(just);
  });
});
