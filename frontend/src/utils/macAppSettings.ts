// Settings bridge to the macOS app (jonhanke-nam/PsyNeuView-MacApp#200).
//
// There is one Settings: this app's. Inside the Mac app, ⌘, opens it too, and
// the settings only the app can act on — which PsyNeuView install runs,
// auto-restart, launch at login, problem reports — appear in the sections
// they belong to (#1290). They're read and
// written through a WKScriptMessageHandlerWithReply named "pnvSettings", the
// same pattern as the pnvFile bridge (fileBridge.ts). In a browser there is
// no bridge, those parts aren't shown, and nothing else changes.
//
// Contract (the Mac app's half: Services/SettingsBridge.swift):
//   postMessage({ op: "get" })                         -> MacAppSettings
//   postMessage({ op: "set", key, value: boolean })    -> MacAppSettings
//     (key: autoRestart | launchAtLogin | developerMode | receiveReleaseCandidates)
//   postMessage({ op: "set", key: "reportSendWith" | "reportSendTo",
//                 value: string })                    -> MacAppSettings
//   postMessage({ op: "checkInstall",  choice, path? }) -> InstallVerdict
//   postMessage({ op: "switchInstall", choice, path? }) -> InstallVerdict
//   postMessage({ op: "installUpdate" })               -> MacAppSettings
//     (Install and restart: downloads the update if needed, then sends
//      "pnv:restart-to-update"; PsyNeuView-MacApp#130. Apps before it open
//      their own update window, or do nothing while a download runs.)
//   postMessage({ op: "cancelUpdateRestart" })         -> MacAppSettings
//   postMessage({ op: "retryUpdate" })                 -> MacAppSettings
//   postMessage({ op: "dismissUpdateFailure" })        -> MacAppSettings
//     (Cancel, Try again and OK on a download; PsyNeuView-MacApp#130)
//   postMessage({ op: "set", key: "autoInstallUpdates", value }) -> MacAppSettings
//   postMessage({ op: "set", key: "checkForUpdates", value }) -> MacAppSettings
//     (install updates automatically when you quit; PsyNeuView-MacApp#79)
//   postMessage({ op: "answerAutoInstallOffer", value }) -> MacAppSettings
//     (the one-time "Install updates automatically?" question; #79)
//   postMessage({ op: "installAndRelaunch" })          -> MacAppSettings
//     (Restart now: install the downloaded update and relaunch; #79)
//   postMessage({ op: "dismissJustUpdated" })          -> MacAppSettings
//     (hide "Updated to X" in every window; #79)
//   postMessage({ op: "set", key: "githubConnection", value }) -> MacAppSettings
//     (the app's copy of Connect to GitHub; the backend keeps it; #639)
//   postMessage({ op: "syncPnlSource" })               -> MacAppSettings
//     (the app re-reads the installed PsyNeuLink and makes its record match;
//      PsyNeuView-MacApp#9)
//   postMessage({ op: <MacAppAction> })               -> { op, started: true }
//     (PsyNeuView-MacApp#121: runs what the native menu item runs, after the
//      reply; the developer ones only in developer mode. The snapshot's
//      `actions` lists the ones this app answers.)
//   postMessage({ op: "versionReport" })               -> VersionReport
//     (the native About's text, for Copy versions, and its parts)
//   postMessage({ op: "startupTimesSummary" })         -> { summary: string | null }
//     ("Startup: usually 6.1 s on this Mac"; #118)
// A refused or malformed message rejects the Promise with the reason.
// The app sends window events: "pnv:mac-settings-changed" (detail:
// MacAppSettings) after any change, "pnv:open-settings" for ⌘,, and
// "pnv:app-update-ready" (detail: { version }) when an update has downloaded
// and installs when the app quits (#79), and "pnv:open-about" for the app's
// PsyNeuView ▸ About PsyNeuView (one home for About: Settings ▸ About; #729).
// The page sets `window.__pnvHandlesOpenAbout` so the app knows it does;
// an older page doesn't, and the app shows its native About instead.
// "pnv:app-update-check" (detail: UpdateCheckResult) says what a Check for
// Updates the person asked for found (#739, PsyNeuView-MacApp#120): the page's
// update notice shows it. The page sets `window.__pnvHandlesUpdateCheck`; an
// app whose page doesn't answers in its own window or a short alert instead.

