/**
 * Course mode v1 (#741): a course session from start to hand-in.
 *
 * File ▸ Start course session… says what is recorded, where it stays and what
 * the zip will hold before anything is recorded. The session records what the
 * assignment chose, and the AI assistant is off meanwhile (the backend's side
 * is tests/test_assistant_course_session.py). Review and hand in… shows both
 * of the zip's files in full, takes notes, offers no way to delete an entry,
 * and exports exactly what it showed: in a browser as a download, in the Mac
 * app where its save panel says. Nothing is sent anywhere.
 *
 * Screenshots, and the exported zip, land in `$SHOTS_DIR` when it is set.
 */
import type { Page } from "@playwright/test";
import { execFileSync } from "child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { stubAssistantFeatureOn } from "./assistant-feature";
import { fixturePath } from "./fixtures";
import { readOnlyTest as test, expect } from "./test-base";

const BASE = readFileSync(fixturePath("two_mech_projection"), "utf8");
const EDITED = `${BASE}\n# a <b>note</b> in the code\n`;
const BROKEN = `${BASE}\nthis is not python (\n`;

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
  review?: boolean;
}

async function records(page: Page, id: string): Promise<Rec[]> {
  const r = await page.request.get(`/api/diary/session?id=${encodeURIComponent(id)}`);
  expect(r.ok()).toBe(true);
  return (await r.json()).records;
}
const kinds = async (page: Page, id: string) => (await records(page, id)).filter((r) => r.type === "entry").map((r) => r.kind);

