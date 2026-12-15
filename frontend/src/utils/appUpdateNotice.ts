// When to say an app update is waiting (PsyNeuView-MacApp#6).
//
// Inside the Mac app, a small notice in the toolbar says a newer version is
// ready, with Install… opening the app's own update window. "Later" hides it
// for that version for a day; a newer version shows again at once. In a
// browser there is no app and no notice.

import type { MacAppInfo, MacAppSettings, MacAppUpdate, UpdateCheckResult, UpdateProgress } from "./macAppSettings";
import { ago } from "./runningFrom";

export const UPDATE_NOTICE_DISMISS_KEY = "psyneuview.appUpdate.dismissed";
export const UPDATE_NOTICE_SNOOZE_MS = 24 * 60 * 60 * 1000;

export interface Dismissal {
  version: string;
  /** When "Later" was pressed, in ms since the epoch. */
  at: number;
}

/** Show the notice? Only for a waiting update not put off within the last day. */
export function shouldShowUpdateNotice(
  update: MacAppUpdate | null | undefined,
  dismissal: Dismissal | null,
  now: number,
): boolean {
  if (!update?.available || !update.version) return false;
  if (dismissal && dismissal.version === update.version && now - dismissal.at < UPDATE_NOTICE_SNOOZE_MS) {
    return false;
  }
  return true;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadDismissal(s: Pick<Storage, "getItem"> | null = storage()): Dismissal | null {
  try {
    const raw = s?.getItem(UPDATE_NOTICE_DISMISS_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    return typeof d?.version === "string" && typeof d?.at === "number" ? d : null;
  } catch {
    return null;
  }
}

export function saveDismissal(
  version: string,
  now: number,
  s: Pick<Storage, "setItem"> | null = storage(),
): Dismissal {
  const d = { version, at: now };
  try {
    s?.setItem(UPDATE_NOTICE_DISMISS_KEY, JSON.stringify(d));
  } catch {
    // Storage blocked: "Later" lasts until the page reloads. Nothing else to do.
  }
  return d;
}

/**
 * What the toolbar notice says (PsyNeuView-MacApp#79): an update that has
 * downloaded and installs on quit ("ready"), one that is there to install
 * ("available"), or, after a restart, what the app updated to ("updated"),
 * so nobody wonders why something changed. Never a silent change.
 */
export type NoticeKind = "ready" | "available" | "updated";

export function noticeKind(
  update: MacAppUpdate | null | undefined,
  justUpdated: MacAppSettings["justUpdated"],
  dismissal: Dismissal | null,
  now: number,
): NoticeKind | null {
  if (shouldShowUpdateNotice(update, dismissal, now)) return update!.readyToInstall ? "ready" : "available";
  if (justUpdated?.version) return "updated";
  return null;
}

/** "PsyNeuView 0.6.15 is ready. It installs when you quit." */
export function readyNoticeText(update: MacAppUpdate): string {
  const what = update.candidate ? `${update.version} (release candidate)` : update.version;
  return `PsyNeuView ${what} is ready. It installs when you quit.`;
}

/**
 * The ready notice's button (PsyNeuView-MacApp#120): "Restart to update to
 * 0.6.21-rc3", naming the version that installs, which the app keeps as the
 * newest (a newer release replaces a downloaded older one). Restarts only
 * when clicked.
 */
export function restartLabel(update: MacAppUpdate): string {
  return update.version ? `Restart to update to ${update.version}` : "Restart to update";
}

/** "Updated to 0.6.15." */
export function updatedNoticeText(version: string): string {
  return `Updated to ${version}.`;
}

/** The one-time question (#79), word for word. */
export const AUTO_INSTALL_QUESTION = "Install PsyNeuView updates automatically when you quit?";
export const AUTO_INSTALL_QUESTION_HINT = "You can change this any time in Settings ▸ General ▸ Updates.";

/** About's "Last checked for updates" (#79), or null when the app doesn't say. */
export function lastCheckLine(settings: Pick<MacAppSettings, "lastUpdateCheck"> | null | undefined, now: Date = new Date()): string | null {
  if (!settings || settings.lastUpdateCheck === undefined) return null;
  return datePhrase(settings.lastUpdateCheck, now) ?? "Not yet";
}

/**
 * The notice's words: "PsyNeuView 0.6.5 is available, released …", and for a
 * release candidate "PsyNeuView 0.6.5-rc1 (release candidate) is available",
 * so a person who asked for candidates knows they're getting a test version.
 */
export function updateNoticeText(update: MacAppUpdate, now: Date = new Date()): string {
  const released = releasedPhrase(update.releasedAt, now);
  const what = update.candidate ? `${update.version} (release candidate)` : update.version;
  return `PsyNeuView ${what} is available${released ? `, ${released}` : ""}`;
}

/**
 * "Oct 15, 2:33 PM (2 hours ago)" (#15), in the viewer's time zone, with the
 * year only when it isn't this year; null when the date is unknown.
 */
export function datePhrase(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const when = d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
  const since = ago(iso, now);
  return `${when}${since ? ` (${since})` : ""}`;
}

/** "released Oct 15, 2:33 PM (2 hours ago)", or null when the date is unknown. */
export function releasedPhrase(iso: string | null | undefined, now: Date = new Date()): string | null {
  const when = datePhrase(iso, now);
  return when ? `released ${when}` : null;
}

/**
 * Settings ▸ About's "Mac app" row (#15): "0.6.2, built Oct 15, 6:33 PM
 * (2 hours ago)", with the build number when it differs. Null for an app
 * from before #15, which says nothing about itself.
 */
export function macAppLine(app: MacAppInfo | null | undefined, now: Date = new Date()): string | null {
  if (!app?.version) return null;
  let line = app.version;
  if (app.build && app.build !== app.version) line += ` (build ${app.build})`;
  const built = datePhrase(app.builtAt, now);
  return built ? `${line}, built ${built}` : line;
}

/**
 * The PsyNeuView version, with when it was released (#15) when what runs is
 * the copy included with the Mac app and the app knows that copy's date.
 */
export function psyneuviewVersionLine(
  version: string,
  mac: Pick<MacAppSettings, "install"> | null | undefined,
  now: Date = new Date(),
): string {
  const install = mac?.install;
  if (install?.choice !== "bundled" || install.includedVersion !== version) return version;
  const released = releasedPhrase(install.includedReleasedAt, now);
  return released ? `${version}, ${released}` : version;
}

// ── A download under way (PsyNeuView-MacApp#130) ────────────────────────────
// "Downloading 0.6.22… 40%", then Restart to update to 0.6.22. Install and
// restart clicked meanwhile is remembered: "PsyNeuView will restart when
// 0.6.22 has downloaded", with Cancel. Slow, stuck and failed say so.

/** What a button or menu item does about an update. */
export type UpdateStep = "restart" | "install" | "restartWhenReady" | "cancelRestart" | "retry" | "dismiss";

const named = (p: UpdateProgress) => p.version ?? "the update";

/** What the notice and Settings say about a download; null when there is none. */
export function progressText(p: UpdateProgress | null): string | null {
  if (!p || p.state === "idle") return null;
  if (p.state === "failed") return p.message ?? "The update didn't download.";
  if (p.state === "checking") return "Getting the update…";
  if (p.state === "preparing") {
    return p.restartWhenReady ? `Preparing ${named(p)}. PsyNeuView will restart when it's ready.` : `Preparing ${named(p)}…`;
  }
  const how = p.percent == null ? "" : `${p.percent}%`;
  const trouble = p.stalled
    ? " Nothing is arriving; still trying."
    : p.slow && p.minutesLeft !== null
      ? ` Slow connection: about ${p.minutesLeft} min left.`
      : "";
  if (p.restartWhenReady) {
    return `PsyNeuView will restart when ${named(p)} has downloaded${how ? ` (${how})` : ""}.${trouble}`;
  }
  const head = `Downloading ${named(p)}…${how ? ` ${how}` : ""}`;
  return trouble ? `${head}${how ? "." : ""}${trouble}` : head;
}

/** The notice's tooltip for a download: what happens next. */
export function progressTip(p: UpdateProgress, autoInstall: boolean): string {
  const next =
    p.state === "failed"
      ? (p.message ?? "")
      : p.restartWhenReady
        ? "You'll be asked about unsaved changes before it restarts."
        : autoInstall
          ? "It installs when you quit, or restart to update as soon as it's ready."
          : "";
  return p.startedOver && p.state === "downloading"
    ? `PsyNeuView quit before the last download finished, so it starts over. ${next}`.trim()
    : next;
}

/** A download's buttons, the main one first. */
export function progressSteps(p: UpdateProgress | null): { step: UpdateStep; label: string; tip: string }[] {
  if (!p || p.state === "idle") return [];
  if (p.state === "failed") {
    return [
      { step: "retry", label: "Try again", tip: "Download the update again" },
      { step: "dismiss", label: "OK", tip: "Hide this" },
    ];
  }
  if (p.restartWhenReady) {
    return [{ step: "cancelRestart", label: "Cancel", tip: "Don't restart when the update has downloaded" }];
  }
  return [{ step: "restartWhenReady", label: "Restart when ready", tip: `Restart as soon as ${named(p)} has downloaded` }];
}

/**
 * Whether the download takes the notice's place. Later, for this version,
 * hides a download that goes on by itself, not one the person is waiting for.
 */
export function showsProgress(p: UpdateProgress | null, dismissal: Dismissal | null, now: number): boolean {
  if (!p || p.state === "idle") return false;
  if (p.restartWhenReady) return true;
  return shouldShowUpdateNotice({ available: true, version: named(p) }, dismissal, now);
}

/** The one thing the PsyNeuView menu offers about an update, as the Mac app's own menu does; null for none. */
export function updateMenuItem(
  p: UpdateProgress | null,
  update: MacAppUpdate | null | undefined,
): { step: UpdateStep; label: string } | null {
  const version = p?.version ?? update?.version ?? "the update";
  const done = p?.percent == null ? "" : ` (${p.percent}% downloaded)`;
  if (p && p.state !== "idle") {
    if (p.state === "failed") return { step: "retry", label: `Try again to download ${version}` };
    return p.restartWhenReady
      ? { step: "cancelRestart", label: `Cancel the restart to update to ${version}${done}` }
      : { step: "restartWhenReady", label: `Restart when ${version} has downloaded${done}` };
  }
  if (!update?.available || !update.version) return null;
  return update.readyToInstall
    ? { step: "restart", label: restartLabel(update) }
    : { step: "install", label: `Install ${update.version} and restart` };
}

/** After Install and restart in an app from before #130, which answers nothing while it downloads. */
export const olderAppText = (version: string): string =>
  `PsyNeuView ${version} is still downloading. Restart to update appears here when it's ready.`;

// ── Check for Updates' result (#739, PsyNeuView-MacApp#120) ─────────────────
// PsyNeuView ▸ Check for Updates… and Settings ▸ Updates ▸ Check now answer in
// the update notice, not in the app's own window: "Checking…", "You're up to
// date (0.6.21-rc4)", "Found 0.6.21-rc6:" with Restart to update to
// 0.6.21-rc6, or what went wrong, in plain words.

/** How long "Checking…" may wait for the app's answer before saying it got none. */
export const CHECK_TIMEOUT_MS = 60_000;
/** How long "You're up to date" stays before it goes away by itself. */
export const UP_TO_DATE_SHOWN_MS = 10_000;
export const NO_ANSWER_MESSAGE =
  "PsyNeuView didn't hear back from the update check. Try again in a few minutes.";

/** What the update notice says for a check's result. `autoInstall`: the app downloads what it finds. */
export function checkResultText(r: UpdateCheckResult, autoInstall: boolean): string {
  switch (r.state) {
    case "checking":
      return "Checking…";
    case "upToDate":
      return r.running ? `You're up to date (${r.running})` : "You're up to date";
    case "found":
      if (r.readyToInstall) return `Found ${r.version}:`;
      return autoInstall ? `Found ${r.version}: downloading…` : `Found ${r.version}:`;
    case "error":
      return r.message;
  }
}

/** The notice's tooltip for a result: the app's fuller words, when it has them. */
export function checkResultTip(r: UpdateCheckResult): string | undefined {
  switch (r.state) {
    case "checking":
      return "Looking for a new version of the PsyNeuView app";
    case "upToDate":
      return "No newer version of the app is out";
    case "found":
      return r.message;
    case "error":
      return r.message;
  }
}

/** The button a found update offers: Restart to update to X once it has downloaded, Install otherwise. */
export function checkResultAction(r: UpdateCheckResult, autoInstall: boolean): "restart" | "install" | "settings" | null {
  if (r.state === "found") {
    if (r.readyToInstall) return "restart";
    return autoInstall ? null : "install";
  }
  if (r.state === "error" && r.opensSettings) return "settings";
  return null;
}

/** The same result as a full sentence, for Settings ▸ Updates under Check now. */
export function checkResultSentence(r: UpdateCheckResult, autoInstall: boolean): string {
  switch (r.state) {
    case "checking":
      return "Checking…";
    case "upToDate":
      return r.running ? `You're up to date (${r.running}).` : "You're up to date.";
    case "found":
      if (r.message) return r.message;
      if (r.readyToInstall) return `Found ${r.version}. Restart to update to ${r.version} from the update notice.`;
      return autoInstall
        ? `Found ${r.version}. It's downloading; the update notice offers a restart when it's ready.`
        : `Found ${r.version}. Install it from the update notice.`;
    case "error":
      return r.message;
  }
}