// "pnv:app-update-progress" (detail: UpdateProgress) says where an update's
// download is (PsyNeuView-MacApp#130). The page sets
// `window.__pnvHandlesUpdateProgress`; for one that doesn't, the app says it
// in a short alert.

import { record, recordSettingChanged } from "./activityLog";

export interface MacAppInstall {
  /** One plain line: "PsyNeuView 0.5.14, included with this app", or the checkout. */
  running: string;
  choice: "bundled" | "checkout";
  checkoutPath: string | null;
  /** The version the app carries; null when this build has none. */
  includedVersion: string | null;
  /** Checkouts used before, most recent first. */
  recentCheckouts: string[];
  /** When the included version was released, an ISO time (#15); absent or null when unknown. */
  includedReleasedAt?: string | null;
}

/** The Mac app itself (#15); absent from app builds before it. */
export interface MacAppInfo {
  name: string;
  version: string | null;
  build: string | null;
  /** When this app was built, an ISO time; null for a build with no stamp. */
  builtAt: string | null;
}

export interface MacAppSettings {
  install: MacAppInstall;
  autoRestart: boolean;
  launchAtLogin: boolean;
  /** Developer mode's control is in Preferences; the app keeps the value. */
  developerMode: boolean;
  /**
   * How Report a Problem offers to send a saved report
   * (PsyNeuView-MacApp#202). Absent from app builds before it.
   */
  reportSendWith?: ReportSendWith;
  /** The address reports go to; empty means `reportSendToDefault`. */
  reportSendTo?: string;
  /** Who reports go to when "Send to" is empty. The app's, never written here. */
  reportSendToDefault?: string;
  /**
   * Whether an app update is waiting (PsyNeuView-MacApp#6). Absent from app
   * builds before it, which the page treats as "none waiting".
   */
  appUpdate?: MacAppUpdate;
  app?: MacAppInfo;
  /** Where a download is (PsyNeuView-MacApp#130). Absent from apps before it. */
  updateProgress?: UpdateProgress;
  /**
   * The app's record of where PsyNeuLink comes from (PsyNeuView-MacApp#9):
   * "github:<branch>", "pypi" or "local:<path>". It decides what a later
   * environment rebuild installs. Absent from app builds before it.
   */
  pnlRecord?: string;
  /**
   * Whether the app's update notice also offers release candidates
   * (Settings ▸ Developer ▸ Get release candidates). Absent from app builds
   * that can't, which hide the switch.
   */
  receiveReleaseCandidates?: boolean;
  /**
   * Install updates automatically when you quit (PsyNeuView-MacApp#79):
   * Sparkle's own setting, off until the user says yes. Absent from apps that
   * can't update themselves or are from before it; the switch is then hidden.
   */
  autoInstallUpdates?: boolean;
  /**
   * Check for updates automatically (PsyNeuView-MacApp#83): the app's own
   * launch and hourly checks, on by default. Off, nothing checks on its own;
   * the app menu's Check for App Updates… still works. Absent from apps that
   * can't update themselves or are from before it; the switch is then hidden.
   */
  checkForUpdates?: boolean;
  /**
   * The app's copy of Settings ▸ General ▸ GitHub ▸ Connect to GitHub
   * (PsyNeuView#639); the page owns the setting. Absent from apps before it.
   */
  githubConnection?: boolean;
  /** Ask, once, whether to install updates automatically (#79). */
  autoInstallOffer?: boolean;
  /** When the app last checked for an update, an ISO time, or null (#79). */
  lastUpdateCheck?: string | null;
  /** This launch updated the app to this version (#79), until dismissed. */
  justUpdated?: { version: string; releaseNotesURL?: string | null } | null;
  /**
   * The native menu items this app can run for the page (PsyNeuView-MacApp#121).
   * Absent from apps before it, which the page treats as none: a control
   * whose action the app doesn't answer isn't shown.
   */
  actions?: MacAppAction[];
}

