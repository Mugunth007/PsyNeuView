/**
 * Checkpoints (#722): automatic versions of each model, kept by PsyNeuView
 * outside the project folder and never written over the user's files.
 *
 * The backend keeps them (app/services/checkpoints.py) and takes one itself
 * before every write that replaces a model's file. The page asks for the
 * rest: every N minutes while editing (if the code changed), on File ▸ Save
 * a version…, and before it replaces the editor's code (Restore, reloading a
 * file that changed on disk, Revert to a save). The timer is in
 * hooks/useCheckpoints.ts.
 *
 * Off until the user says yes to the one-time question on their first edit
 * (automatic behaviour only by consent, docs/design-principles.md).
 */

import { create } from "zustand";
import { recordSettingChanged } from "@/utils/activityLog";
import { latestChange } from "@/utils/latestChange";

export interface CheckpointSettings {
  enabled: boolean;
  /** The one-time question has been answered (Yes or Not now). */
  asked: boolean;
  /** While editing, a checkpoint every this many minutes if the code changed. */
  minutes: number;
  keep_all_hours: number;
  keep_hourly_days: number;
  keep_daily_days: number;
  max_mb: number;
}

export const CHECKPOINT_LIMITS: Record<Exclude<keyof CheckpointSettings, "enabled" | "asked">, [number, number, number]> = {
  minutes: [5, 1, 60],
  keep_all_hours: [1, 1, 48],
  keep_hourly_days: [1, 1, 30],
  keep_daily_days: [30, 1, 365],
  max_mb: [100, 10, 10_000],
};

export type CheckpointReason =
  | "editing"
  | "named"
  | "save"
  | "graph"
  | "assistant"
  | "restore"
  | "reload"
  | "revert"
  | "reset"
  | "convert"
  | "write"
  | "closing"
  /** A save recorded in a diary session (#616): kept, like a named version. */
  | "diary";

export interface Checkpoint {
  id: string;
  /** Seconds since the epoch. */
  at: number;
  reason: CheckpointReason;
  name: string | null;
  /** Whether the code built when it was kept; null when not known. */
  built: boolean | null;
  size: number;
  detail?: string | null;
  extras: string[];
  /** A diary session links to it (#616), so it is never removed automatically. */
  diary?: boolean;
  /** Lines added and removed since the checkpoint before it. */
  change?: { added: number; removed: number; first?: boolean };
}

/** What a reason means, as the Versions list says it. */
export function reasonLabel(c: Pick<Checkpoint, "reason" | "detail">): string {
  switch (c.reason) {
    case "editing":
      return "While editing";
    case "closing":
      return "Unsaved changes, when the model was closed";
    case "named":
      return "Saved version";
    case "diary":
      return "Saved, in your diary";
    case "save":
      return "Before save";
    case "graph":
      return c.detail ? `Before: ${c.detail}` : "Before a change from the graph";
    case "assistant":
      return "Before the assistant's change";
    case "restore":
      return "Before restoring a version";
    case "reload":
      return "Before reloading the file changed on disk";
    case "revert":
      return "Before reverting to a save";
    case "reset":
      return c.detail ? `Before: ${c.detail}` : "Before resetting to the original";
    case "convert":
      return c.detail ? `Before: ${c.detail}` : "Before converting the file";
    default:
      return c.detail ? `Before: ${c.detail}` : "Before the file was replaced";
  }
}

/** Why versions can't be used here: the shared hosted PsyNeuView (#722, owner decision 6). */
export const HOSTED_NOTE = "Versions aren't kept on the shared hosted PsyNeuView.";

