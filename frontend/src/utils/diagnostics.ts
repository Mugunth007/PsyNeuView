/**
 * Diagnostics: a snapshot of the page's state, with the activity log since
 * launch. (#1287; the Mac app's half is PsyNeuView-MacApp#208)
 *
 * One function, `window.__pnvDiagnostics`, returns both, so Report a Problem
 * in the Mac app can attach them, and Settings ▸ About can download the same
 * object in a browser. The contract is written down in
 * docs/settings-and-mac-app.md; `version` goes up when the shape changes in a
 * way an older reader could misread.
 *
 * Everything is read live from the stores when the function is called, so it
 * is always current. The server's part (`/api/settings/info`) is fetched
 * fresh with a short timeout, and when that fails the rest is still returned
 * with `{error}` in its place: diagnostics must work precisely when things
 * are going wrong.
 *
 * Scope: only PsyNeuView, PsyNeuLink, their installs, settings and the system
 * they run on. No model source or file contents, no other files, nothing
 * personally identifiable — the home folder is `~`, the GitHub sign-in's user
 * name is left out, and tokens never appear (utils/activityLog.ts has the
 * rules; the whole snapshot goes through them).
 */

import type { ErrorDetails } from "./errorDetails";
import { useCatalogStore } from "@/stores/catalogStore";
import { useEditLockStore } from "@/stores/editLockStore";
import { useGraphPointerStore } from "@/stores/graphPointerStore";
import { useReduceMotionStore } from "@/stores/reduceMotionStore";
import { useGraphSettings } from "@/stores/graphSettingsStore";
import { useLayoutStore } from "@/stores/layoutStore";
import { useModelStore } from "@/stores/modelStore";
import { getCollapsedSections, getSectionOrder, getShownDevSections } from "@/stores/openMenuOrder";
import { usePaletteStore } from "@/stores/paletteStore";
import { isProtected, usePnlSourceStore } from "@/stores/pnlSourceStore";
import { useTourStore } from "@/stores/tourStore";
import { useUIStore } from "@/stores/uiStore";
import { loadOverrides } from "@/shortcuts/storage";
import type { SettingsInfo } from "@/components/common/settings/types";
import { ACTION_LOGGING_OFF_NOTE, actionLoggingOn, activityEntries, record, scrub, type ActivityEntry } from "./activityLog";
import { fetchSavedActivity, installActivitySaver, type SavedActivity } from "./activitySaver";
import { installClickLogging } from "./clickLog";
import { timelineFrom, type TimelineLine } from "./timeline";
import { waitEntries, waitsInProgress } from "./waitLog";
import { pnlSourceName } from "./pnlSources";
import { exportAndTell } from "./exportAndTell";
import { fetchRunning, isDevServer, pageBuild, runningDiagnostics, sameCommit, type PageBuild, type RunningInfo } from "./runningFrom";

export const DIAGNOSTICS_VERSION = 1;

export type ModelKind = "yours" | "library" | "example" | "reference" | "demo" | "other";

export interface ModelOrigin {
  /** The Open menu section it came from: `myModels`, `library`, `examples`, `references`, `demos`, `catalog:<id>`. */
  section: string | null;
  kind: ModelKind;
  /** The catalog's name, for a model from My Project Folder or one of your catalogs. */
  catalog: string | null;
}