/** Native menu items the page can ask the app to run (PsyNeuView-MacApp#121). */
export type MacAppAction =
  | "checkNow"
  | "restartPsyNeuView"
  | "openLogs"
  | "startReport"
  | "runSetupWizard"
  // Developer mode only, like their menu items:
  | "switchBranch"
  | "pullCheckout"
  | "runSelfCheck"
  | "openAPIDocs"
  | "copyBackendURL"
  | "revealRepo"
  | "openRepoInEditor"
  | "copyDiagnostics";

/** The ones the app runs only in developer mode, as their menu items are shown. */
export const DEVELOPER_ONLY_ACTIONS: readonly MacAppAction[] = [
  "switchBranch",
  "pullCheckout",
  "runSelfCheck",
  "openAPIDocs",
  "copyBackendURL",
  "revealRepo",
  "openRepoInEditor",
  "copyDiagnostics",
];

/** What each one is called in the app's menus, for the activity log. */
export const MAC_ACTION_NAMES: Record<MacAppAction, string> = {
  checkNow: "Check for App Updates…",
  restartPsyNeuView: "Restart PsyNeuView",
  openLogs: "View Logs",
  startReport: "Report a Problem…",
  runSetupWizard: "Setup Wizard…",
  switchBranch: "Switch Branch…",
  pullCheckout: "Update PsyNeuView checkout…",
  runSelfCheck: "Run Self-Check…",
  openAPIDocs: "Open API Docs",
  copyBackendURL: "Copy Backend URL",
  revealRepo: "Reveal Repo in Finder",
  openRepoInEditor: "Open Repo in Editor",
  copyDiagnostics: "Copy Diagnostics",
};

/** Whether the app answers `action` (false in a browser, or from an older app). */
export function macAppCan(settings: Pick<MacAppSettings, "actions"> | null | undefined, action: MacAppAction): boolean {
  return Array.isArray(settings?.actions) && settings!.actions!.includes(action);
}

/** The native About's text and its parts (PsyNeuView-MacApp#121). */
export interface VersionReport {
  text: string;
  lines: string[];
  details?: {
    /** The test app's bundle id; null for the real app. */
    testBuild: string | null;
    buildCommit: string | null;
    otherPsyNeuLinkSources: string[];
    /** Where the app runs from, home shown as ~. */
    runningFrom: string | null;
    /** Where its data is, home shown as ~. */
    dataFolder: string | null;
    /** Its settings domain (the bundle id). */
    settingsDomain?: string;
  };
}

export interface MacAppUpdate {
  available: boolean;
  /** The waiting version, as people read it; present when available. */
  version?: string;
  releaseNotesURL?: string | null;
  /** When it was released, an ISO time (#15); null or absent when unknown. */
  releasedAt?: string | null;
  /** True when the waiting version is a release candidate, a test version. */
  candidate?: boolean;
  /** Downloaded, and installs when the app quits (PsyNeuView-MacApp#79). */
  readyToInstall?: boolean;
}

/** Where an app update's download is (PsyNeuView-MacApp#130). */
export interface UpdateProgress {
  state: "idle" | "checking" | "downloading" | "preparing" | "failed";
  version: string | null;
  /** Null when the app can't tell: the page then shows no number. */
  percent: number | null;
  slow: boolean;
  minutesLeft: number | null;
  /** Nothing has arrived for a while. */
  stalled: boolean;
  /** Install and restart was clicked: it restarts once downloaded. */
  restartWhenReady: boolean;
  /** Why it failed, in plain words. */
  message: string | null;
  /** PsyNeuView quit during the last download, so this one starts over. */
  startedOver: boolean;
}

export type ReportSendWith = "ask" | "mail" | "outlook" | "gmail";

export type MacAppSwitchKey =
  | "autoRestart"
  | "launchAtLogin"
  | "receiveReleaseCandidates"
  | "autoInstallUpdates"
  | "checkForUpdates";

export interface InstallChoice {
  choice: "bundled" | "checkout";
  path?: string;
}

export interface InstallVerdict {
  decision: "nothingToDo" | "useBundled" | "useCheckout" | "refuse";
  message: string;
  path?: string;
}

