/**
 * Nothing out of sync, part 3 (#724, the marimo standard).
 *
 * 1. One place showing everything out of date: the status bar lists every
 *    view out of date, hidden ones too, each a link that opens it; the tabs
 *    carry a dot; Bring up to date redoes them in order and clears it.
 * 2. Lazy or automatic: with Settings ▸ General ▸ Running models set to
 *    Re-run automatically, a quick run is redone by itself, a slow one stays
 *    marked, and Learn never is.
 * 3. The audit: each newer feature on the one check, with a test per edge
 *    (docs/design/dependencies.md): trained weights, trial sets, the
 *    Inspector's rename and Size, adding and removing a node, Versions'
 *    Restore (and Recent runs after it), and a Run after a Learn in the same
 *    worker.
 *
 * `PNV_724_SHOTS=<dir>` also saves screenshots for review.
 */
import { mutatingTest as test, expect, closePalette, saveModel } from "./test-base";
import type { Page } from "@playwright/test";
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fileURLToPath } from "url";
import { fixturePath } from "./fixtures";

const SHOTS = process.env.PNV_724_SHOTS;
test.use({ viewport: { width: 1600, height: 1000 } });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(150); // a tooltip or the summary settles
  await page.screenshot({ path: path.join(SHOTS, name) });
}

function scratch(source: string, name: string): string {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), "oos724-"));
  const file = path.join(dir, name);
  writeFileSync(file, source);
  return file;
}

async function openCatalog(page: Page, title: string) {
  await page.goto("/");
  await closePalette(page);
  await page.getByTestId("open-menu").click();
  await page.getByTestId("file-menu-open").click(); // the catalogs are in File ▸ Open (#712)
  await page.getByRole("button", { name: title, exact: true }).click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("status-bar")).toHaveCount(0, { timeout: 60_000 });
}

async function openPath(page: Page, file: string, { goto = true } = {}) {
  if (goto) await page.goto("/");
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(file);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 3000 }).catch(() => {});
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("status-bar")).toHaveCount(0, { timeout: 60_000 });
}

const runPanel = (page: Page) => page.getByTestId("run-panel");

async function run(page: Page) {
  await page.getByTestId("tab-run").click();
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/model/run") && r.request().method() === "POST" && r.ok(), { timeout: 90_000 }),
    runPanel(page).getByRole("button", { name: /Run Model/ }).click(),
  ]);
  await expect(runPanel(page).getByTestId("run-results-body")).toBeVisible({ timeout: 30_000 });
}

async function learn(page: Page) {
  await page.getByTestId("tab-learn").click();
  const start = page.getByRole("button", { name: /Start Learning/i });
  await expect(start).toBeEnabled({ timeout: 10_000 });
  await start.click();
  await expect(page.getByText(/Training complete/i)).toBeVisible({ timeout: 120_000 });
}

/** The run's results are out of date (with the reason first named), or current. */
async function expectRun(page: Page, stale: boolean, because?: string) {
  await expect(runPanel(page).getByTestId("run-results-body")).toHaveAttribute("data-stale", stale ? "true" : "false", { timeout: 15_000 });
  if (stale && because) {
    await expect(runPanel(page).getByTestId("stale-results-warning")).toHaveAttribute("data-because", new RegExp(`^${because}`));
  }
}

