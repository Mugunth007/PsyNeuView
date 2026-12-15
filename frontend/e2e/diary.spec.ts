/**
 * The diary (#616): Diary mode, for one person.
 *
 * Off until the user starts a session (File ▸ Start diary session…). While
 * it records, a red Recording pill shows in the toolbar, and opening a
 * model, saving it (its code kept as a version), running it (a summary of
 * the results) and errors become entries, with the user's notes. Pause
 * records nothing until Resume; Stop ends the session; Export to Markdown
 * downloads it. Kept in PsyNeuView's own folder (the harness points it at
 * the run's temp folder), never beside the model. Off on the shared hosted
 * PsyNeuView.
 *
 * Screenshots land in `$SHOTS_DIR` when it is set (the review sheet).
 */
import type { Page } from "@playwright/test";
import { readOnlyTest as test, expect } from "./test-base";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { fixturePath } from "./fixtures";

const BASE = readFileSync(fixturePath("two_mech_projection"), "utf8");
const EDITED = `${BASE}\n# a note in the code\n`;
const BROKEN = `${BASE}\nthis is not python (\n`;

function scratchModel() {
  const dir = mkdtempSync(path.join(tmpdir(), "diary616-"));
  const file = path.join(dir, "diary_model.py");
  writeFileSync(file, BASE);
  return file;
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.waitForTimeout(150); // let a tooltip or a fade settle
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

interface Rec {
  type: string;
  kind: string;
  text?: string;
  source?: string;
  checkpoint?: string;
  summary?: { composition?: string; trials?: unknown[] };
}

async function diary(page: Page): Promise<{ active: { id: string; paused: boolean } | null }> {
  return (await page.request.get("/api/diary")).json();
}

async function entries(page: Page, id: string): Promise<Rec[]> {
  const r = await page.request.get(`/api/diary/session?id=${encodeURIComponent(id)}`);
  expect(r.ok()).toBe(true);
  return ((await r.json()).records as Rec[]).filter((x) => x.type === "entry");
}

async function openFromPath(page: Page, model: string) {
  await page.getByTestId("open-menu").click();
  await page.getByTestId("open-menu-open-from-path").click();
  const prompt = page.locator('input[placeholder*="/path/to/model.py"]');
  await prompt.fill(model);
  await prompt.press("Enter");
  await page.getByRole("button", { name: /^Skip$/ }).click({ timeout: 5000 }).catch(() => {});
  await expect(page.locator(".react-flow__node").first()).toBeVisible({ timeout: 60_000 });
}

async function typeIntoEditor(page: Page, text: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

async function saveAndWait(page: Page) {
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/model/save-source"), { timeout: 60_000 }),
    page.keyboard.press("ControlOrMeta+s"),
  ]);
  await expect(page.getByTestId("unsaved-dot")).toHaveCount(0, { timeout: 30_000 });
}

async function runModel(page: Page) {
  const panel = page.getByTestId("run-panel");
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Run", exact: true }).click();
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/model/run") && r.ok(), { timeout: 60_000 }),
    panel.getByRole("button", { name: "Run Model" }).click(),
  ]);
  await expect(panel.getByTestId("run-results-body")).toBeVisible({ timeout: 30_000 });
}