export const MAC_SETTINGS_CHANGED = "pnv:mac-settings-changed";
export const OPEN_SETTINGS = "pnv:open-settings";
export const APP_UPDATE_READY = "pnv:app-update-ready";
export const OPEN_ABOUT = "pnv:open-about";
export const APP_UPDATE_CHECK = "pnv:app-update-check";
export const APP_UPDATE_PROGRESS = "pnv:app-update-progress";

/**
 * What a Check for Updates found (#739). "checking" first, then one of the
 * others; a found update that downloads sends "found" again once it is ready.
 */
export type UpdateCheckResult =
  | { state: "checking"; running?: string }
  | { state: "upToDate"; running?: string }
  | { state: "found"; running?: string; version: string; readyToInstall?: boolean; message?: string }
  | { state: "error"; running?: string; message: string; opensSettings?: boolean };

/** A well-formed result from the app, or null. */
export function parseUpdateCheckResult(detail: unknown): UpdateCheckResult | null {
  const d = detail as any;
  if (!d || typeof d !== "object") return null;
  const running = typeof d.running === "string" && d.running ? d.running : undefined;
  switch (d.state) {
    case "checking":
    case "upToDate":
      return { state: d.state, running };
    case "found":
      if (typeof d.version !== "string") return null;
      return {
        state: "found",
        running,
        version: d.version,
        readyToInstall: d.readyToInstall === true,
        message: typeof d.message === "string" && d.message ? d.message : undefined,
      };
    case "error":
      return {
        state: "error",
        running,
        message: typeof d.message === "string" && d.message ? d.message : "The update check didn't finish.",
        opensSettings: d.opensSettings === true,
      };
    default:
      return null;
  }
}

const bridge = () => (window as any).webkit?.messageHandlers?.pnvSettings;

/** True only inside the Mac app (a build that has the settings bridge). */
export const hasSettingsBridge = (): boolean => typeof window !== "undefined" && !!bridge();

async function post<T>(body: Record<string, unknown>): Promise<T> {
  const h = bridge();
  if (!h) throw new Error("Not running in the Mac app");
  return (await h.postMessage(body)) as T;
}

export const getMacAppSettings = () => post<MacAppSettings>({ op: "get" });

const MAC_SETTING_IDS: Record<MacAppSwitchKey, string> = {
  autoRestart: "mac-auto-restart",
  launchAtLogin: "mac-launch-at-login",
  receiveReleaseCandidates: "mac-release-candidates",
  autoInstallUpdates: "mac-auto-install-updates",
  checkForUpdates: "mac-check-for-updates",
};

export const setMacAppSetting = (key: MacAppSwitchKey | "developerMode", value: boolean) => {
  // Developer mode is recorded by its one control (uiStore); the app's copy
  // follows it. The two switches of the app's own are recorded here (#1287).
  if (key !== "developerMode") recordSettingChanged(MAC_SETTING_IDS[key], value);
  return post<MacAppSettings>({ op: "set", key, value });
};

export const setMacAppReportSetting = (
  key: "reportSendWith" | "reportSendTo",
  value: string,
) => {
  // The address reports go to is personal: recorded as changed, never what to.
  if (key === "reportSendWith") recordSettingChanged("mac-report-send-with", value);
  else recordSettingChanged("mac-report-send-to");
  return post<MacAppSettings>({ op: "set", key, value });
};

/**
 * Tell the app whether PsyNeuView may contact GitHub (#639). The backend keeps
 * the setting (Settings ▸ General ▸ GitHub); the app keeps a copy because it
 * acts on it before the page loads (its update checks, a checkout's pull).
 * A no-op in a browser, and harmless with an app from before the key: the
 * rejection is swallowed.
 */
export const tellMacAppGitHubConnection = async (on: boolean): Promise<void> => {
  if (!hasSettingsBridge()) return;
  try {
    await post<MacAppSettings>({ op: "set", key: "githubConnection", value: on });
  } catch {
    // An app from before #639 doesn't know the key.
  }
};

/**
 * Ask the app to re-read the installed PsyNeuLink and bring its record in
 * step (PsyNeuView-MacApp#9). A no-op without the bridge (a browser), and
 * harmless with an app that doesn't know the op: the rejection is swallowed.
 */
export const syncMacAppPnlSource = async (): Promise<MacAppSettings | null> => {
  if (!hasSettingsBridge()) return null;
  try {
    return await post<MacAppSettings>({ op: "syncPnlSource" });
  } catch {
    return null;
  }
};