export interface DiagnosticsState {
  app: {
    /** The server's PsyNeuView version and commit. */
    psyneuviewVersion: string | null;
    buildCommit: string | null;
    /** This page's own build (#2): a page kept in a cache can be older than the server. */
    pageVersion: string | null;
    pageCommit: string | null;
    /** Whether the page and the server are the same build; null when it can't be told. */
    pageMatchesServer: boolean | null;
    /** Said in a report when they differ. */
    versionWarning: string | null;
    deployment: string | null;
    /** What is running and from where, and this page's build against the server's (#1356). */
    running: ReturnType<typeof runningDiagnostics>;
  };
  model: {
    open: boolean;
    path: string | null;
    section: string | null;
    catalog: string | null;
    kind: ModelKind | null;
    unsavedChanges: boolean;
    viewOnlyLock: boolean;
    /** Which of the model's own rules makes it read only (#1346): "lock",
     *  "protected" or "protectedPermanently" (a line in the file); null when editable. */
    editRule: string | null;
    protectedByLocation: boolean;
    protectedReason: string | null;
  };
  ui: {
    developerMode: boolean;
    openMenu: { order: string[]; shownDevSections: string[]; collapsed: string[] };
    layout: {
      visiblePanes: string[];
      /** Settings ▸ Appearance ▸ Allow a blank screen (#215): explains an empty `visiblePanes`. */
      allowBlankScreen: boolean;
      activeBottomTab: string | null;
      settingsOpen: boolean;
      activeSettingsSection: string | null;
    };
    graph: {
      edgeStyle: string;
      pointer: string;
      pointerSize: string;
      direction: string;
      layoutStyle: string;
      view: "nested" | "flat" | "pytorch";
    };
    /** Settings ▸ Appearance ▸ Motion (#637): the choice, the system's request, and the result. */
    reduceMotion: { choice: string; systemAsks: boolean; reduced: boolean };
    keyboardOverrides: { count: number; ids: string[] };
    walkthrough: { id: string; step: number } | null;
  };
  psyneulink: {
    source: string | null;
    kind: string | null;
    version: string | null;
    commit: string | null;
    path: string | null;
    editable: boolean | null;
    updateStatus: Record<string, unknown> | null;
  };
  server: ServerPart;
}

export type ServerPart =
  | {
      versions: { psyneuview: string | null; psyneuviewCommit: string | null; psyneulink: string | null; modeciMdf: string | null };
      deployment: unknown;
      health: unknown;
      features: unknown;
      githubAuth: { source: string; hasRepoScope: boolean } | null;
      updates: unknown;
      /** Whether model runs are sandboxed by the operating system (#311). */
      osSandbox: unknown;
      /** The experimental AI assistant (#200): on or off, and which kind of agent. */
      experimental: unknown;
      /** Model workers that crashed this launch (#684): signal, task, worker, the model's file name. */
      engineCrashes: unknown[];
    }
  | { error: string };

export interface DiagnosticsSnapshot {
  version: typeof DIAGNOSTICS_VERSION;
  state: DiagnosticsState;
  /**
   * The activity log and the wait log (#176), in time order. `time` repeats
   * `t` under the name the Mac app's Report a Problem reads for `activity.txt`.
   * When action logging is off, the first entry says so (#177).
   */
  activity: ReportEntry[];
  /** Waits running when the snapshot was taken, which may be the problem. */
  waitsInProgress: { label: string; start: string; waitedMs: number; action: string | null }[];
  /** Whether what the user does is being recorded (Settings ▸ General, #177). */
  actionLogging: boolean;
  /**
   * This page's activity and waits, with the saved copy's entries from
   * earlier page loads of this launch, as timeline lines in time order
   * (#177, utils/timeline.ts). The Mac app merges the server log in.
   */
  timeline: TimelineLine[];
  /** The previous launch's saved activity, oldest first, or empty (#177). */
  previousActivity: ReportEntry[];
  /** Why the saved copy is missing, when it is. */
  savedActivityError: string | null;
  /**
   * The last model errors (open, edit, run, learn), newest first, each with
   * its full traceback and every frame marked PsyNeuView, PsyNeuLink, your
   * model… (#633), and the versions that ran them. Of the model, only its file
   * name and the error's line. `{error}` when the server couldn't be asked.
   */
  recentErrors: RecentErrors;
}

export type RecentErrors =
  | { versions: Record<string, string | null>; errors: (ErrorDetails & { id: string; time: string })[] }
  | { error: string };

/** `/api/errors/recent`, or an Error after `timeoutMs`. */
export async function fetchRecentErrors(timeoutMs = 3000): Promise<RecentErrors> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch("/api/errors/recent", { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as RecentErrors;
  } finally {
    clearTimeout(timer);
  }
}

export type ReportEntry = ActivityEntry & { time: string };

