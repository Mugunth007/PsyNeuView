/**
 * Where dictated speech becomes text (#617): on this computer only.
 *
 * - **Mac app:** Apple's speech recognition through the app's `pnvSpeech`
 *   bridge (PsyNeuView-MacApp, `Services/SpeechBridge.swift`), which insists
 *   on on-device recognition. Web Speech inside the app's web view is
 *   unreliable and can't promise where audio goes, so it is never used there.
 * - **Browser:** the Web Speech API, but only where the page can ask for
 *   on-device recognition (`processLocally`, Chrome). Anywhere else (Safari,
 *   Firefox, an older Chrome) the API would send audio to a server, or can't
 *   say where it goes, so there is no engine and the button says why.
 * - **Hosted:** none (voiceInputStore decides that).
 *
 * No audio is kept by either: the engines hand back text only.
 */

export type EngineKind = "mac-app" | "browser-on-device";

export interface DictationCallbacks {
  /** The whole transcript so far; `final` for the last one. */
  onText: (text: string, final: boolean) => void;
  /** Called once when listening has ended, with a reason when it ended early. */
  onEnd: (error?: string) => void;
}

export type StartResult = { ok: true } | { ok: false; message: string; settingsURL?: string };

export interface DictationEngine {
  kind: EngineKind;
  /** Where the speech is processed, in words for Settings. */
  describe: string;
  start(callbacks: DictationCallbacks, hints: string[]): Promise<StartResult>;
  /** Close the microphone; what was heard still arrives as final text. */
  stop(): void;
  /** Close the microphone and drop what was heard. */
  cancel(): void;
}

export type Unavailable = {
  /** not-on-device: the browser has speech recognition but can't keep it on this computer. */
  reason: "no-engine" | "not-on-device" | "needs-download" | "mac-unavailable";
  message: string;
};

export type Detection = { engine: DictationEngine } | Unavailable;

export const DICTATION_EVENT = "pnv:dictation";
export const LOCALE = "en-US";

// ---------------------------------------------------------------- Mac app

const speechBridge = (): { postMessage: (body: unknown) => Promise<any> } | undefined =>
  (window as any).webkit?.messageHandlers?.pnvSpeech;

export const hasSpeechBridge = (): boolean => typeof window !== "undefined" && !!speechBridge();

let sessionCounter = 0;

function macAppEngine(): DictationEngine {
  let session: string | null = null;
  let detach: (() => void) | null = null;
  const post = (body: Record<string, unknown>) => speechBridge()!.postMessage(body);
  return {
    kind: "mac-app",
    describe: "Apple's speech recognition, on this Mac",
    async start(cb, hints) {
      detach?.();
      const id = `d${Date.now().toString(36)}-${++sessionCounter}`;
      session = id;
      let ended = false;
      const listener = (e: Event) => {
        const d = (e as CustomEvent).detail as { session?: string; type?: string; text?: string; error?: string } | null;
        if (!d || d.session !== id || ended) return;
        if ((d.type === "partial" || d.type === "final") && typeof d.text === "string") cb.onText(d.text, d.type === "final");
        if (d.type === "end") {
          ended = true;
          detach?.();
          cb.onEnd(d.error || undefined);
        }
      };
      window.addEventListener(DICTATION_EVENT, listener);
      detach = () => {
        window.removeEventListener(DICTATION_EVENT, listener);
        detach = null;
      };
      let reply: any;
      try {
        reply = await post({ op: "startDictation", session: id, locale: LOCALE, hints });
      } catch (e: any) {
        detach?.();
        return { ok: false, message: String(e?.message ?? e ?? "Dictation couldn't start.") };
      }
      if (reply?.started === true) return { ok: true };
      detach?.();
      return { ok: false, message: String(reply?.message ?? "Dictation couldn't start."), settingsURL: reply?.settingsURL };
    },
    stop() {
      if (session) void post({ op: "stopDictation", session }).catch(() => {});
    },
    cancel() {
      if (session) void post({ op: "cancelDictation", session }).catch(() => {});
      detach?.();
    },
  };
}

// ---------------------------------------------------------------- Browser

/**
 * The standard SpeechRecognition constructor, never the prefixed
 * `webkitSpeechRecognition`: that one has no way to ask for on-device
 * recognition, so a page can't tell where the audio goes.
 */
function standardRecognition(): any {
  return typeof window !== "undefined" ? (window as any).SpeechRecognition : undefined;
}

type OnDeviceState = "available" | "downloadable" | "downloading" | "unavailable";