/** Replace the whole code with `text`, as typing would. */
async function setCode(page: Page, text: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

const source = (page: Page) => page.evaluate(() => (window as any).__pnvUndoTest.source() as string);

async function undo(page: Page) {
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
}

const summary = (page: Page) => page.getByTestId("out-of-date-summary");
const link = (page: Page, id: string) => page.getByTestId(`out-of-date-link-${id}`);

test.describe("Everything out of date, in one place (#724)", { tag: "@ci" }, () => {
  test("the status bar lists every view out of date, hidden ones too; links open them; Bring up to date clears it", async ({ page }) => {
    test.setTimeout(420_000);
    await openCatalog(page, "Autodiff Feedforward");
    await expect(summary(page)).toHaveCount(0);

    // A run, a show_graph picture and a training, all current.
    await run(page);
    await page.getByTestId("tab-show_graph").click();
    await expect(page.getByTestId("show-graph-viewport")).toBeVisible({ timeout: 90_000 });
    await learn(page);

    // The Learn changed the weights the run used: the run is out of date,
    // though its tab isn't showing.
    await expect(summary(page)).toHaveAttribute("data-count", "1");
    await expect(link(page, "run")).toHaveAttribute("data-hidden", "true");
    await expect(page.getByTestId("tab-run-out-of-date")).toBeVisible();
    await expect(page.getByTestId("tab-run-state-out-of-date")).toBeVisible();
    await expect(page.getByTestId("tab-learn-out-of-date")).toHaveCount(0);

    // An edit, with the Inspector showing: all three, every one hidden.
    await page.getByTestId("tab-inspector").click();
    await setCode(page, `${await source(page)}\n# an edit\n`);
    await expect(summary(page)).toHaveAttribute("data-count", "3", { timeout: 15_000 });
    await expect(page.getByTestId("out-of-date-names")).toHaveText(
      "Run results (hidden) · Learn (hidden) · show_graph (hidden)",
    );
    for (const id of ["run", "learn", "showgraph"]) await expect(link(page, id)).toHaveAttribute("data-hidden", "true");
    for (const tab of ["run", "run-state", "learn", "show_graph"]) {
      await expect(page.getByTestId(`tab-${tab}-out-of-date`)).toBeVisible();
    }
    await expect(page.getByTestId("tab-inspector-out-of-date")).toHaveCount(0);
    // Said politely to screen readers.
    await expect(page.getByTestId("out-of-date-announce")).toHaveText("3 out of date");
    await shot(page, "01-summary-with-hidden-views.png");
    if (SHOTS) {
      await page.locator('[data-pnv-where="Bottom tabs"]').screenshot({ path: path.join(SHOTS, "02-tab-badges.png") });
    }

    // Folded away, a view is still listed, hidden; its link unfolds the panel.
    await page.getByTestId("bottom-panel-collapse").click();
    await expect(page.getByTestId("panel-learn")).toBeHidden();
    await link(page, "learn").click();
    await expect(page.getByTestId("panel-learn")).toBeVisible();
    await expect(page.getByTestId("learn-out-of-date")).toBeInViewport();
    await expect(link(page, "learn")).toHaveAttribute("data-hidden", "false");
    await link(page, "run").click();
    await expect(page.getByTestId("panel-run")).toBeVisible();
    await expect(link(page, "run")).toHaveAttribute("data-hidden", "false");

    // The count opens the list, with each reason; Escape closes it.
    await page.getByTestId("out-of-date-count").click();
    const popover = page.getByTestId("out-of-date-popover");
    await expect(popover).toBeVisible();
    await expect(popover.getByTestId("dialog-close")).toBeInViewport();
    // Drawn over the panes below, not under them.
    const header = (await popover.getByTestId("dialog-header").boundingBox())!;
    const onTop = await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="out-of-date-popover"]'),
      [header.x + header.width / 2, header.y + header.height / 2],
    );
    expect(onTop).toBe(true);
    await expect(popover.getByTestId("out-of-date-row-learn")).toContainText("the model changed");
    await expect(popover.getByTestId("out-of-date-row-showgraph")).toContainText("hidden");
    await shot(page, "03-summary-list.png");
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);

    // Bring up to date: Learn, then Run (so it uses the new weights), then
    // show_graph, without opening its tab.
    await shot(page, "04-bring-up-to-date-before.png");
    const order: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "POST") return;
      const u = r.url();
      if (u.endsWith("/api/jobs")) order.push("learn"); // a training is a job
      else if (u.endsWith("/api/model/run")) order.push("run");
      else if (u.endsWith("/api/model/show-graph")) order.push("showgraph");
    });
    await page.getByTestId("out-of-date-bring").click();
    // Asked first when it will take long.
    const confirm = page.getByTestId("out-of-date-confirm-go");
    if (await confirm.isVisible({ timeout: 1000 }).catch(() => false)) await confirm.click();
    await expect(summary(page)).toHaveCount(0, { timeout: 300_000 });
    expect(order.filter((o, i) => order.indexOf(o) === i)).toEqual(["learn", "run", "showgraph"]);
    for (const tab of ["run", "run-state", "learn", "show_graph"]) {
      await expect(page.getByTestId(`tab-${tab}-out-of-date`)).toHaveCount(0);
    }
    await expectRun(page, false);
    await expect(page.getByTestId("out-of-date-announce")).toHaveText("Everything is up to date");
    await shot(page, "05-bring-up-to-date-after.png");
    await page.getByTestId("tab-show_graph").click();
    await expect(page.getByTestId("show-graph-viewport")).toHaveAttribute("data-stale", "false");
  });

  test("at 760 px the summary fits the bar's one line, and nothing moves when it comes or goes", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 760, height: 800 });
    await openPath(page, scratch(readFileSync(fixturePath("two_mech_projection"), "utf8"), "two_mech_projection.py"));
    await run(page);
    const bar = page.locator(".diagnostics-collapsed-bar");
    const before = (await bar.boundingBox())!;
    const graphBefore = (await page.locator(".react-flow").boundingBox())!;
    await runPanel(page).getByRole("button", { name: "+ Add trial" }).click();
    await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    const after = (await bar.boundingBox())!;
    expect(after.height).toBe(before.height);
    expect((await page.locator(".react-flow").boundingBox())!.y).toBe(graphBefore.y);
    // Every control of it in view, and each target 24 px tall.
    for (const id of ["out-of-date-count", "out-of-date-bring"]) {
      const control = page.getByTestId(id);
      await expect(control).toBeInViewport();
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(24);
    }
    await expect(page.getByTestId("sync-indicator")).toBeInViewport();
    await shot(page, "06-summary-at-760.png");
  });
});