interface CheckpointState extends CheckpointSettings {
  loaded: boolean;
  /** False on the shared hosted PsyNeuView: versions are off there, and never offered. */
  available: boolean;
  /** Where the store lives (Settings ▸ Open the versions folder). */
  folder: string;
  /** File ▸ Versions… */
  versionsOpen: boolean;
  /** The checkpoint to select when Versions opens (Show differences). */
  versionsSelect: string | null;
  /** File ▸ Save a version… */
  saveVersionOpen: boolean;
  /** The one-time question is showing. */
  consentOpen: boolean;
  /** Unsaved edits newer than the file, offered when the model opened. */
  recovery: { filePath: string; checkpoint: Checkpoint } | null;
  /** Bumped whenever a checkpoint is added or removed, so Versions re-reads. */
  revision: number;
  load: () => Promise<void>;
  update: (patch: Partial<CheckpointSettings>) => Promise<void>;
  openVersions: (select?: string | null) => void;
  closeVersions: () => void;
  setSaveVersionOpen: (open: boolean) => void;
  setConsentOpen: (open: boolean) => void;
  setRecovery: (r: CheckpointState["recovery"]) => void;
  bump: () => void;
}

async function readJson(resp: Response) {
  if (!resp.ok) {
    let detail = resp.statusText;
    try {
      detail = (await resp.json()).detail ?? detail;
    } catch {
      // keep the status text
    }
    throw new Error(String(detail));
  }
  return resp.json();
}

// Opening Settings loads again while the switch works: an old reply must not undo a click (#774).
const latest = latestChange();

export const useCheckpointsStore = create<CheckpointState>((set, get) => ({
  enabled: false,
  asked: false,
  minutes: CHECKPOINT_LIMITS.minutes[0],
  keep_all_hours: CHECKPOINT_LIMITS.keep_all_hours[0],
  keep_hourly_days: CHECKPOINT_LIMITS.keep_hourly_days[0],
  keep_daily_days: CHECKPOINT_LIMITS.keep_daily_days[0],
  max_mb: CHECKPOINT_LIMITS.max_mb[0],
  loaded: false,
  available: true,
  folder: "",
  versionsOpen: false,
  versionsSelect: null,
  saveVersionOpen: false,
  consentOpen: false,
  recovery: null,
  revision: 0,

  load: async () => {
    const current = latest.read();
    try {
      const data = await readJson(await fetch("/api/settings/checkpoints"));
      // Whether versions are kept here at all, and where, no change here alters.
      set({ available: data.available !== false, folder: data.folder ?? "" });
      if (current()) set({ ...pick(data), loaded: true });
    } catch {
      // Unknown means off: the default, and the safe side.
    }
  },

  update: async (patch) => {
    const before = pick(get());
    const change = latest.change();
    set(patch); // optimistic; put back if the backend refuses
    try {
      const data = await readJson(
        await fetch("/api/settings/checkpoints", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        }),
      );
      if (change.isLatest()) set({ ...pick(data), folder: data.folder ?? get().folder, loaded: true });
      for (const [k, v] of Object.entries(patch)) {
        if (k !== "asked") recordSettingChanged(`checkpoints-${k}`, v as boolean | number);
      }
    } catch (e) {
      change.done();
      if (change.isLatest()) {
        set(before);
        void get().load(); // a reply set aside meanwhile may have known better
      }
      throw e;
    } finally {
      change.done();
    }
  },

  openVersions: (select = null) => set({ versionsOpen: true, versionsSelect: select }),
  closeVersions: () => set({ versionsOpen: false, versionsSelect: null }),
  setSaveVersionOpen: (saveVersionOpen) => set({ saveVersionOpen }),
  setConsentOpen: (consentOpen) => set({ consentOpen }),
  setRecovery: (recovery) => set({ recovery }),
  bump: () => set((s) => ({ revision: s.revision + 1 })),
}));

function pick(d: Partial<CheckpointSettings>): CheckpointSettings {
  return {
    enabled: !!d.enabled,
    asked: !!d.asked,
    minutes: d.minutes ?? CHECKPOINT_LIMITS.minutes[0],
    keep_all_hours: d.keep_all_hours ?? CHECKPOINT_LIMITS.keep_all_hours[0],
    keep_hourly_days: d.keep_hourly_days ?? CHECKPOINT_LIMITS.keep_hourly_days[0],
    keep_daily_days: d.keep_daily_days ?? CHECKPOINT_LIMITS.keep_daily_days[0],
    max_mb: d.max_mb ?? CHECKPOINT_LIMITS.max_mb[0],
  };
}
