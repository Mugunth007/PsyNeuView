/**
 * Spoken notes in the diary (#616 with #617): the microphone button in the
 * diary's note box.
 *
 * With voice input on, a note can be dictated; it is recorded with source
 * "spoken" and the engine, shown as "Note (spoken)", and exported to Markdown
 * as such. A typed note stays typed. With voice input off there is no button,
 * and a paused diary takes no dictation: the button is grayed, the shortcut
 * does nothing, and pausing closes an open microphone.
 *
 * The speech is the fake pnvSpeech bridge (speech-bridge.ts): no real
 * microphone is opened. Screenshots land in `$SHOTS_DIR` when it is set.
 */
import type { Page } from "@playwright/test";
import { existsSync, readFileSync, readdirSync } from "fs";
import path from "path";
import { readOnlyTest as test, expect } from "./test-base";
import { realHomeWrites } from "./realHomeGuard.teardown";
import { speak, speechOps, stubSpeechBridge, voiceInputOn } from "./speech-bridge";

interface Rec {
  type: string;
  kind: string;
  text?: string;
  source?: string;
  engine?: string;
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function startDiary(page: Page, title: string): Promise<string> {
  const r = await page.request.post("/api/diary/start", { data: { title } });
  expect(r.ok()).toBe(true);
  return (await (await page.request.get("/api/diary")).json()).active.id as string;
}

async function notes(page: Page, id: string): Promise<Rec[]> {
  const r = await page.request.get(`/api/diary/session?id=${encodeURIComponent(id)}`);
  return ((await r.json()).records as Rec[]).filter((x) => x.kind === "note");
}

async function openDiary(page: Page) {
  await page.goto("/");
  await page.getByTestId("diary-pill-open").click();
  await expect(page.getByTestId("diary-panel")).toBeVisible();
}

test.describe("spoken notes in the diary (#616, #617)", { tag: "@ci" }, () => {
  test.afterEach(async ({ page }) => {
    // Never leave a session recording for the next spec.
    if ((await (await page.request.get("/api/diary")).json()).active) await page.request.post("/api/diary/stop");
  });

  test("a dictated note is recorded, shown and exported as spoken; a typed one stays typed", async ({ page }) => {
    await stubSpeechBridge(page);
    await voiceInputOn(page);
    const id = await startDiary(page, "Spoken notes");
    await openDiary(page);
    const box = page.getByTestId("diary-note-text");
    const mic = page.getByTestId("diary-note-dictate");
    await expect(mic).toHaveAttribute("aria-label", "Dictate your note");
    await expect(mic).toHaveAttribute("data-state", "idle");

    // Dictate: the words land in the box, to edit; nothing is recorded yet.
    await mic.click();
    await expect(page.getByTestId("diary-note-dictate-listening")).toHaveText("Listening");
    await speak(page, "the transfer mechanism settles faster now");
    await expect(box).toHaveValue("the TransferMechanism settles faster now");
    // The pill stands beside the button, never over the note being dictated.
    const pillBox = (await page.getByTestId("diary-note-dictate-listening").boundingBox())!;
    const textBox = (await box.boundingBox())!;
    expect(pillBox.y).toBeGreaterThanOrEqual(textBox.y + textBox.height);
    await shot(page, "01-diary-listening");
    // Escape stops the microphone, not the dialog.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("diary-note-dictate-listening")).toHaveCount(0);
    await expect(page.getByTestId("diary-panel")).toBeVisible();
    await expect(box).toHaveValue("the TransferMechanism settles faster now.");
    expect(await notes(page, id)).toEqual([]);

    await page.getByTestId("diary-note-add").click();
    const first = page.getByTestId("diary-entry").first();
    await expect(first).toHaveText(/Note \(spoken\): the TransferMechanism settles faster now\./);
    await expect(box).toHaveValue("");

    // The next note is typed. A dictation that hears nothing doesn't make it spoken.
    await box.fill("Typed by hand.");
    await mic.click();
    await expect(page.getByTestId("diary-note-dictate-listening")).toBeVisible();
    await speak(page, "");
    await mic.click();
    await expect(page.getByTestId("diary-note-dictate-error")).toHaveText("Nothing was heard.");
    await page.getByTestId("diary-note-add").click();
    await expect(first).toHaveText(/Note: Typed by hand\./);
    await shot(page, "02-diary-spoken-and-typed");

    expect((await notes(page, id)).map(({ text, source, engine }) => ({ text, source, engine }))).toEqual([
      { text: "the TransferMechanism settles faster now.", source: "spoken", engine: "Apple speech" },
      { text: "Typed by hand.", source: "typed", engine: undefined },
    ]);

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("diary-panel-export").click()]);
    const md = readFileSync((await download.path())!, "utf8");
    expect(md).toMatch(/## .* · Note \(spoken, Apple speech\)\n\n> the TransferMechanism settles faster now\./);
    expect(md).toMatch(/## .* · Note\n\n> Typed by hand\./);

    // The diary is in the run's own folder; the real one wasn't tried (#738).
    const dir = path.join(process.env.PW_SESSION_TMP!, "notebook", "sessions");
    expect(existsSync(dir) && readdirSync(dir).some((f) => f.includes(id))).toBe(true);
    expect(realHomeWrites()).toEqual([]);
  });

  test("voice input off: no microphone button, and nothing asked of the speech bridge", async ({ page }) => {
    await stubSpeechBridge(page);
    await startDiary(page, "Typing only");
    await openDiary(page);
    await expect(page.getByTestId("diary-note-add")).toBeVisible();
    await expect(page.getByTestId("diary-note-dictate")).toHaveCount(0);
    expect(await speechOps(page)).toEqual([]);
  });

  test("a paused diary takes no dictation, and pausing closes an open microphone", async ({ page }) => {
    await stubSpeechBridge(page);
    await voiceInputOn(page);
    const id = await startDiary(page, "Paused");
    await openDiary(page);
    const mic = page.getByTestId("diary-note-dictate");
    const listening = page.getByTestId("diary-note-dictate-listening");

    // Pause while listening: the microphone closes.
    await mic.click();
    await expect(listening).toBeVisible();
    await speak(page, "before the pause");
    const micBox = (await mic.boundingBox())!;
    await page.getByTestId("diary-panel-pause").click();
    await expect(page.getByTestId("diary-panel-state")).toHaveText("Paused");
    await expect(listening).toHaveCount(0);
    await expect.poll(() => speechOps(page)).toEqual(["status", "startDictation", "stopDictation"]);
    expect(await speak(page, "after the pause")).toBe(false);

    // Paused: grayed, with the reason; neither a press nor the shortcut starts it.
    await expect(mic).toHaveAttribute("data-state", "unavailable");
    await expect(mic).toHaveAttribute("aria-disabled", "true");
    await expect(mic).toHaveAttribute("data-tip", "The diary is paused. Resume to dictate a note.");
    expect((await mic.boundingBox())!.x).toBeCloseTo(micBox.x, 0);
    // (Forced: Playwright won't press a control marked disabled; a person can.)
    await mic.click({ force: true });
    await page.keyboard.press("ControlOrMeta+Shift+D");
    await expect(listening).toHaveCount(0);
    expect(await speechOps(page)).toEqual(["status", "startDictation", "stopDictation"]);
    await shot(page, "03-diary-paused");
    expect(await notes(page, id)).toEqual([]);

    // Resume: what was said before the pause is still in the box, and it works again.
    await page.getByTestId("diary-panel-pause").click();
    await expect(page.getByTestId("diary-note-text")).toHaveValue("before the pause.");
    await mic.click();
    await expect(listening).toBeVisible();
    await speak(page, "and after it");
    await mic.click();
    await page.getByTestId("diary-note-add").click();
    await expect.poll(async () => (await notes(page, id)).map((n) => [n.text, n.source])).toEqual([
      [expect.stringMatching(/^before the pause\. and after it\.?$/), "spoken"],
    ]);
  });
});
