/**
 * A fake Mac app speech bridge (#617), for the specs that dictate: a stand-in
 * window.webkit.messageHandlers.pnvSpeech that records what the page sent and
 * streams "pnv:dictation" events back, as the app does. No real microphone
 * is ever opened.
 */
import type { Page } from "@playwright/test";

/** A fake Mac app speech bridge, installed before the page loads. */
export async function stubSpeechBridge(page: Page, opts: { onDevice?: boolean; refuse?: boolean } = {}) {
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
export async function voiceInputOn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("psyneuview.voiceInput", "on"));
}

/** The ops the page has sent the bridge, in order. */
export const speechOps = (page: Page) => page.evaluate(() => (window as any).__speechMessages.map((m: any) => m.op) as string[]);
/** Say something: false when the microphone isn't open. */
export const speak = (page: Page, text: string) => page.evaluate((t) => (window as any).__speak(t) as boolean, text);