test.describe("Performance (#724)", { tag: "@ci" }, () => {
  test("typing in the editor doesn't change the summary per keystroke", async ({ page }) => {
    test.setTimeout(180_000);
    await openPath(page, scratch(readFileSync(fixturePath("two_mech_projection"), "utf8"), "two_mech_projection.py"));
    await run(page);
    await page.locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+End");
    const changes = () => page.evaluate(() => (window as any).__pnvOutOfDateTest.changes() as number);
    const before = await changes();
    const typed = "\n# sixty characters typed one at a time, as a person would type";
    await page.keyboard.type(typed, { delay: 25 });
    await expect(summary(page)).toBeVisible({ timeout: 15_000 });
    const during = (await changes()) - before;
    // The run's answer changes once edits pause (and the bar learns of it);
    // nothing per key. A handful at most, against ${typed.length} keys.
    expect(during).toBeLessThanOrEqual(4);
    console.log(`[#724 perf] ${typed.length} keys typed, summary store changed ${during} times`);
  });
});

test.describe("Lazy or automatic (#724)", { tag: "@ci" }, () => {
  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      try {
        localStorage.removeItem("psyneuview.results.onChange");
        localStorage.removeItem("psyneuview.results.autoLimitSeconds");
      } catch {
        // storage blocked: nothing to put back
      }
    });
  });

  test("automatic mode re-runs a quick model by itself, and leaves a slow one marked", async ({ page }) => {
    test.setTimeout(300_000);
    const quick = scratch(readFileSync(fixturePath("two_mech_projection"), "utf8"), "two_mech_projection.py");
    await openPath(page, quick);

    // The setting: off by default, described, and chosen in Settings.
    await page.getByTestId("settings-button").click();
    await page.getByTestId("settings-section-general").click();
    const mode = page.getByTestId("setting-results-on-change");
    await expect(mode).toHaveValue("mark");
    await expect(page.getByTestId("setting-results-auto-limit")).toHaveCount(0);
    await mode.selectOption("auto");
    const limit = page.getByTestId("setting-results-auto-limit");
    await expect(limit).toHaveValue("2");
    await limit.fill("10");
    await limit.press("Enter");
    await page.getByTestId("settings-group-running-models").scrollIntoViewIfNeeded();
    await shot(page, "07-setting.png");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("settings-panel")).toHaveCount(0);

    // Run once; then a change re-runs it, with no click.
    await run(page);
    await expectRun(page, false);
    const rerun = page.waitForResponse((r) => r.url().endsWith("/api/model/run") && r.request().method() === "POST" && r.ok(), { timeout: 60_000 });
    const field = runPanel(page).locator('[data-testid^="run-trial-input-"]:not([data-testid*="error"]):not([data-testid*="hint"])').first();
    await field.fill("[1, 1, 1]");
    await rerun;
    await expectRun(page, false);
    await expect(summary(page)).toHaveCount(0);
    await shot(page, "08-automatic-rerun-quick-model.png");

    // A slow model (each trial waits 1.5 s): marked out of date, not re-run.
    const slow = scratch(
      [
        "import time",
        "import psyneulink as pnl",
        "",
        "def slow_identity(variable):",
        "    time.sleep(1.5)",
        "    return variable",
        "",
        "slow_a = pnl.ProcessingMechanism(name='slow_a', function=pnl.UserDefinedFunction(custom_function=slow_identity))",
        "slow_comp = pnl.Composition(name='slow_comp', pathways=[[slow_a]])",
        "",
      ].join("\n"),
      "slow_model.py",
    );
    await page.evaluate(() => localStorage.setItem("psyneuview.results.autoLimitSeconds", "2"));
    await openPath(page, slow);
    await run(page);
    const runs: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/model/run")) runs.push(r.url());
    });
    await runPanel(page).getByRole("button", { name: "+ Add trial" }).click();
    await expectRun(page, true, "inputs");
    await expect(summary(page)).toBeVisible();
    await page.waitForTimeout(4000); // longer than the typing pause
    expect(runs).toEqual([]);
    await expectRun(page, true, "inputs");
  });

  test("Learn is never re-run automatically", async ({ page }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => localStorage.setItem("psyneuview.results.onChange", "auto"));
    await openCatalog(page, "Autodiff Feedforward");
    await learn(page);
    const learns: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/jobs")) learns.push(r.url()); // a training is a job
    });
    const epochs = page.getByTestId("learn-epochs");
    await epochs.fill(String(Number(await epochs.inputValue()) + 5));
    await expect(page.getByTestId("learn-out-of-date")).toBeVisible();
    await page.waitForTimeout(4000); // longer than the typing pause
    expect(learns).toEqual([]);
    await expect(page.getByTestId("learn-out-of-date")).toBeVisible();
    await expect(link(page, "learn")).toBeVisible();
  });
});

