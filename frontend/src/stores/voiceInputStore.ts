/**
 * Voice input (#617): Settings ▸ General ▸ Voice input, and which engine
 * this page may use.
 *
 * Off by default (automatic behaviour only by consent): off, no microphone
 * button is shown anywhere and nothing about speech is asked of the browser
 * or the Mac app. On, the buttons appear wherever a box offers dictation;
 * where no on-device engine is available they say why instead. Never on the
 * shared hosted PsyNeuView.
 */
import { create } from "zustand";

import { recordSettingChanged } from "@/utils/activityLog";
import { detectEngine, type DictationEngine, type Unavailable } from "@/utils/dictation/engines";

export const VOICE_INPUT_KEY = "psyneuview.voiceInput";

export function loadVoiceInput(): boolean {
  try {
    return localStorage.getItem(VOICE_INPUT_KEY) === "on";
  } catch {
    return false;
  }
}

export const HOSTED_VOICE_NOTE = "Voice input isn't offered on the shared hosted PsyNeuView.";

interface VoiceInputState {
  enabled: boolean;
  /** null until /api/settings/info has answered. */
  hosted: boolean | null;
  /** The engine to use, once checked; null while checking or off. */
  engine: DictationEngine | null;
  /** Why there is no engine here, once checked. */
  unavailable: Unavailable | null;
  checked: boolean;
  /** Which DictateButton is listening, so only one listens at a time. */
  listeningOwner: string | null;
  setEnabled: (on: boolean) => void;
  /** Find the engine (again): on turning on, and after installing a speech pack. */
  check: () => Promise<void>;
  setListeningOwner: (owner: string | null) => void;
}

let checking: Promise<void> | null = null;

async function isHosted(): Promise<boolean> {
  try {
    const resp = await fetch("/api/settings/info");
    if (!resp.ok) return false;
    const info = (await resp.json()) as { deployment?: { mode?: string } };
    return info.deployment?.mode === "hosted";
  } catch {
    return false;
  }
}

export const useVoiceInputStore = create<VoiceInputState>((set, get) => ({
  enabled: loadVoiceInput(),
  hosted: null,
  engine: null,
  unavailable: null,
  checked: false,
  listeningOwner: null,

  setEnabled: (on) => {
    try {
      localStorage.setItem(VOICE_INPUT_KEY, on ? "on" : "off");
    } catch {
      // Kept for this page only.
    }
    recordSettingChanged(VOICE_INPUT_KEY, on);
    set({ enabled: on });
    if (on) void get().check();
    else get().engine?.cancel();
  },

  check: () => {
    if (checking) return checking;
    checking = (async () => {
      try {
        const hosted = get().hosted ?? (await isHosted());
        if (hosted) {
          set({ hosted, engine: null, unavailable: null, checked: true });
          return;
        }
        const found = await detectEngine();
        set(
          "engine" in found
            ? { hosted, engine: found.engine, unavailable: null, checked: true }
            : { hosted, engine: null, unavailable: found, checked: true },
        );
      } finally {
        checking = null;
      }
    })();
    return checking;
  },

  setListeningOwner: (owner) => set({ listeningOwner: owner }),
}));

/** Whether a page that has voice input on shows microphone buttons at all. */
export function voiceInputShown(s: Pick<VoiceInputState, "enabled" | "hosted">): boolean {
  return s.enabled && s.hosted === false;
}