/** The activity log and the wait log merged in time order, each with `time`. */
export function reportEntries(activity: ActivityEntry[], waits: ActivityEntry[]): ReportEntry[] {
  return [...activity, ...waits]
    .map((e, i) => ({ e, i, at: Date.parse(e.t) }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map(({ e }) => ({ ...e, time: e.t }));
}

/** The entry a report starts with when action logging is off (#177). */
export function actionLoggingOffEntry(now: number = Date.now()): ActivityEntry {
  return { t: new Date(now).toISOString(), kind: "logging", text: ACTION_LOGGING_OFF_NOTE };
}

/**
 * The timeline's entries: this page's, plus the saved copy's from this
 * launch's earlier page loads (the saver marks each page with its id). An
 * entry saved by this page is already here, so it is left out.
 */
export function timelineEntries(activity: ActivityEntry[], waits: ActivityEntry[], saved: SavedActivity | null, page: string | null): ActivityEntry[] {
  const earlier = (saved?.current ?? []).filter((e) => e.page !== page).map(({ page: _page, ...e }) => e);
  return [...earlier, ...activity, ...waits];
}

declare global {
  interface Window {
    __pnvDiagnostics?: () => Promise<DiagnosticsSnapshot>;
  }
}

// ─── Facts that live in component state rather than a store ─────────────────

interface UiFacts {
  activeBottomTab: string | null;
  settingsOpen: boolean;
  activeSettingsSection: string | null;
}

const uiFacts: UiFacts = { activeBottomTab: null, settingsOpen: false, activeSettingsSection: null };

/** App and Settings tell the snapshot which tab and section are showing. */
export function noteUiFact(facts: Partial<UiFacts>): void {
  Object.assign(uiFacts, facts);
}

let notedOrigin: ({ path: string } & ModelOrigin) | null = null;

/**
 * The loaders that know where a model came from (a reference model, a
 * PsyNeuLink example, a demo) say so here; anything else is classified by
 * its path when the snapshot is built.
 */
export function noteModelOrigin(path: string, origin: Partial<ModelOrigin> & { kind: ModelKind }): void {
  notedOrigin = { path, section: origin.section ?? null, catalog: origin.catalog ?? null, kind: origin.kind };
}

let lastServerInfo: SettingsInfo | null = null;

/** The saver, while installed: its page id tells saved entries of this page from earlier ones. */
let saver: ReturnType<typeof installActivitySaver> | null = null;

/** Keep the last `/api/settings/info` answer, for `app` when a fresh fetch fails. */
export function rememberServerInfo(info: SettingsInfo): void {
  lastServerInfo = info;
}

// ─── Building the state ──────────────────────────────────────────────────────

function under(path: string, folder: string | null | undefined): boolean {
  if (!folder) return false;
  const base = folder.replace(/\/+$/, "");
  return path === base || path.startsWith(base + "/");
}

/** Where the open model came from, as best the page knows. */
export function classifyModel(filePath: string): ModelOrigin {
  if (notedOrigin && notedOrigin.path === filePath) {
    const { section, kind, catalog } = notedOrigin;
    return { section, kind, catalog };
  }
  const { projectFolder, catalogs } = useCatalogStore.getState();
  if (under(filePath, projectFolder?.path)) return { section: "myModels", kind: "yours", catalog: "My Project Folder" };
  const catalog = catalogs.find((c) => under(filePath, c.path));
  if (catalog) return { section: `catalog:${catalog.id}`, kind: "yours", catalog: catalog.name };
  if (usePnlSourceStore.getState().status?.owned) return { section: "library", kind: "library", catalog: null };
  if (useModelStore.getState().currentReference) return { section: "references", kind: "reference", catalog: null };
  return { section: null, kind: "other", catalog: null };
}

/** Which of the three views the graph shows (#775: "nested", not "flat", in the UI). */
function graphView(flat: boolean, pytorch: boolean): "nested" | "flat" | "pytorch" {
  if (pytorch) return "pytorch";
  return flat ? "flat" : "nested";
}

/** A commit the server or the build couldn't name ("unknown"), as no commit. */
function knownCommit(c: string | null | undefined): string | null {
  return c && c !== "unknown" ? c : null;
}

/**
 * The page's own build against the server's (#2). After an update, a window
 * could keep showing the previous version's page from the browser's cache;
 * reports only gave the server's version, so the mismatch was invisible.
 * Commits are compared when both are known, else the version numbers. The
 * Vite dev server serves the checkout as it is, so it is never stale.
 */
export function pageAgainstServer(
  serverVersion: string | null,
  serverCommit: string | null,
  page: PageBuild | null,
  dev: boolean,
): Pick<DiagnosticsState["app"], "pageVersion" | "pageCommit" | "pageMatchesServer" | "versionWarning"> {
  const pageVersion = page?.version ?? null;
  const pageCommit = knownCommit(page?.commit);
  const server = knownCommit(serverCommit);
  let matches: boolean | null = null;
  if (dev) matches = true;
  else if (pageCommit && server) matches = sameCommit(pageCommit, server);
  else if (pageVersion && serverVersion) matches = pageVersion === serverVersion;
  const warning =
    matches === false
      ? `This page is PsyNeuView ${pageVersion ?? "(unknown)"}${pageCommit ? ` (${pageCommit})` : ""} but the server is ` +
        `${serverVersion ?? "(unknown)"}${server ? ` (${server})` : ""}: the window may be showing a stored copy of an older page.`
      : null;
  return { pageVersion, pageCommit, pageMatchesServer: matches, versionWarning: warning };
}

/** The page's state, read from the stores now. Pure apart from reading them. */
export function buildDiagnosticsState(
  info: SettingsInfo | null,
  server: ServerPart,
  running: ReturnType<typeof runningDiagnostics> = runningDiagnostics(null, pageBuild(), isDevServer()),
  page: PageBuild | null = pageBuild(),
  dev: boolean = isDevServer(),
): DiagnosticsState {
  const model = useModelStore.getState();
  const ui = useUIStore.getState();
  const layout = useLayoutStore.getState();
  const graph = useGraphSettings.getState();
  const pointer = useGraphPointerStore.getState();
  const motion = useReduceMotionStore.getState();
  const tour = useTourStore.getState();
  const lock = useEditLockStore.getState();
  const pnlSource = usePnlSourceStore.getState();
  const overrides = loadOverrides();
  const origin = model.filePath ? classifyModel(model.filePath) : null;
  const protectedNow = isProtected(pnlSource.status);

  const visiblePanes: string[] = [];
  if (layout.codeVisible) visiblePanes.push("code");
  if (layout.graphVisible) visiblePanes.push("graph");
  if (layout.bottomVisible) visiblePanes.push("bottom");
  if (usePaletteStore.getState().isOpen) visiblePanes.push("palette");

  const pnl = info?.psyneulink ?? null;

  return {
    app: {
      psyneuviewVersion: info?.psyneuview?.version ?? null,
      buildCommit: info?.psyneuview?.commit ?? null,
      ...pageAgainstServer(info?.psyneuview?.version ?? null, info?.psyneuview?.commit ?? null, page, dev),
      deployment: info?.deployment?.mode ?? null,
      running,
    },
    model: {
      open: !!model.filePath,
      path: model.filePath,
      section: origin?.section ?? null,
      catalog: origin?.catalog ?? null,
      kind: origin?.kind ?? null,
      unsavedChanges: !!model.filePath && model.source !== model.savedSource,
      viewOnlyLock: lock.filePath === model.filePath && lock.mode === "viewOnly",
      editRule: lock.filePath === model.filePath ? lock.rule : null,
      protectedByLocation: protectedNow,
      protectedReason: protectedNow ? (pnlSource.status?.message ?? `PsyNeuLink from ${pnlSource.status?.kind ?? "an installed copy"}`) : null,
    },
    ui: {
      developerMode: ui.developerMode,
      openMenu: {
        order: getSectionOrder(useCatalogStore.getState().catalogs.map((c) => c.id)),
        shownDevSections: Array.from(getShownDevSections()),
        collapsed: Array.from(getCollapsedSections()),
      },
      layout: {
        visiblePanes,
        allowBlankScreen: layout.allowBlank,
        activeBottomTab: uiFacts.activeBottomTab,
        settingsOpen: uiFacts.settingsOpen,
        activeSettingsSection: uiFacts.settingsOpen ? uiFacts.activeSettingsSection : null,
      },
      graph: {
        edgeStyle: graph.edgeRouting,
        pointer: pointer.pointer,
        pointerSize: pointer.size,
        direction: graph.direction,
        layoutStyle: graph.layoutStyle,
        view: graphView(graph.flat, graph.pytorch),
      },
      reduceMotion: { choice: motion.choice, systemAsks: motion.systemAsks, reduced: motion.reduced },
      keyboardOverrides: { count: Object.keys(overrides).length, ids: Object.keys(overrides) },
      walkthrough: tour.activeTourId ? { id: tour.activeTourId, step: tour.stepIndex } : null,
    },
    psyneulink: {
      source: pnlSourceName(pnl),
      kind: pnl?.source ?? null,
      version: pnl?.version ?? null,
      commit: pnl?.commit ?? null,
      path: pnl?.path ?? null,
      editable: pnl ? pnl.source === "editable" : null,
      updateStatus: (info?.updates as Record<string, unknown> | undefined) ?? null,
    },
    server,
  };
}

/** The parts of `/api/settings/info` a report needs. The GitHub user's name is left out. */
export function serverPartFrom(info: SettingsInfo): ServerPart {
  return {
    versions: {
      psyneuview: info.psyneuview?.version ?? null,
      psyneuviewCommit: info.psyneuview?.commit ?? null,
      psyneulink: info.psyneulink?.version ?? null,
      modeciMdf: info.modeci_mdf?.version ?? null,
    },
    deployment: info.deployment ?? null,
    health: info.health ?? null,
    features: info.features ?? null,
    githubAuth: info.github_auth ? { source: info.github_auth.source, hasRepoScope: !!info.github_auth.has_repo_scope } : null,
    updates: info.updates ?? null,
    osSandbox: info.os_sandbox ?? null,
    experimental: info.experimental ?? null,
    engineCrashes: info.engine_crashes ?? [],
  };
}

/** `/api/settings/info`, fresh, or an Error after `timeoutMs`. */
export async function fetchServerInfo(timeoutMs = 3000): Promise<SettingsInfo> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch("/api/settings/info", { signal: controller.signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as SettingsInfo;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The whole snapshot: state and activity. Never throws for the server's part:
 * when `/api/settings/info` can't be fetched, `server` is `{error}` and `app`
 * and `psyneulink` fall back to the last answer the page saw, if any.
 */
export async function collectDiagnostics(
  opts: {
    fetchInfo?: () => Promise<SettingsInfo>;
    fetchRunning?: () => Promise<RunningInfo>;
    fetchSaved?: () => Promise<SavedActivity>;
    fetchErrors?: () => Promise<RecentErrors>;
  } = {},
): Promise<DiagnosticsSnapshot> {
  const fetchInfo = opts.fetchInfo ?? (() => fetchServerInfo());
  // The last model errors with their tracebacks (#633), asked at the same time.
  const errorsPart = (opts.fetchErrors ?? (() => fetchRecentErrors()))().catch(
    (e): RecentErrors => ({ error: errorText(e) }),
  );
  // What's running (#1356), asked at the same time, with its own timeout.
  const page = pageBuild();
  const runningPart = (opts.fetchRunning ?? (() => fetchRunning(page, 3000)))().then(
    (r) => runningDiagnostics(r, page, isDevServer(page)),
    (e) => runningDiagnostics(null, page, isDevServer(page), errorText(e)),
  );
  let info: SettingsInfo | null = lastServerInfo;
  let server: ServerPart;
  try {
    info = await fetchInfo();
    lastServerInfo = info;
    server = serverPartFrom(info);
  } catch (e) {
    server = { error: errorText(e) };
  }
  // The saved copy (#177): earlier page loads of this launch, and the
  // previous launch. Asked at the same time as the server's part; without
  // it the report still has this page's log.
  const savedPart = (opts.fetchSaved ?? (() => fetchSavedActivity(3000)))().then(
    (s) => ({ saved: s, error: null as string | null }),
    (e) => ({ saved: null, error: errorText(e) }),
  );
  const state = buildDiagnosticsState(info, server, await runningPart);
  const { saved, error: savedError } = await savedPart;
  const now = Date.now();
  const logging = actionLoggingOn();
  const activity = activityEntries();
  const waits = waitEntries(now);
  // When action logging is off, the report says so first, before anything
  // is read as "the user did nothing" (#177).
  const offNote = logging ? null : actionLoggingOffEntry(now);
  const snapshot: DiagnosticsSnapshot = {
    version: DIAGNOSTICS_VERSION,
    state,
    activity: [...(offNote ? [{ ...offNote, time: offNote.t }] : []), ...reportEntries(activity, waits)],
    waitsInProgress: waitsInProgress(now).map((w) => ({
      label: w.kind === "wheel" ? "Busy wheel" : w.label,
      start: new Date(w.start).toISOString(),
      waitedMs: now - w.start,
      action: w.action?.text ?? null,
    })),
    actionLogging: logging,
    timeline: [
      ...(offNote ? [{ t: offNote.t, source: "page" as const, text: offNote.text }] : []),
      ...timelineFrom(timelineEntries(activity, waits, saved, saver?.page ?? null), now),
    ],
    previousActivity: (saved?.previous ?? []).map(({ page: _page, ...e }) => ({ ...e, time: e.t })),
    savedActivityError: savedError,
    recentErrors: await errorsPart,
  };
  // The one place the scope rules are applied to the snapshot as a whole:
  // every path as ~, every sensitive key redacted, whoever put it there.
  return scrub(snapshot) as DiagnosticsSnapshot;
}

function errorText(e: unknown): string {
  return e instanceof Error ? (e.name === "AbortError" ? "timed out" : e.message) : String(e);
}

// ─── The download, for a browser ─────────────────────────────────────────────

/** `psyneuview-diagnostics-2026-10-09T14-03-22.json` (UTC, so it sorts). */
export function diagnosticsFilename(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, "").replace(/:/g, "-");
  return `psyneuview-diagnostics-${stamp}.json`;
}

/** Save the snapshot as a JSON file. */
export async function downloadDiagnostics(): Promise<void> {
  const snapshot = await collectDiagnostics();
  await exportAndTell("the diagnostics", diagnosticsFilename(), JSON.stringify(snapshot, null, 2), "application/json");
}

// ─── Installing ──────────────────────────────────────────────────────────────

/**
 * Publish `window.__pnvDiagnostics` and record what the stores already know
 * how to tell us (walkthrough starts, steps and ends). Returns the uninstall.
 */
export function installDiagnostics(): () => void {
  window.__pnvDiagnostics = () => collectDiagnostics();

  // Every button, tab and menu item pressed (#177), and selecting on the
  // graph: the store holds the selection, so one subscription covers a
  // click on a node or an edge, the Inspector, and a shortcut alike. A drag
  // is recorded as the edit it makes ("Moved node a", utils/history.ts).
  const uninstallClicks = installClickLogging();
  // And a copy of the log on disk, through the server (#177), so a report
  // made after a restart still has what led up to it.
  saver = installActivitySaver();
  const unsubscribeSelection = useModelStore.subscribe((s, prev) => {
    if (s.selectedNodeId !== prev.selectedNodeId) {
      if (s.selectedNodeId) {
        const node = s.nodes.find((n) => n.id === s.selectedNodeId);
        const name = (node?.data as { varName?: string } | undefined)?.varName || s.selectedNodeId;
        record("canvas", `Selected node ${name}`, { node: name });
      } else if (!s.selectedEdgeId) {
        record("canvas", "Selection cleared");
      }
    } else if (s.selectedEdgeId !== prev.selectedEdgeId && s.selectedEdgeId) {
      record("canvas", `Selected edge ${s.selectedEdgeId}`, { edge: s.selectedEdgeId });
    }
  });

  const unsubscribeTour = useTourStore.subscribe((s, prev) => {
    if (s.activeTourId !== prev.activeTourId || s.startCount !== prev.startCount) {
      if (prev.activeTourId && s.activeTourId !== prev.activeTourId) {
        record("walkthrough", `Walkthrough ended: ${prev.activeTourId}`, { id: prev.activeTourId, step: prev.stepIndex });
      }
      if (s.activeTourId) record("walkthrough", `Walkthrough started: ${s.activeTourId}`, { id: s.activeTourId });
      return;
    }
    if (s.activeTourId && s.stepIndex !== prev.stepIndex) {
      record("walkthrough", `Walkthrough ${s.activeTourId}: step ${s.stepIndex + 1}`, { id: s.activeTourId, step: s.stepIndex });
    }
  });

  return () => {
    unsubscribeTour();
    unsubscribeSelection();
    uninstallClicks();
    saver?.uninstall();
    saver = null;
    if (window.__pnvDiagnostics) delete window.__pnvDiagnostics;
  };
}