async function startByRequest(page: Page, record?: string[]): Promise<string> {
  const r = await page.request.post("/api/diary/start", {
    data: { course: { course: "NEU 502B", assignment: "Assignment 1", ...(record ? { record } : {}) } },
  });
  expect(r.ok()).toBe(true);
  return (await r.json()).active.id;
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

async function typeAndSave(page: Page, text: string) {
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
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

const unzip = (zip: string, file: string) => execFileSync("unzip", ["-p", zip, file], { encoding: "utf8" });

test.describe("course mode (#741)", { tag: "@ci" }, () => {
  test.afterEach(async ({ page }) => {
    // Never leave a session recording for the next spec.
    if ((await (await page.request.get("/api/diary")).json()).active) await page.request.post("/api/diary/stop");
  });

  test("a course session: start, record, review, add notes, no way to delete, and the zip exactly as shown", async ({ page }) => {
    test.setTimeout(240_000);
    const model = path.join(mkdtempSync(path.join(tmpdir(), "course741-")), "stroop.py");
    writeFileSync(model, BASE);
    await page.goto("/");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-course-start").click();

    // Before anything is recorded: what, where, and what the zip will hold.
    const dialog = page.getByTestId("start-course-dialog");
    const consent = page.getByTestId("start-course-consent");
    for (const words of ["no screenshots", "Nothing is sent anywhere", "two files and nothing else", "report.html", "record.yaml", "not delete entries", "The AI assistant is off", "it isn't proof"]) {
      await expect(consent).toContainText(words);
    }
    // The folder it stays in, by name (the harness's own, not ~/.psyneuview).
    await expect(page.getByTestId("start-course-folder")).toContainText("notebook");
    for (const [kind, on] of [["save", true], ["run", true], ["error", true], ["open", false], ["edit", false]] as const) {
      const box = page.getByTestId(`start-course-record-${kind}`);
      if (on) await expect(box).toBeChecked();
      else await expect(box).not.toBeChecked();
    }
    await expect(page.getByTestId("start-course-record-assistant")).toBeDisabled();
    await expect(page.getByTestId("start-course-start")).toBeDisabled();
    await page.getByTestId("start-course-course").fill("NEU 502B");
    await page.getByTestId("start-course-assignment").fill("Assignment 3: Stroop");
    await page.getByTestId("start-course-record-edit").check();
    await shot(page, "01-start-course-session");
    await page.getByTestId("start-course-start").click();
    await expect(dialog).toHaveCount(0);

    const { id, course } = (await (await page.request.get("/api/diary")).json()).active;
    expect(course).toEqual({ course: "NEU 502B", assignment: "Assignment 3: Stroop", record: ["save", "run", "error", "note", "edit"] });
    const pill = page.getByTestId("diary-pill");
    await expect(pill).toHaveAttribute("data-state", "recording");
    await expect(pill).toHaveAttribute("aria-label", "Course session recording");

    // Work: the opening isn't recorded (not chosen); the rest is.
    await openFromPath(page, model);
    await typeAndSave(page, EDITED);
    await runModel(page);
    await typeAndSave(page, BROKEN);
    await expect.poll(() => kinds(page, id), { timeout: 30_000 }).toEqual(expect.arrayContaining(["edit", "save", "run", "error"]));
    expect(await kinds(page, id)).not.toContain("open");
    await shot(page, "02-recording");

    // The pill opens the session: a note, and no Stop or Markdown export there.
    await page.getByTestId("diary-pill-open").click();
    await page.getByTestId("diary-note-text").fill("The second mechanism follows the first.");
    await page.getByTestId("diary-note-add").click();
    await expect(page.getByTestId("diary-entry").first()).toContainText("follows the first");
    await expect(page.getByTestId("diary-panel-stop")).toHaveCount(0);
    await expect(page.getByTestId("diary-panel-export")).toHaveCount(0);
    await shot(page, "03-session-panel");
    await page.getByTestId("diary-panel-hand-in").click();

    // The review, while still recording: everything so far, but no export yet.
    const review = page.getByTestId("hand-in-dialog");
    await expect(page.getByTestId("hand-in-facts")).toContainText("No screenshots, no other files");
    const report = page.frameLocator('[data-testid="hand-in-report"]');
    await expect(report.getByRole("heading", { level: 1 })).toHaveText("Hand-in report: Assignment 3: Stroop, NEU 502B");
    await expect(report.locator("body")).toContainText("The second mechanism follows the first.");
    await expect(page.getByTestId("hand-in-active")).toContainText("can't be started again");
    await expect(page.getByTestId("hand-in-export")).toHaveCount(0);
    await page.getByTestId("hand-in-stop").click();
    await expect(pill).toHaveCount(0);
    await expect(report.locator("body")).toContainText("Recording stopped");

    // A note in review, marked as such; every earlier record is untouched.
    const before = await records(page, id);
    await page.getByTestId("diary-note-text").fill("The error was a typo: <script>alert(1)</script>");
    await page.getByTestId("diary-note-add").click();
    await expect(report.locator("body")).toContainText("added in review, after recording stopped");
    await expect(report.locator("body")).toContainText("<script>alert(1)</script>");
    expect(await report.locator("script").count()).toBe(0);
    const after = await records(page, id);
    expect(after.slice(0, -1)).toEqual(before);
    expect(after[after.length - 1]).toMatchObject({ kind: "note", review: true });

    // No way to delete or change an entry.
    await expect(review.getByRole("button", { name: /delete|remove|edit|clear|discard/i })).toHaveCount(0);
    await expect(report.locator("button, a, input, form")).toHaveCount(0);

    // The record as data, then the export, once the student says it's read.
    await shot(page, "04-review-report");
    await page.getByTestId("hand-in-file-record.yaml").click();
    await expect(page.getByTestId("hand-in-record")).toContainText("format: pnv-course-record/1");
    await shot(page, "05-review-record");
    const shown = await (await page.request.get(`/api/diary/handin?id=${id}`)).json();
    const exportButton = page.getByTestId("hand-in-export");
    await expect(exportButton).toBeDisabled();
    await page.getByTestId("hand-in-read").check();
    const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
    await expect(page.getByTestId("hand-in-saved")).toContainText("It hasn't been sent");
    await shot(page, "06-exported");
    expect(download.suggestedFilename()).toMatch(/^hand-in-neu-502b-assignment-3-stroop-\d{4}-\d{2}-\d{2}\.zip$/);
    const zip = (await download.path())!;
    expect(execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n")).toEqual(["report.html", "record.yaml"]);
    for (const f of shown.files) expect(unzip(zip, f.name)).toBe(f.text);
    expect(unzip(zip, "record.yaml")).toContain("# a <b>note</b> in the code");
    if (process.env.SHOTS_DIR) copyFileSync(zip, path.join(process.env.SHOTS_DIR, download.suggestedFilename()));

    // Opened on its own, the report asks the network for nothing.
    const alone = await page.context().newPage();
    const asked: string[] = [];
    alone.on("request", (r) => asked.push(r.url()));
    const file = path.join(mkdtempSync(path.join(tmpdir(), "course741-")), "report.html");
    writeFileSync(file, unzip(zip, "report.html"));
    await alone.goto(`file://${file}`);
    await expect(alone.getByRole("heading", { name: "The record, oldest first" })).toBeVisible();
    expect(asked).toEqual([`file://${file}`]);
    await alone.close();
  });

  test("edits are recorded when chosen, also with action logging off; unchosen kinds never leave the page", async ({ page }) => {
    const id = await startByRequest(page, ["edit"]);
    await page.addInitScript(() => localStorage.setItem("psyneuview.activityLog.actions", "off"));
    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/diary/entries")) sent.push(r.postDataJSON().kind);
    });
    const model = path.join(mkdtempSync(path.join(tmpdir(), "course741-")), "edits.py");
    writeFileSync(model, BASE);
    await page.goto("/");
    await openFromPath(page, model);
    await typeAndSave(page, EDITED);
    await expect.poll(() => kinds(page, id)).toContain("edit");
    expect(new Set(sent)).toEqual(new Set(["edit"]));
  });

  test("the assistant's tab says it is off during a course session, paused or not, and comes back after", async ({ page }) => {
    await stubAssistantFeatureOn(page);
    await page.route("**/api/assistant/settings", (route) => route.fulfill({ json: { enabled: true, agent: { type: "anthropic", model: "", base_url: "" } } }));
    await page.route("**/api/assistant/key", (route) => route.fulfill({ json: { set: true } }));
    await startByRequest(page);
    await page.goto("/");
    await page.getByTestId("tab-assistant").click();
    const off = page.getByTestId("assistant-off-course");
    await expect(off).toContainText("off during a course session");
    await expect(page.getByTestId("assistant-input")).toHaveCount(0);
    await page.getByTestId("diary-pill-pause").click();
    await expect(page.getByTestId("diary-pill")).toHaveAttribute("data-state", "paused");
    await expect(off).toBeVisible();
    await shot(page, "07-assistant-off");
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-course-hand-in").click();
    await page.getByTestId("hand-in-stop").click();
    await page.getByTestId("hand-in-close").click();
    await expect(off).toHaveCount(0);
    await expect(page.getByTestId("assistant-input")).toBeVisible();
  });

  test("in the Mac app the zip goes where the save panel says; canceling saves nothing", async ({ page }) => {
    const target = path.join(mkdtempSync(path.join(tmpdir(), "course741-")), "mine.zip");
    await page.addInitScript((to) => {
      (window as any).__picked = null;
      (window as any).webkit = { messageHandlers: { pnvFile: { postMessage: async (b: any) => {
        (window as any).__asked = b;
        return { path: (window as any).__picked };
      } } } };
      (window as any).__target = to;
    }, target);
    const id = await startByRequest(page);
    await page.goto("/");
    await page.request.post("/api/diary/stop");
    await page.reload();
    await page.getByTestId("open-menu").click();
    await page.getByTestId("file-menu-diary").click();
    await page.getByTestId("diary-sessions").locator("li").filter({ hasText: "Assignment 1" }).first().getByTestId("diary-session-show").click();
    await page.getByTestId("diary-panel-hand-in").click();
    await page.getByTestId("hand-in-read").check();
    await page.getByTestId("hand-in-export").click();
    await expect.poll(() => page.evaluate(() => (window as any).__asked?.op)).toBe("saveAs");
    await expect(page.getByTestId("hand-in-export")).toBeEnabled();
    expect(existsSync(target)).toBe(false);
    await expect(page.getByTestId("hand-in-saved")).toHaveText("");
    await page.evaluate(() => ((window as any).__picked = (window as any).__target));
    await page.getByTestId("hand-in-export").click();
    await expect(page.getByTestId("hand-in-saved")).toContainText("mine.zip");
    expect(execFileSync("unzip", ["-Z1", target], { encoding: "utf8" }).trim().split("\n")).toEqual(["report.html", "record.yaml"]);
    expect(unzip(target, "record.yaml")).toContain("course: NEU 502B");
    expect(id).toBeTruthy();
  });

  test("code that holds a home folder is shown with ~, and the review tells the student where", async ({ page }) => {
    const id = await startByRequest(page);
    const model = path.join(mkdtempSync(path.join(tmpdir(), "course741-")), "paths.py");
    writeFileSync(model, `${BASE}\nDATA = '/home/jroe/x.csv'\nMORE = r'C:\\Users\\jroe\\y.csv'\n`);
    const saved = await page.request.post("/api/diary/entries", { data: { kind: "save", file_path: model } });
    expect((await saved.json()).recorded).toBe(true);
    await page.goto("/");
    await page.getByTestId("diary-pill-open").click();
    await page.getByTestId("diary-panel-hand-in").click();
    const told = page.getByTestId("hand-in-hidden-homes");
    await expect(told).toContainText(/paths\.py, lines \d+ and \d+ \(entry 2\)/);
    await expect(told).toContainText("Your own file isn't changed");
    const report = page.frameLocator('[data-testid="hand-in-report"]').locator("body");
    await expect(report).toContainText("a home folder is written as ~ here");
    await expect(report).toContainText("DATA = '~/x.csv'");
    await expect(report).not.toContainText("jroe");
    await shot(page, "08-home-folder-in-code");
    await page.getByTestId("hand-in-file-record.yaml").click();
    await expect(page.getByTestId("hand-in-record")).not.toContainText("jroe");
    expect(readFileSync(model, "utf8")).toContain("/home/jroe/x.csv");
    expect(id).toBeTruthy();
  });

  test("a record that changed since it was shown isn't exported until it is read again", async ({ page }) => {
    const id = await startByRequest(page);
    await page.goto("/");
    await page.getByTestId("diary-pill-open").click();
    await page.getByTestId("diary-panel-hand-in").click();
    await page.getByTestId("hand-in-stop").click();
    await page.getByTestId("hand-in-read").check();
    // Another window adds a note.
    expect((await page.request.post("/api/diary/review-note", { data: { id, text: "From the other window" } })).ok()).toBe(true);
    // The browser logs the refusal as a failed request; it is the point here.
    await page.getByTestId("hand-in-export").click();
    await expect(page.getByTestId("hand-in-error")).toContainText("changed since you reviewed it");
    await expect(page.getByTestId("hand-in-read")).not.toBeChecked();
    await expect(page.frameLocator('[data-testid="hand-in-report"]').locator("body")).toContainText("From the other window");
  });
});
