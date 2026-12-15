/**
 * Voice input (#617): press-to-talk dictation into the AI assistant's box.
 *
 * Off by default (Settings ▸ General ▸ Voice input); on, a microphone button
 * beside the box. Inside the Mac app the words come from the app's pnvSpeech
 * bridge, which is stubbed here: a fake
 * window.webkit.messageHandlers.pnvSpeech that records what the page sent and
 * streams "pnv:dictation" events back, as the app does. No real microphone
 * is ever opened. In a browser with no on-device speech recognition the
 * button is greyed with the reason; on the hosted PsyNeuView there is none.
 * Screenshots land in `$SHOTS_DIR` when it is set.
 */
import { readOnlyTest as test, expect } from "./test-base";
import { stubAssistantFeatureOn } from "./assistant-feature";
import path from "path";

type Page = import("@playwright/test").Page;

const SETTINGS = {
  enabled: true,
  agent: { type: "anthropic", model: "", base_url: "" },
  folders: [],
  autonomy: "suggest",
  saving: "always_ask",
  visibility: { model: true, selection: true, errors: true, results: false, files: false },
  limits: { tool_calls: 25, minutes: 10, max_tokens: 100000 },
  keep_log: true,
  model_aliases: {},
};

/** The assistant on, against stubbed routes: only its tab and box are needed here. */
async function stubAssistant(page: Page) {
  await stubAssistantFeatureOn(page);
  await page.route("**/api/assistant/settings", (route) => route.fulfill({ json: SETTINGS }));
  await page.route("**/api/assistant/key", (route) => route.fulfill({ json: { set: true } }));
  await page.route("**/api/assistant/sessions", (route) => route.fulfill({ json: { id: "s1" } }));
  await page.route("**/api/assistant/sessions/s1/events*", (route) => route.fulfill({ json: { events: [], next: 0, running: false } }));
}

/** A fake Mac app speech bridge, installed before the page loads. */
async function stubSpeechBridge(page: Page, opts: { onDevice?: boolean; refuse?: boolean } = {}) {
  await page.addInitScript((o) => {
    const w = window as any;
    w.__speechMessages = [];
    let session: string | null = null;
    const emit = (detail: Record<string, unknown>) => window.dispatchEvent(new CustomEvent("pnv:dictation", { detail }));
    let heard = "";
    // What the "user" says: each call is the whole transcript so far, as the app sends it.
    w.__speak = (text: string) => {
      if (!session) return false;
      heard = text;
      emit({ session, type: "partial", text });
      return true;
    };
    w.webkit = {
      messageHandlers: {
        pnvSpeech: {
          postMessage: async (body: any) => {
            w.__speechMessages.push(body);
            switch (body.op) {
              case "status":
                return { onDevice: o.onDevice !== false, speech: "authorized", microphone: "authorized", locale: "en-US", listening: !!session };
              case "startDictation":
                if (o.refuse) {
                  return {
                    started: false,
                    reason: "denied",
                    message: "PsyNeuView isn't allowed to use the microphone. Turn it on in System Settings ▸ Privacy & Security ▸ Microphone.",
                    settingsURL: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
                  };
                }
                session = body.session;
                heard = "";
                return { started: true, session };
              case "stopDictation": {
                if (body.session !== session) return { stopped: false };
                const id = session;
                session = null;
                // The app closes the microphone, then sends the last words and the end.
                setTimeout(() => {
                  if (heard) emit({ session: id, type: "final", text: heard + "." });
                  emit({ session: id, type: "end" });
                }, 0);
                return { stopped: true };
              }
              case "cancelDictation": {
                const id = session;
                session = null;
                setTimeout(() => emit({ session: id, type: "end" }), 0);
                return { stopped: true };
              }
              default:
                throw new Error(`pnvSpeech: unknown op '${body.op}'`);
            }
          },
        },
      },
    };
  }, opts);
}

/** Voice input switched on before the page loads (the Settings path is its own test). */
async function voiceInputOn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("psyneuview.voiceInput", "on"));
}