/** Chrome's answer to "can this language be recognised on this computer?". */
export async function onDeviceState(SR: any = standardRecognition()): Promise<OnDeviceState | null> {
  if (!SR) return null;
  try {
    if (typeof SR.available === "function") {
      return (await SR.available({ langs: [LOCALE], processLocally: true })) as OnDeviceState;
    }
    // The first shape Chrome shipped (Chrome 139–141).
    if (typeof SR.availableOnDevice === "function") {
      return (await SR.availableOnDevice(LOCALE)) as OnDeviceState;
    }
  } catch {
    return "unavailable";
  }
  return null;
}

/** Download Chrome's on-device speech pack for English (about 60 MB, once). The user asks for this in Settings. */
export async function installOnDeviceSpeech(SR: any = standardRecognition()): Promise<boolean> {
  if (!SR) return false;
  try {
    if (typeof SR.install === "function") return Boolean(await SR.install({ langs: [LOCALE], processLocally: true }));
    if (typeof SR.installOnDevice === "function") return Boolean(await SR.installOnDevice(LOCALE));
  } catch {
    return false;
  }
  return false;
}

function browserEngine(SR: any): DictationEngine {
  let rec: any = null;
  return {
    kind: "browser-on-device",
    describe: "your browser's on-device speech recognition, on this computer",
    async start(cb) {
      this.cancel();
      const r = new SR();
      r.lang = LOCALE;
      r.continuous = true;
      r.interimResults = true;
      // On this computer only. The older shape used `mode`.
      r.processLocally = true;
      if (r.processLocally !== true) r.mode = "ondevice-only";
      let ended = false;
      let failure: string | undefined;
      r.onresult = (e: any) => {
        let text = "";
        let allFinal = true;
        for (let i = 0; i < e.results.length; i++) {
          text += e.results[i][0]?.transcript ?? "";
          allFinal &&= Boolean(e.results[i].isFinal);
        }
        cb.onText(text.replace(/\s+/g, " ").trim(), allFinal);
      };
      r.onerror = (e: any) => {
        // Silence and our own stop are plain ends.
        if (e?.error && e.error !== "no-speech" && e.error !== "aborted") failure = speechErrorWords(e.error);
      };
      r.onend = () => {
        if (ended) return;
        ended = true;
        if (rec === r) rec = null;
        cb.onEnd(failure);
      };
      rec = r;
      try {
        r.start();
      } catch (e: any) {
        rec = null;
        return { ok: false, message: `Dictation couldn't start: ${String(e?.message ?? e)}` };
      }
      return { ok: true };
    },
    stop() {
      rec?.stop();
    },
    cancel() {
      const r = rec;
      rec = null;
      r?.abort();
    },
  };
}

function speechErrorWords(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "The browser isn't allowed to use the microphone here. Allow it in the browser's site settings.";
    case "audio-capture":
      return "No microphone was found.";
    case "language-not-supported":
      return "On-device speech recognition isn't installed for English.";
    default:
      return `Dictation stopped (${code}).`;
  }
}

// ---------------------------------------------------------------- Choosing

/** Which engine this page may use, or why there is none. Asks nothing of the user. */
export async function detectEngine(): Promise<Detection> {
  if (hasSpeechBridge()) {
    try {
      const status = await speechBridge()!.postMessage({ op: "status", locale: LOCALE });
      if (status?.onDevice) return { engine: macAppEngine() };
    } catch {
      // An app from before the bridge had ops it didn't know; fall through.
    }
    return {
      reason: "mac-unavailable",
      message: "Voice input isn't available: this Mac can't recognize English speech on the Mac itself.",
    };
  }
  const SR = standardRecognition();
  const state = await onDeviceState(SR);
  if (state === "available") return { engine: browserEngine(SR) };
  if (state === "downloadable" || state === "downloading") {
    return {
      reason: "needs-download",
      message:
        state === "downloading"
          ? "Voice input will be ready when your browser has finished downloading its on-device speech pack."
          : "Voice input needs your browser's on-device speech pack for English. Install it in Settings ▸ General ▸ Voice input.",
    };
  }
  if (SR || (window as any).webkitSpeechRecognition) {
    return {
      reason: "not-on-device",
      message:
        "Voice input isn't available in this browser: its speech recognition would send your voice to a server. " +
        "Use the PsyNeuView Mac app, or a recent Chrome, which can keep speech on this computer.",
    };
  }
  return {
    reason: "no-engine",
    message: "Voice input isn't available in this browser. Use the PsyNeuView Mac app, or a recent Chrome.",
  };
}