/** Install and restart: download the update if needed, then restart (PsyNeuView-MacApp#130). */
export const installMacAppUpdate = () => {
  record("menu", "Mac app: install the waiting update");
  return post<MacAppSettings>({ op: "installUpdate" });
};

/** The one-time "Install updates automatically?" answer (PsyNeuView-MacApp#79). */
export const answerAutoInstallOffer = (yes: boolean) => {
  recordSettingChanged("mac-auto-install-updates", yes);
  return post<MacAppSettings>({ op: "answerAutoInstallOffer", value: yes });
};

/** Restart now: install the downloaded update and relaunch (#79). */
export const installAndRelaunch = () => {
  record("menu", "Mac app: install the ready update and restart");
  return post<MacAppSettings>({ op: "installAndRelaunch" });
};

/** Take back Install and restart while the update downloads (PsyNeuView-MacApp#130). */
export const cancelUpdateRestart = () => {
  record("menu", "Mac app: cancel the restart to update");
  return post<MacAppSettings>({ op: "cancelUpdateRestart" });
};

/** Try a failed download again (PsyNeuView-MacApp#130). */
export const retryUpdate = () => {
  record("menu", "Mac app: try the update again");
  return post<MacAppSettings>({ op: "retryUpdate" });
};

/** The failure was read; the app stops reporting it (PsyNeuView-MacApp#130). */
export const dismissUpdateFailure = () => post<MacAppSettings>({ op: "dismissUpdateFailure" });

/**
 * Call `listener` as an update's download moves, and mark the page as showing
 * it, so the app doesn't say it in an alert (PsyNeuView-MacApp#130).
 */
export function onUpdateProgress(listener: (p: UpdateProgress) => void): () => void {
  const w = window as any;
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (typeof detail?.state === "string") listener(detail as UpdateProgress);
  };
  window.addEventListener(APP_UPDATE_PROGRESS, handler);
  w.__pnvHandlesUpdateProgress = true;
  return () => {
    window.removeEventListener(APP_UPDATE_PROGRESS, handler);
    w.__pnvHandlesUpdateProgress = false;
  };
}

/** Hide "Updated to X" in every window (#79). Harmless with an older app. */
export const dismissJustUpdated = () => post<MacAppSettings>({ op: "dismissJustUpdated" }).catch(() => null);

/** Call `listener` with the version when an update is ready to install on quit (#79). */
export function onAppUpdateReady(listener: (version: string) => void): () => void {
  const handler = (e: Event) => {
    const version = (e as CustomEvent).detail?.version;
    if (typeof version === "string" && version) listener(version);
  };
  window.addEventListener(APP_UPDATE_READY, handler);
  return () => window.removeEventListener(APP_UPDATE_READY, handler);
}

export const checkInstall = (c: InstallChoice) => post<InstallVerdict>({ op: "checkInstall", ...c });

export const switchInstall = async (c: InstallChoice) => {
  record("psyneulink", `Mac app: switch which PsyNeuView runs to ${c.choice}${c.path ? ` at ${c.path}` : ""}`, { ...c });
  const verdict = await post<InstallVerdict>({ op: "switchInstall", ...c });
  record("psyneulink", `Mac app: ${verdict.decision} — ${verdict.message}`, { decision: verdict.decision });
  return verdict;
};

/**
 * Run a native menu item (PsyNeuView-MacApp#121). Rejects with the app's
 * reason when it can't run now ("The PsyNeuView server isn't running.").
 */
export const runMacAppAction = async (action: MacAppAction): Promise<void> => {
  record("menu", `Mac app: ${MAC_ACTION_NAMES[action]}`);
  await post<{ op: string; started: boolean }>({ op: action });
};

/** The native About's text, for Copy versions (PsyNeuView-MacApp#121). */
export const getMacAppVersionReport = () => post<VersionReport>({ op: "versionReport" });

/** "Startup: usually 6.1 s on this Mac", or null before any start (#118). */
export const getMacAppStartupSummary = async (): Promise<string | null> => {
  const r = await post<{ summary: string | null }>({ op: "startupTimesSummary" });
  return typeof r?.summary === "string" ? r.summary : null;
};