/** A browser with no speech recognition the page could keep on this computer. */
async function noOnDeviceSpeech(page: Page) {
  await page.addInitScript(() => {
    // Speech recognition that can't promise to stay on this computer (Safari's shape).
    (window as any).webkitSpeechRecognition = function () {};
    delete (window as any).SpeechRecognition;
  });
}

async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS_DIR;
  if (!dir) return;
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

async function openGeneralSettings(page: Page) {
  await page.getByTestId("settings-button").click();
  await page.getByTestId("settings-section-general").click();
}

async function openAssistant(page: Page) {
  await page.goto("/");
  await page.getByTestId("tab-assistant").click();
  await expect(page.getByTestId("assistant-panel")).toBeVisible();
}

const messages = (page: Page) => page.evaluate(() => (window as any).__speechMessages.map((m: any) => m.op) as string[]);
const speak = (page: Page, text: string) => page.evaluate((t) => (window as any).__speak(t) as boolean, text);

test.describe("Voice input (#617)", { tag: ["@ci"] }, () => {
  test("off by default: no microphone, and nothing asked of the speech bridge", async ({ page }) => {
    await stubAssistant(page);
    await stubSpeechBridge(page);
    await openAssistant(page);
    await expect(page.getByTestId("assistant-input")).toBeVisible();
    await expect(page.getByTestId("assistant-dictate")).toHaveCount(0);
    expect(await messages(page)).toEqual([]);

    await openGeneralSettings(page);
    const toggle = page.getByTestId("setting-voice-input");
    await expect(toggle).not.toBeChecked();
    await expect(page.getByTestId("settings-voice-input")).toContainText("on this computer only");
    await shot(page, "01-settings-off");

    // Turning it on says what this computer will use.
    await toggle.check();
    await expect(page.getByTestId("voice-input-status")).toHaveText("Here: Apple's speech recognition, on this Mac.");
    await page.getByTestId("settings-voice-input").scrollIntoViewIfNeeded();
    await shot(page, "02-settings-on-mac-app");
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByTestId("assistant-dictate")).toBeVisible();
    // Still only the status question: the microphone opens on a press, never before.
    expect(await messages(page)).toEqual(["status"]);
  });

  test("hold to talk: the words stream into the box with PsyNeuLink names fixed, and letting go stops", async ({ page }) => {
    await stubAssistant(page);
    await stubSpeechBridge(page);
    await voiceInputOn(page);
    await openAssistant(page);
    const box = page.getByTestId("assistant-input");
    await box.fill("Question:");
    const mic = page.getByTestId("assistant-dictate");
    await expect(mic).toHaveAttribute("aria-label", "Dictate your message");
    await expect(mic).toHaveAttribute("data-state", "idle");
    await shot(page, "03-assistant-idle");

    await mic.hover();
    await page.mouse.down();
    await expect(page.getByTestId("assistant-dictate-listening")).toHaveText("Listening");
    await expect(page.getByTestId("assistant-dictate-status")).toHaveAttribute("aria-live", "polite");
    await expect(mic).toHaveAttribute("aria-pressed", "true");
    const start = (await page.evaluate(() => (window as any).__speechMessages)).find((m: any) => m.op === "startDictation");
    expect(start.hints).toContain("TransferMechanism");

    expect(await speak(page, "why does the transfer")).toBe(true);
    await expect(box).toHaveValue("Question: why does the transfer");
    await speak(page, "why does the transfer mechanism never reach the d d m");
    await expect(box).toHaveValue("Question: why does the TransferMechanism never reach the DDM");
    await shot(page, "04-assistant-listening");
    // Held past a click: letting go stops.
    await page.waitForTimeout(400);
    await page.mouse.up();
    await expect(page.getByTestId("assistant-dictate-listening")).toHaveCount(0);
    await expect(box).toHaveValue("Question: why does the TransferMechanism never reach the DDM.");
    expect(await messages(page)).toEqual(["status", "startDictation", "stopDictation"]);
    // No more words reach the box once it has stopped.
    expect(await speak(page, "more")).toBe(false);

    // The text is the user's to edit; nothing was sent.
    await box.fill("Why does the TransferMechanism never reach threshold?");
    await expect(page.getByTestId("assistant-user-message")).toHaveCount(0);
    await shot(page, "05-assistant-after");
  });

  test("click to start and again to stop; the keyboard does the same, and Escape stops", async ({ page }) => {
    await stubAssistant(page);
    await stubSpeechBridge(page);
    await voiceInputOn(page);
    await openAssistant(page);
    const box = page.getByTestId("assistant-input");
    const mic = page.getByTestId("assistant-dictate");
    const pill = page.getByTestId("assistant-dictate-listening");

    // A quick click keeps listening until the next.
    await mic.click();
    await expect(pill).toBeVisible();
    await speak(page, "add a mapping projection");
    await expect(box).toHaveValue("add a MappingProjection");
    await mic.click();
    await expect(pill).toHaveCount(0);
    await expect(box).toHaveValue("add a MappingProjection.");

    // The shortcut, from the box.
    await box.fill("");
    await box.focus();
    await page.keyboard.press("ControlOrMeta+Shift+D");
    await expect(pill).toBeVisible();
    await speak(page, "hello");
    await page.keyboard.press("Escape");
    await expect(pill).toHaveCount(0);
    await expect(box).toHaveValue("hello.");

    // Enter on the focused button starts and stops.
    await mic.focus();
    await page.keyboard.press("Enter");
    await expect(pill).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(pill).toHaveCount(0);
    await expect(page.getByTestId("assistant-dictate-error")).toHaveText("Nothing was heard.");
  });

  test("a refused microphone says why, with a way to System Settings", async ({ page }) => {
    await stubAssistant(page);
    await stubSpeechBridge(page, { refuse: true });
    await voiceInputOn(page);
    await openAssistant(page);
    await page.getByTestId("assistant-dictate").click();
    const error = page.getByTestId("assistant-dictate-error");
    await expect(error).toContainText("isn't allowed to use the microphone");
    await expect(error.getByRole("link", { name: "Open System Settings" })).toHaveAttribute("href", /Privacy_Microphone/);
    await expect(page.getByTestId("assistant-dictate-listening")).toHaveCount(0);
    await shot(page, "06-microphone-refused");
  });

  test("in a browser without on-device speech recognition, the button is greyed and says why", async ({ page }) => {
    await stubAssistant(page);
    await noOnDeviceSpeech(page);
    await voiceInputOn(page);
    await openAssistant(page);
    const mic = page.getByTestId("assistant-dictate");
    await expect(mic).toHaveAttribute("data-state", "unavailable");
    await expect(mic).toHaveAttribute("aria-disabled", "true");
    await expect(mic).toHaveAttribute("data-tip", /would send your voice to a server/);
    // (Forced: Playwright won't press a control marked disabled; a person can.)
    await mic.click({ force: true });
    await expect(page.getByTestId("assistant-dictate-listening")).toHaveCount(0);
    await mic.hover();
    await shot(page, "07-browser-unavailable");
    await openGeneralSettings(page);
    await expect(page.getByTestId("voice-input-status")).toContainText("Use the PsyNeuView Mac app, or a recent Chrome");
  });

  test("not offered on the shared hosted PsyNeuView", async ({ page }) => {
    await stubAssistant(page);
    await stubSpeechBridge(page);
    await voiceInputOn(page);
    await page.route("**/api/settings/info", async (route) => {
      const resp = await route.fetch();
      const body = await resp.json();
      return route.fulfill({ json: { ...body, deployment: { ...(body.deployment ?? {}), mode: "hosted" } } });
    });
    await openAssistant(page);
    await expect(page.getByTestId("assistant-input")).toBeVisible();
    await openGeneralSettings(page);
    await expect(page.getByTestId("voice-input-hosted-note")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByTestId("assistant-dictate")).toHaveCount(0);
    expect(await messages(page)).toEqual([]);
  });
});
