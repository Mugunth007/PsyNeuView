/**
 * Settings ▸ General ▸ GitHub ▸ Connect to GitHub (#639).
 *
 * The backend keeps the setting and enforces it: with it off, nothing
 * PsyNeuView does reaches GitHub (docs/github-connection.md). The page loads
 * it at the start and each time Settings shows it, so each GitHub feature can
 * say it is off before anything is tried, and hands it to the Mac app, which
 * acts on it before the page loads.
 */

import { create } from "zustand";
import { recordSettingChanged } from "@/utils/activityLog";
import { latestChange } from "@/utils/latestChange";
import { tellMacAppGitHubConnection } from "@/utils/macAppSettings";

/** What every GitHub feature says while it is off; the backend's words. */
export const GITHUB_OFF_MESSAGE =
  "GitHub is turned off. To use it, turn on Settings ▸ General ▸ GitHub ▸ Connect to GitHub.";

/** The `reason` an API error carries when GitHub is off. */
export const GITHUB_OFF_REASON = "github_off";

interface GitHubState {
  /** On until the backend says otherwise: the default, and what an older backend means. */
  enabled: boolean;
  loaded: boolean;
  load: () => Promise<void>;
  update: (enabled: boolean) => Promise<void>;
}

// Opening Settings loads again while the switch works: an old reply must not undo a click (#774).
const latest = latestChange();

export const useGitHubStore = create<GitHubState>((set, get) => ({
  enabled: true,
  loaded: false,

  load: async () => {
    const current = latest.read();
    try {
      const resp = await fetch("/api/settings/github");
      if (!resp.ok) return;
      const data = (await resp.json()) as { enabled?: boolean };
      if (!current()) return;
      const enabled = data.enabled !== false;
      set({ enabled, loaded: true });
      void tellMacAppGitHubConnection(enabled);
    } catch {
      // Unknown: the features ask the backend, which refuses when it is off.
    }
  },

  update: async (enabled) => {
    const before = get().enabled;
    const change = latest.change();
    set({ enabled });
    try {
      const resp = await fetch("/api/settings/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (!resp.ok) throw new Error(resp.statusText || `HTTP ${resp.status}`);
      const data = (await resp.json()) as { enabled: boolean };
      recordSettingChanged("github-connection", data.enabled);
      if (!change.isLatest()) return; // the newer change's reply says
      set({ enabled: data.enabled, loaded: true });
      void tellMacAppGitHubConnection(data.enabled);
    } catch (e) {
      change.done();
      if (change.isLatest()) {
        set({ enabled: before });
        void get().load(); // a reply set aside meanwhile may have known better
      }
      throw e;
    } finally {
      change.done();
    }
  },
}));

/** Whether an API error body says GitHub is off. */
export function isGitHubOff(detail: unknown): boolean {
  return !!detail && typeof detail === "object" && (detail as { reason?: unknown }).reason === GITHUB_OFF_REASON;
}

let loadAsked = false;

/** Whether GitHub is on, loading the setting the first time it is asked. */
export function useGitHubEnabled(): boolean {
  const enabled = useGitHubStore((s) => s.enabled);
  if (!loadAsked) {
    loadAsked = true;
    void useGitHubStore.getState().load();
  }
  return enabled;
}