test.describe("the diary (#616)", { tag: "@ci" }, () => {
  test.afterEach(async ({ page }) => {
    // Never leave a session recording for the next spec.
    if ((await diary(page)).active) await page.request.post("/api/diary/stop");
  });

  test("a session records open, save, run, error and notes; Pause records nothing; Stop; Export", async ({ page }) => {
    test.setTimeout(240_000);
    const model = scratchModel();
    const besideBefore = readdirSync(path.dirname(model)).sort();
    await page.goto("/");

    // Off until started: no pill.
    await expect(page.getByTestId("diary-pill")).toHaveCount(0);

    await page.getByTestId("open-menu").click();
    await expect(page.getByTestId("file-menu-diary-start")).toBeVisible();
    await page.getByTestId("file-menu-diary-start").click();
    const dialog = page.getByTestId("start-diary-dialog");
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId("start-diary-consent")).toContainText("never in your project folder");
    await page.getByTestId("start-diary-name").fill("Tuning the two-mechanism model");
    await page.getByTestId("start-diary-theme").fill("projections");
    await shot(page, "01-start-dialog");
    await page.getByTestId("start-diary-start").click();
    await expect(dialog).toHaveCount(0);

    const pill = page.getByTestId("diary-pill");
    await expect(pill).toHaveAttribute("data-state", "recording");
    await expect(page.getByTestId("diary-pill-open")).toContainText("Recording");
    const id = (await diary(page)).active!.id;

    // Open, save, run and an error.
    await openFromPath(page, model);
    await shot(page, "02-recording-pill");
    await typeIntoEditor(page, EDITED);
    await saveAndWait(page);
    await runModel(page);
    await typeIntoEditor(page, BROKEN);
    await saveAndWait(page);
    await expect.poll(async () => (await entries(page, id)).map((e) => e.kind), { timeout: 30_000 }).toEqual(
      expect.arrayContaining(["open", "save", "run", "error"]),
    );
    const recs = await entries(page, id);
    expect(recs[0].kind).toBe("open");
    const save = recs.find((e) => e.kind === "save")!;
    expect(save.checkpoint).toBeTruthy();
    const run = recs.find((e) => e.kind === "run")!;
    expect(run.summary?.trials?.length).toBeGreaterThan(0);

    // A note, from the diary the pill opens.
    await page.getByTestId("diary-pill-open").click();
    const panel = page.getByTestId("diary-panel");
    await expect(panel).toBeVisible();
    await page.getByTestId("diary-note-text").fill("The second mechanism only follows the first: as expected.");
    await page.getByTestId("diary-note-add").click();
    await expect(page.getByTestId("diary-entry").first()).toContainText("as expected");
    const note = (await entries(page, id)).find((e) => e.kind === "note")!;
    expect(note.source).toBe("typed");
    await expect(page.getByTestId("diary-entry").filter({ hasText: "Saved diary_model.py" }).first()).toBeVisible();
    await shot(page, "03-diary-panel");
    await page.getByTestId("diary-panel-close").click();

    // Pause: the pill keeps its width and moves nothing; nothing is recorded.
    const fileX = (await page.getByTestId("open-menu").boundingBox())!.x;
    const before = (await pill.boundingBox())!;
    await page.getByTestId("diary-pill-pause").click();
    await expect(pill).toHaveAttribute("data-state", "paused");
    await expect(page.getByTestId("diary-pill-pause")).toContainText("Resume");
    const after = (await pill.boundingBox())!;
    expect(Math.abs(after.width - before.width)).toBeLessThan(0.5);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect((await page.getByTestId("open-menu").boundingBox())!.x).toBeCloseTo(fileX, 0);
    await shot(page, "04-paused-pill");
    const counted = (await entries(page, id)).length;
    await typeIntoEditor(page, EDITED);
    await saveAndWait(page);
    await runModel(page);
    await page.waitForTimeout(500); // an entry would be one request away
    expect((await entries(page, id)).length).toBe(counted);
    await page.getByTestId("diary-pill-pause").click();
    await expect(pill).toHaveAttribute("data-state", "recording");

    // Reduce motion: the dot stands still.
    expect(await page.locator(".pnv-recording-dot").evaluate((el) => getComputedStyle(el).animationName)).toBe("pnv-recording-dot");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => page.locator(".pnv-recording-dot").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    await page.emulateMedia({ reducedMotion: null });

    // Stop, from the diary; then export.
    await page.getByTestId("diary-pill-open").click();
    await page.getByTestId("diary-panel-stop").click();
    await expect(page.getByTestId("diary-panel-state")).toHaveText("Stopped");
    await expect(pill).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("diary-panel-export").click()]);
    expect(download.suggestedFilename()).toMatch(/^diary-\d{4}-\d{2}-\d{2}-tuning-the-two-mechanism-model\.md$/);
    const md = readFileSync((await download.path())!, "utf8");
    expect(md).toContain("# Tuning the two-mechanism model");
    expect(md).toContain("Opened `diary_model.py`");
    expect(md).toContain("```python");
    expect(md).toContain("# a note in the code");
    expect(md).toContain("| Trial |");
    expect(md).toContain("> The second mechanism only follows the first: as expected.");
    expect(md).toContain("Paused");
    await shot(page, "05-stopped");

    // Nothing was written beside the model.
    expect(readdirSync(path.dirname(model)).sort()).toEqual(besideBefore);
  });

  test("hosted: the diary is off and the menu items say why", async ({ page }) => {
    await page.route("**/api/diary", async (route) => {
      const real = await (await route.fetch()).json();
      return route.fulfill({ json: { ...real, available: false, active: null } });
    });
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    for (const tid of ["file-menu-diary-start", "file-menu-diary"]) {
      await expect(page.getByTestId(tid)).toHaveAttribute("aria-disabled", "true");
      await expect(page.getByTestId(tid)).toHaveAttribute("data-tip", "The diary isn't available on the shared hosted PsyNeuView.");
    }
    await page.getByTestId("file-menu-diary-start").hover();
    await shot(page, "06-hosted-off");
    await page.getByTestId("file-menu-diary-start").dispatchEvent("click");
    await expect(page.getByTestId("start-diary-dialog")).toHaveCount(0);
    await expect(page.getByTestId("diary-pill")).toHaveCount(0);
  });
});