test.describe("The audit: newer features on the one check (#724)", { tag: "@ci" }, () => {
  test("trained weights (#672): a Learn or a Reset marks a run made with other weights; a Run after a Learn records them (#693)", async ({ page }) => {
    test.setTimeout(360_000);
    await openCatalog(page, "Autodiff Feedforward");
    await run(page);
    await expectRun(page, false);

    // A Learn changes the weights the run used.
    await learn(page);
    await page.getByTestId("tab-run").click();
    await expectRun(page, true, "weights");
    await expect(runPanel(page).getByTestId("stale-results-warning")).toContainText(
      "Out of date: the trained weights changed since this run.",
    );
    // Back to the code's weights, which the run used: current again.
    await page.getByTestId("tab-learn").click();
    await page.getByTestId("learn-weights-reset").click();
    await page.getByTestId("tab-run").click();
    await expectRun(page, false);

    // A Run after a Learn, in the same worker (#693), records what it ran
    // with, weights included: the streaming doesn't bypass the record.
    await learn(page);
    await run(page);
    await expectRun(page, false);
    const ran = await page.evaluate(() => (window as any).__pnvStalenessTest.state().ranFrom);
    for (const key of ["code", "composition", "inputs", "runSettings", "weights"]) expect(ran[key], key).toBeTruthy();
    expect(ran.weights).not.toBe("code");

    // Resetting the weights a run used marks it too.
    await page.getByTestId("tab-learn").click();
    await page.getByTestId("learn-weights-reset").click();
    await page.getByTestId("tab-run").click();
    await expectRun(page, true, "weights");
  });

  test("trial sets (#673): another set marks the run; choosing the one that ran makes it current", async ({ page }) => {
    test.setTimeout(180_000);
    const model = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../models/custom/stroop_with_labels.py");
    const dir = mkdtempSync(path.join(realpathSync(tmpdir()), "oos724-sets-"));
    const file = path.join(dir, "stroop_with_labels.py");
    copyFileSync(model, file);
    await openPath(page, file);
    await run(page);
    const selector = page.getByTestId("run-input-set");
    const declared = await selector.inputValue();
    // The typed trials are the same trials: still current.
    await selector.selectOption("");
    await expectRun(page, false);
    await runPanel(page).getByTestId("run-trial-input-color_input-1").fill("green");
    await expectRun(page, true, "inputs");
    // The set that ran, chosen again: current.
    await selector.selectOption(declared);
    await expectRun(page, false);
  });

  test("Inspector rename and Size (#699): both mark the run out of date and keep its results; Undo makes it current", async ({ page }) => {
    test.setTimeout(240_000);
    await openPath(page, scratch(readFileSync(fixturePath("two_mech_projection"), "utf8"), "two_mech_projection.py"));
    await run(page);
    await page.locator('.react-flow__node[data-id="receiver_mech"]').click();
    await page.getByTestId("tab-inspector").click();
    await page.getByTestId("inspector-name").click();
    const input = page.getByTestId("inspector-name-input");
    await input.fill("response");
    const renamed = page.waitForResponse((r) => r.url().endsWith("/api/model/rename-node") && r.ok(), { timeout: 60_000 });
    await input.press("Enter");
    await renamed;
    await page.getByTestId("tab-run").click();
    await expectRun(page, true, "code");
    // The results stay, dimmed, not cleared.
    await expect(runPanel(page).getByTestId("run-results-body")).toContainText("Per-trial values");
    await undo(page);
    await expectRun(page, false);

    await page.locator('.react-flow__node[data-id="receiver_mech"]').click();
    await page.getByTestId("tab-inspector").click();
    const size = page.getByTestId("inspector-size");
    await size.fill("4");
    const sized = page.waitForResponse((r) => r.url().endsWith("/api/model/structural-change") && r.ok(), { timeout: 60_000 });
    await size.press("Enter");
    await sized;
    await page.getByTestId("tab-run").click();
    await expectRun(page, true, "code");
    await undo(page);
    await expectRun(page, false);
  });

  test("structural edits (#696/#717): adding or removing a node marks the run out of date; Undo makes it current", async ({ page }) => {
    test.setTimeout(240_000);
    await openPath(page, scratch(readFileSync(fixturePath("two_mech_projection"), "utf8"), "two_mech_projection.py"));
    await run(page);

    // Adding: one placed from the Components panel.
    await page.getByPlaceholder("Search components…").fill("TransferMechanism");
    await page.locator('[data-testid="palette-item"][data-type="TransferMechanism"]').first().click();
    const pane = (await page.locator(".react-flow__pane").boundingBox())!;
    const added = page.waitForResponse((r) => r.url().endsWith("/api/model/structural-change") && r.ok(), { timeout: 60_000 });
    await page.mouse.click(pane.x + pane.width * 0.2, pane.y + pane.height * 0.8);
    await added;
    await page.keyboard.press("Escape"); // done placing
    await expectRun(page, true, "code");
    await undo(page);
    await expectRun(page, false);

    // Removing: the receiver, from its menu.
    page.once("dialog", (d) => void d.accept());
    await page.locator('.react-flow__node[data-id="receiver_mech"]').click({ button: "right" });
    await page.getByTestId("node-menu-delete").click();
    await expect(page.locator('.react-flow__node[data-id="receiver_mech"]')).toHaveCount(0, { timeout: 30_000 });
    await expectRun(page, true, "code");
    await undo(page);
    await expect(page.locator('.react-flow__node[data-id="receiver_mech"]')).toBeVisible({ timeout: 30_000 });
    await expectRun(page, false);
  });

  test("Versions (#722/#723): Restore marks the run out of date and Recent runs says so; Undo of the Restore makes both current", async ({ page }) => {
    test.setTimeout(240_000);
    const r = await page.request.post("/api/settings/checkpoints", { data: { enabled: true, asked: true } });
    expect(r.ok()).toBe(true);
    try {
      const base = readFileSync(fixturePath("two_mech_projection"), "utf8");
      const model = scratch(base, "two_mech_projection.py");
      await openPath(page, model);
      // An edit, saved: a version of the code before it is kept.
      await setCode(page, `${base}\n# edited in PsyNeuView\n`);
      await saveModel(page);
      await expect.poll(() => readFileSync(model, "utf8")).toContain("# edited in PsyNeuView");
      await expect
        .poll(async () => ((await (await page.request.get(`/api/checkpoints?file_path=${encodeURIComponent(model)}`)).json()).checkpoints ?? []).length)
        .toBeGreaterThan(0);

      await run(page);
      await expectRun(page, false);
      const record = runPanel(page).getByTestId("run-record-version").first();
      await expect(record).toHaveAttribute("data-version", "matches", { timeout: 10_000 });

      await page.getByTestId("open-menu").click();
      await page.getByTestId("file-menu-versions").click();
      await expect(page.getByTestId("versions-panel")).toBeVisible();
      await page.getByTestId("versions-restore").click();
      await expect(page.getByTestId("versions-panel")).toHaveCount(0);
      await expectRun(page, true, "code");
      await expect(record).toHaveAttribute("data-version", "earlier", { timeout: 10_000 });
      await expect(link(page, "run")).toBeVisible();

      await undo(page);
      await expectRun(page, false);
      await expect(record).toHaveAttribute("data-version", "matches", { timeout: 10_000 });
      await expect(summary(page)).toHaveCount(0);
    } finally {
      await page.request.post("/api/settings/checkpoints", { data: { enabled: false, asked: true, minutes: 5 } });
    }
  });
});