/** Call `listener` with the new values whenever the app reports a change. */
export function onMacAppSettingsChanged(listener: (s: MacAppSettings) => void): () => void {
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail && typeof detail === "object") listener(detail as MacAppSettings);
  };
  window.addEventListener(MAC_SETTINGS_CHANGED, handler);
  return () => window.removeEventListener(MAC_SETTINGS_CHANGED, handler);
}

/**
 * Call `open` when the Mac app asks for Settings (⌘,).
 *
 * The app sets `window.__pnvOpenSettingsRequested` as well as sending the
 * event, so a request made before this listener existed — the page was still
 * starting — is picked up here instead of lost. Listener first, then the flag:
 * a request can't fall between the two.
 */
export function onOpenSettingsRequest(open: () => void): () => void {
  const w = window as any;
  const handle = () => {
    if (!w.__pnvOpenSettingsRequested) return;
    w.__pnvOpenSettingsRequested = false;
    open();
  };
  window.addEventListener(OPEN_SETTINGS, handle);
  handle();
  return () => window.removeEventListener(OPEN_SETTINGS, handle);
}

/**
 * Call `open` when the Mac app's About PsyNeuView asks for Settings ▸ About
 * (#729): one home for About. Delivered like ⌘, (`onOpenSettingsRequest`),
 * and marks the page as handling it, so the app shows its native About
 * only for a page that doesn't.
 */
export function onOpenAboutRequest(open: () => void): () => void {
  const w = window as any;
  const handle = () => {
    if (!w.__pnvOpenAboutRequested) return;
    w.__pnvOpenAboutRequested = false;
    open();
  };
  window.addEventListener(OPEN_ABOUT, handle);
  w.__pnvHandlesOpenAbout = true;
  handle();
  return () => {
    window.removeEventListener(OPEN_ABOUT, handle);
    w.__pnvHandlesOpenAbout = false;
  };
}

/**
 * Call `listener` with each Check for Updates result the app sends (#739),
 * and mark the page as showing them, so the app stops answering in its own
 * alert. A result sent before this listener existed (the page was still
 * starting) is kept in `window.__pnvUpdateCheck` and picked up here.
 */
export function onUpdateCheckResult(listener: (r: UpdateCheckResult) => void): () => void {
  const w = window as any;
  const handler = (e: Event) => {
    w.__pnvUpdateCheck = null;
    const r = parseUpdateCheckResult((e as CustomEvent).detail);
    if (r) listener(r);
  };
  window.addEventListener(APP_UPDATE_CHECK, handler);
  w.__pnvHandlesUpdateCheck = true;
  const pending = parseUpdateCheckResult(w.__pnvUpdateCheck);
  w.__pnvUpdateCheck = null;
  if (pending) listener(pending);
  return () => {
    window.removeEventListener(APP_UPDATE_CHECK, handler);
    w.__pnvHandlesUpdateCheck = false;
  };
}

/**
 * Keep developer mode in step with the Mac app, inside it.
 *
 * Developer mode has one control, Settings ▸ Developer. Inside the Mac app
 * the app keeps the value: the page's own storage starts empty on every
 * launch there (the app serves it from a new port each time, so a new origin),
 * and the app needs the value before the page loads. So the page adopts the
 * app's value when it starts and tells the app when the toggle changes.
 */
export function syncDeveloperModeWithMacApp(store: {
  get: () => boolean;
  set: (on: boolean) => void;
  subscribe: (listener: (on: boolean) => void) => () => void;
}): () => void {
  if (!hasSettingsBridge()) return () => {};
  let known: boolean | null = null;
  const adopt = (on: boolean) => {
    known = on;
    if (store.get() !== on) store.set(on);
  };
  const unsubscribeStore = store.subscribe((on) => {
    if (on === known) return;
    known = on;
    setMacAppSetting("developerMode", on).catch(() => {});
  });
  const unsubscribeApp = onMacAppSettingsChanged((s) => adopt(!!s.developerMode));
  getMacAppSettings()
    .then((s) => adopt(!!s.developerMode))
    .catch(() => {});
  return () => {
    unsubscribeStore();
    unsubscribeApp();
  };
}
