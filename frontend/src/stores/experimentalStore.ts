/**
 * Experimental features (#200): today, the AI assistant (#179).
 *
 * The backend holds the choice (Settings ▸ Developer ▸ AI assistant
 * (experimental)). It is off by default, and off means absent: the page asks
 * no assistant route, and shows no Assistant tab, no AI assistant section and
 * no assistant shortcut. Only `GET /api/settings/experimental`, which always
 * exists, is asked.
 */
import { create } from "zustand";
import { setAssistantShortcutsShown } from "@/shortcuts/registry";
import { latestChange } from "@/utils/latestChange";
import { assistantFetch, pageSecretRefusal } from "@/utils/pageSecret";

export interface AssistantFeature {
  /** The choice now. */
  enabled: boolean;
  /** Registered at this start and still wanted: the assistant may be used. */
  active: boolean;
  /** Its routes were registered when this server started. */
  started_on: boolean;
  /** Turned on since this start: the assistant starts when PsyNeuView restarts. */
  restart_needed: boolean;
  /** Whether this deployment may offer it at all (never a container or hosted server). */
  available: boolean;
  /** Fixed by PSYNEUVIEW_ASSISTANT_EXPERIMENTAL; Settings can't change it. */
  forced: boolean;
}

interface ExperimentalState {
  /** null until asked (or when the backend predates the switch). */
  assistant: AssistantFeature | null;
  /** The warning shown before turning it on, as the backend words it. */
  warning: string;
  /** Turning it on waits for the user's confirmation of `warning`. */
  confirming: boolean;
  error: string | null;
  saving: boolean;
  load: () => Promise<AssistantFeature | null>;
  /** On asks for confirmation first (`confirming`); off takes effect at once. */
  setAssistant: (on: boolean) => Promise<void>;
  confirmOn: () => Promise<void>;
  cancelOn: () => void;
}

let inFlight: Promise<AssistantFeature | null> | null = null;
// A reply that set off before the switch was used must not undo it (#774).
const latest = latestChange();

function apply(feature: AssistantFeature | null) {
  setAssistantShortcutsShown(Boolean(feature?.active));
}

export const useExperimentalStore = create<ExperimentalState>((set, get) => ({
  assistant: null,
  warning: "",
  confirming: false,
  error: null,
  saving: false,

  load: () => {
    if (inFlight) return inFlight;
    const current = latest.read();
    inFlight = (async () => {
      try {
        const resp = await fetch("/api/settings/experimental");
        if (!current()) return get().assistant;
        if (!resp.ok) {
          set({ assistant: null });
          apply(null);
          return null;
        }
        const body = (await resp.json()) as { assistant?: AssistantFeature; warning?: string };
        if (!current()) return get().assistant;
        const assistant = body.assistant ?? null;
        set({ assistant, warning: body.warning ?? "" });
        apply(assistant);
        return assistant;
      } catch {
        if (!current()) return get().assistant;
        set({ assistant: null });
        apply(null);
        return null;
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  },

  setAssistant: async (on) => {
    if (on) {
      // Never saved without the warning read and confirmed.
      set({ confirming: true, error: null });
      return;
    }
    await save(set, false, false);
  },

  confirmOn: async () => {
    await save(set, true, true);
    set({ confirming: false });
  },

  cancelOn: () => set({ confirming: false }),
}));

async function save(
  set: (s: Partial<ExperimentalState>) => void,
  on: boolean,
  confirm: boolean,
): Promise<void> {
  const change = latest.change();
  set({ saving: true, error: null });
  try {
    const resp = await assistantFetch("/api/settings/experimental", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assistant: on, confirm }),
    });
    const body = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (!resp.ok) {
      const refusal = pageSecretRefusal(body);
      const detail = typeof body.detail === "string" ? body.detail : null;
      set({ error: refusal ?? detail ?? `Couldn't change it (${resp.status})` });
      return;
    }
    const assistant = (body.assistant as AssistantFeature | undefined) ?? null;
    set({ assistant, warning: typeof body.warning === "string" ? body.warning : "" });
    apply(assistant);
  } catch (e) {
    set({ error: String(e) });
  } finally {
    change.done();
    set({ saving: false });
  }
}
