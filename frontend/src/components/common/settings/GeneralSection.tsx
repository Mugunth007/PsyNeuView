/**
 * Settings ▸ General: the everyday settings. (#1290)
 *
 * In the Mac app, the two switches the app acts on and Updates
 * (PsyNeuView-MacApp#79); everywhere, which
 * PsyNeuLink version to use (the simple view of Developer's full form,
 * #1295), autosave (#1347), and where new models' layout files go. The
 * narration voice is in Tutorials and Voice. My Project
 * Folder itself is in Folders, with every other folder. And how long a run
 * may take before it is stopped (#681). Voice input, off by default (#617).
 */

import { DEFAULT_LIVE_PREVIEW_MS, LIVE_PREVIEW_DELAYS, useLivePreviewStore } from "@/stores/livePreviewStore";
import { useEffect, useState } from "react";
import { DEFAULT_PLACE_MODE, PLACE_MODES, isPlaceMode, usePlaceModeStore } from "@/stores/placeModeStore";
import { optionKeyName } from "@/shortcuts/keyLabels";
import { useAutosaveStore } from "@/stores/autosaveStore";
import { CHECKPOINT_LIMITS, HOSTED_NOTE, useCheckpointsStore, type CheckpointSettings } from "@/stores/checkpointsStore";
import { useModelStore } from "@/stores/modelStore";
import {
  AUTO_LIMIT_MAX,
  AUTO_LIMIT_MIN,
  DEFAULT_AUTO_LIMIT_SECONDS,
  ON_CHANGE_MODES,
  clampAutoLimit,
  useAutoRerun,
  type OnChangeMode,
} from "@/stores/autoRerunStore";
import { deleteAllCheckpoints } from "@/utils/checkpoints";
import { Button } from "../Button";
import { RevealButton } from "./WhereThingsLive";
import { useGitHubStore } from "@/stores/githubStore";
import {
  DEFAULT_PROJECTION_ORDER,
  PROJECTION_ORDERS,
  isProjectionOrder,
  useProjectionOrderStore,
} from "@/stores/projectionOrderStore";
import {
  BUSY_THRESHOLDS,
  DEFAULT_BUSY_THRESHOLD_MS,
  useBusyStore,
} from "@/stores/busyStore";
import { useNotificationStore } from "@/stores/notificationStore";
import { useUIStore } from "@/stores/uiStore";
import { useLanguageStore, useT } from "@/i18n/language";
import { DEFAULT_INTERFACE_LANGUAGE, INTERFACE_LANGUAGES, type InterfaceLanguage } from "@/i18n/spelling";
import { actionLoggingOn, onActionLoggingChanged, setActionLogging } from "@/utils/activityLog";
import { AUTOSAVE_MAX_SECONDS, AUTOSAVE_MIN_SECONDS, clampAutosaveSeconds } from "@/utils/autosave";
import { hasSettingsBridge } from "@/utils/macAppSettings";
import type { PsyNeuLinkInfo } from "@/utils/pnlSources";
import { getPlacementDefault, setPlacementDefault } from "@/utils/sidecarApi";
import { MacAppLaunchToggles, MacAppUpdates } from "../MacAppSettingsSection";
import { CheckNowButton } from "./MacAppActions";
import { PnlUpdateStatus } from "./PnlUpdateStatus";
import { PnlVersionChoice } from "./PnlVersionChoice";
import { VoiceInputRow } from "./VoiceInputSetting";
import { Group, SettingLabel, errorStyle, mutedStyle } from "./shared";
import type { InstallCapabilities, SettingsInfo } from "./types";

export function GeneralSection({
  info,
  loadError,
  capabilities,
  onInstallSucceeded,
}: {
  info: SettingsInfo | null;
  loadError: string | null;
  capabilities: InstallCapabilities | null;
  onInstallSucceeded: (snapshot: PsyNeuLinkInfo) => void;
}) {
  return (
    <>
      {hasSettingsBridge() && (
        <Group id="mac-app" title="Mac app">
          <MacAppLaunchToggles />
        </Group>
      )}
      {/* Install updates automatically (PsyNeuView-MacApp#79); hidden in a browser. */}
      {hasSettingsBridge() && <MacAppUpdates checkNow={<CheckNowButton />} />}
      <Group id="pnl-version" title="PsyNeuLink version">
        {loadError && <div style={errorStyle}>Failed to load: {loadError}</div>}
        {!loadError && !(info && capabilities) && <div style={mutedStyle}>Loading…</div>}
        {info && capabilities && (
          <PnlVersionChoice capabilities={capabilities} currentPnl={info.psyneulink} onInstallSucceeded={onInstallSucceeded} />
        )}
        {/* How current it is, Check now, and automatic updates for Latest development (#1304). */}
        {info && capabilities?.enabled && <PnlUpdateStatus currentPnl={info.psyneulink} />}
      </Group>
      <Group id="github" title="GitHub">
        <GitHubConnectionRow />
      </Group>
      <Group id="model-files" title="Model files">
        <AutosaveRows />
        <VersionsRows />
        <LivePreviewRow />
        <SidecarPlacementDefaultRow />
        <div style={{ ...mutedStyle, marginTop: 10 }}>Where models are saved, and every other folder: Folders.</div>
      </Group>
      <Group id="editing-graph" title="Editing the graph">
        <PlaceModeRow />
        <ProjectionOrderRow />
      </Group>
      <Group id="run-inputs" title="Run inputs">
        <InputCellGridRow />
      </Group>
      <Group id="running-models" title="Running models">
        <OnChangeRow />
        <RunTimeLimitRow />
      </Group>
      <Group id="busy-indicator" title="Busy indicator">
        <BusyThresholdRow />
      </Group>
      <Group id="activity-log" title="Problem reports">
        <ActionLoggingRow />
      </Group>
      <Group id="voice-input" title="Voice input">
        <VoiceInputRow />
      </Group>
      <Group id="language" title="Language and region">
        <InterfaceLanguageRow />
      </Group>
    </>
  );
}

/**
 * Whether what the user does goes in the activity log (#177). Errors,
 * messages shown and the timing of every wait are recorded whatever this
 * says, and the wording says so: the switch doesn't turn off diagnostics.
 */
function ActionLoggingRow() {
  const [on, setOn] = useState(actionLoggingOn);
  useEffect(() => onActionLoggingChanged(setOn), []);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer" }}>
        <input
          type="checkbox"
          data-testid="setting-activity-log-actions"
          checked={on}
          onChange={(e) => setActionLogging(e.target.checked)}
          style={{ marginTop: 2 }}
        />
        <span>
          <span style={{ fontWeight: 500 }}>Keep a log of my actions for problem reports</span>
          <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
            Which menus, buttons and tabs you press, what you select on the graph and the edits you make, so a
            report can say what led up to a problem. Names and paths only: never a model's code, a file's contents
            or anything you type. Recorded either way, on or off: errors, messages shown, how long each wait took,
            and runs, learning and walkthroughs with how they ended. Turning this off clears the actions recorded
            so far, including the copy kept on this computer; it all stays here until you send a report.
          </span>
        </span>
      </label>
    </div>
  );
}

/**
 * How the Run tab's trial inputs are edited (#330). Off, the default: each
 * trial's input is one field in bracket notation, `[0, 1]`, as passed to
 * `Composition.run`. On: each element has its own box, as before.
 */
function InputCellGridRow() {
  const t = useT();
  const on = useUIStore((s) => s.inputCellGrid);
  const setOn = useUIStore((s) => s.setInputCellGrid);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer" }}>
        <input
          type="checkbox"
          data-testid="setting-run-input-cell-grid"
          checked={on}
          onChange={(e) => setOn(e.target.checked)}
          style={{ marginTop: 2 }}
        />
        <span>
          <span style={{ fontWeight: 500 }}>Edit each element in its own box</span>
          <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
            {t(
              "Off, each trial's input in the Run tab is one field written as an array, such as [0, 1], the way " +
                "PsyNeuLink's Composition.run takes it. On, each element of the array has its own labeled box instead. " +
                "What runs is the same either way.",
            )}
          </span>
        </span>
      </label>
    </div>
  );
}

/**
 * Connect to GitHub (#639): on by default. Off, nothing PsyNeuView does
 * reaches GitHub, and each GitHub feature says so (docs/github-connection.md).
 * The backend keeps and enforces it; it takes effect at once.
 */
function GitHubConnectionRow() {
  const enabled = useGitHubStore((s) => s.enabled);
  const loaded = useGitHubStore((s) => s.loaded);
  const update = useGitHubStore((s) => s.update);
  const addNotification = useNotificationStore((s) => s.addNotification);

  useEffect(() => {
    void useGitHubStore.getState().load();
  }, []);

  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer" }}>
        <input
          type="checkbox"
          data-testid="setting-github-connection"
          checked={enabled}
          disabled={!loaded}
          onChange={(e) => {
            update(e.target.checked).catch((err: any) =>
              addNotification("error", `Couldn't change Connect to GitHub: ${err?.message || err}`),
            );
          }}
          style={{ marginTop: 2 }}
        />
        <span>
          <span style={{ fontWeight: 500 }}>Connect to GitHub</span>
          <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
            PsyNeuView uses GitHub to download and update PsyNeuLink, list a repository's branches, open models
            from a GitHub repository, and check your checkouts for new commits. Off, PsyNeuView sends nothing to
            GitHub: those features say GitHub is turned off, and a PsyNeuLink already on this computer keeps
            working.
            {hasSettingsBridge() && " The Mac app doesn't check for its own updates while this is off."}
          </span>
        </span>
      </label>
    </div>
  );
}

/**
 * Autosave (#1347): off by default, so a model's .py changes only when you
 * press Save — what an external editor open on the same file needs (#1029).
 * When on, the number of idle seconds shows under it. Two settings, one
 * control each; the store keeps them, the backend remembers them.
 */
function AutosaveRows() {
  const enabled = useAutosaveStore((s) => s.enabled);
  const seconds = useAutosaveStore((s) => s.seconds);
  const loaded = useAutosaveStore((s) => s.loaded);
  const update = useAutosaveStore((s) => s.update);
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [draft, setDraft] = useState(String(seconds));

  useEffect(() => {
    void useAutosaveStore.getState().load();
  }, []);
  useEffect(() => setDraft(String(seconds)), [seconds]);

  const change = async (patch: { enabled?: boolean; seconds?: number }) => {
    try {
      await update(patch);
    } catch (e: any) {
      addNotification("error", `Couldn't change autosave: ${e?.message || e}`);
    }
  };

  const commitSeconds = () => {
    const n = clampAutosaveSeconds(Number(draft));
    setDraft(String(n));
    if (n !== seconds) void change({ seconds: n });
  };

  return (
    <div style={{ fontSize: "var(--pnv-fs-13)", marginBottom: 12 }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer" }}>
        <input
          type="checkbox"
          data-testid="setting-autosave"
          checked={enabled}
          disabled={!loaded}
          onChange={(e) => void change({ enabled: e.target.checked })}
          style={{ marginTop: 2 }}
        />
        <span>
          <span style={{ fontWeight: 500 }}>Autosave</span>
          <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
            Save the model's <code>.py</code> automatically after a pause in editing. Off, it changes only when you
            press Save, which is what you want if another editor (PyCharm) has the same file open. Autosave waits
            while the code has an error, and never saves when the file changed on disk, the model is locked, or it
            is a PsyNeuLink file that can't be edited here.
          </span>
        </span>
      </label>
      {enabled && (
        <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, marginLeft: 22, fontSize: "var(--pnv-fs-12)" }}>
          after
          <input
            type="number"
            data-testid="setting-autosave-delay"
            min={AUTOSAVE_MIN_SECONDS}
            max={AUTOSAVE_MAX_SECONDS}
            step={1}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              // Kept as typed (#37): closing Settings with Escape or ✕ unmounts
              // the field without a blur, so waiting for blur or Enter lost it.
              // An out-of-range value waits for blur/Enter to be clamped.
              const n = Number(e.target.value);
              if (e.target.value !== "" && Number.isInteger(n) && n === clampAutosaveSeconds(n) && n !== seconds)
                void change({ seconds: n });
            }}
            onBlur={commitSeconds}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitSeconds();
            }}
            style={{ width: 60, fontSize: "var(--pnv-fs-12)", padding: "2px 4px" }}
          />
          seconds without activity
          <span style={{ color: "var(--pnv-text-hint)" }}>
            ({AUTOSAVE_MIN_SECONDS}–{AUTOSAVE_MAX_SECONDS})
          </span>
        </label>
      )}
    </div>
  );
}

/**
 * Versions (#722): automatic checkpoints of each model, kept by PsyNeuView
 * and never in the project folder. Off until the user says yes (on the first
 * edit, or here). While on: how often while editing, how many are kept (Time
 * Machine's rules plus a size cap), the folder they are in, and deleting
 * every version of the open model. One control per setting.
 */
function VersionsRows() {
  const s = useCheckpointsStore();
  const filePath = useModelStore((m) => m.filePath);
  const addNotification = useNotificationStore((n) => n.addNotification);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    void useCheckpointsStore.getState().load();
  }, []);

  const change = async (patch: Partial<CheckpointSettings>) => {
    try {
      await s.update(patch);
    } catch (e: any) {
      addNotification("error", `Couldn't change Versions: ${e?.message || e}`);
    }
  };

  const deleteAll = async () => {
    if (!filePath) return;
    try {
      const n = await deleteAllCheckpoints(filePath);
      addNotification("success", `Deleted ${n} version${n === 1 ? "" : "s"} of ${filePath.split("/").pop()}.`, 4000);
    } catch (e: any) {
      addNotification("error", `Couldn't delete the versions: ${e?.message || e}`);
    } finally {
      setConfirmDelete(false);
    }
  };

  const row = { display: "flex", alignItems: "center", gap: 6, marginTop: 6, marginLeft: 22, fontSize: "var(--pnv-fs-12)", minHeight: 24 } as const;
  // The shared hosted PsyNeuView keeps no versions (owner decision 6): a note
  // in their place, as Folders says catalogs can't be changed there.
  if (s.loaded && !s.available) {
    return (
      <div data-testid="settings-versions" style={{ fontSize: "var(--pnv-fs-13)", marginBottom: 12 }}>
        <span style={{ fontWeight: 500 }}>Keep automatic versions</span>
        <div data-testid="versions-hosted-note" style={{ fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-faint)", marginTop: 2 }}>
          {HOSTED_NOTE}
        </div>
      </div>
    );
  }
  return (
    <div data-testid="settings-versions" style={{ fontSize: "var(--pnv-fs-13)", marginBottom: 12 }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer" }}>
        <input
          type="checkbox"
          data-testid="setting-checkpoints"
          checked={s.enabled}
          disabled={!s.loaded}
          onChange={(e) => void change({ enabled: e.target.checked, asked: true })}
          style={{ marginTop: 2 }}
        />
        <span>
          <span style={{ fontWeight: 500 }}>Keep automatic versions</span>
          <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
            PsyNeuView keeps earlier versions of each model for you: every few minutes while you edit, and just
            before anything replaces the file (Save, autosave, a change from the graph, the assistant, Revert).
            They're stored by PsyNeuView, never in your project folder, and never sent anywhere. File ▸ Versions…
            lists them. Versions you save by name (File ▸ Save a version…) are kept either way.
          </span>
        </span>
      </label>
      {s.enabled && (
        <>
          <div style={row}>
            While editing, every
            <NumberField data-testid="setting-checkpoints-minutes" k="minutes" value={s.minutes} onCommit={change} />
            minutes, if the code changed
          </div>
          <div style={{ ...row, flexWrap: "wrap" }}>
            Keep: all from the last
            <NumberField data-testid="setting-checkpoints-keep-hours" k="keep_all_hours" value={s.keep_all_hours} onCommit={change} />
            {s.keep_all_hours === 1 ? "hour" : "hours"} · hourly for
            <NumberField data-testid="setting-checkpoints-hourly-days" k="keep_hourly_days" value={s.keep_hourly_days} onCommit={change} />
            {s.keep_hourly_days === 1 ? "day" : "days"} · daily for
            <NumberField data-testid="setting-checkpoints-daily-days" k="keep_daily_days" value={s.keep_daily_days} onCommit={change} />
            days · at most
            <NumberField data-testid="setting-checkpoints-max-mb" k="max_mb" value={s.max_mb} onCommit={change} width={70} />
            MB per model
          </div>
          <div style={{ ...row, color: "var(--pnv-text-muted)" }}>
            Named versions are never removed automatically, and neither is a model's newest version.
          </div>
          <div style={{ ...row, flexWrap: "wrap" }}>
            <span>The versions folder:</span>
            {s.folder && <RevealButton path={s.folder} testId="versions-open-folder" />}
            {filePath && !confirmDelete && (
              <Button
                kind="small"
                data-testid="versions-delete-all"
                data-tip={`Delete every version PsyNeuView kept of ${filePath.split("/").pop()}, named ones too. The model's file isn't touched.`}
                onClick={() => setConfirmDelete(true)}
              >
                Delete all versions of this model…
              </Button>
            )}
            {filePath && confirmDelete && (
              <span data-testid="versions-delete-all-confirm" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                Delete every version of {filePath.split("/").pop()}? This can't be undone.
                <Button kind="danger" data-testid="versions-delete-all-yes" data-tip="Delete them; the model's file isn't touched" onClick={() => void deleteAll()}>
                  Delete all
                </Button>
                <Button kind="small" data-testid="versions-delete-all-no" data-tip="Keep the versions" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** A whole number kept as typed and committed when in range (#37), clamped on blur or Enter. */
function NumberField({
  "data-testid": testId,
  k,
  value,
  onCommit,
  width = 52,
}: {
  "data-testid": string;
  k: keyof typeof CHECKPOINT_LIMITS;
  value: number;
  onCommit: (patch: Partial<CheckpointSettings>) => Promise<void>;
  width?: number;
}) {
  const [, lo, hi] = CHECKPOINT_LIMITS[k];
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const clamp = (n: number) => Math.min(hi, Math.max(lo, Math.round(n)));
  const commit = () => {
    const n = Number(draft);
    const c = Number.isFinite(n) ? clamp(n) : value;
    setDraft(String(c));
    if (c !== value) void onCommit({ [k]: c });
  };
  return (
    <input
      type="number"
      {...{ "data-testid": testId }}
      min={lo}
      max={hi}
      step={1}
      value={draft}
      data-tip={`${lo} to ${hi}`}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isInteger(n) && n === clamp(n) && n !== value) void onCommit({ [k]: n });
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
      style={{ width, fontSize: "var(--pnv-fs-12)", padding: "2px 4px", minHeight: 24, boxSizing: "border-box" }}
    />
  );
}

function SidecarPlacementDefaultRow() {
  const [value, setValue] = useState<string>("auto");
  const [loaded, setLoaded] = useState(false);
  const addNotification = useNotificationStore((s) => s.addNotification);

  useEffect(() => {
    let alive = true;
    getPlacementDefault()
      .then((r) => alive && (setValue(r.placement), setLoaded(true)))
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, []);

  const onChange = async (v: string) => {
    const prev = value;
    setValue(v); // optimistic
    try {
      const r = await setPlacementDefault(v as "auto" | "lateral" | "dotfolder");
      setValue(r.placement);
    } catch (e: any) {
      setValue(prev);
      addNotification("error", e?.message || "Couldn't update the placement default");
    }
  };

  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Sidecar files (new models)" htmlFor="setting-sidecar-placement">
        Where a new model's layout / element-names files go by default. Individual
        models can override this from the Files menu at the top of the code editor. Existing files aren't
        moved — a model that already has files beside its <code>.py</code> keeps
        them there.
      </SettingLabel>
      <select
        id="setting-sidecar-placement"
        data-testid="setting-sidecar-placement"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={!loaded}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        <option value="auto">Auto — dot-folder for new models</option>
        <option value="lateral">Beside the .py</option>
        <option value="dotfolder">Hidden .psyneuview/</option>
      </select>
    </div>
  );
}

/**
 * When the wheel of patience appears (#38): anything that takes longer than
 * this shows it where the result will appear (#220).
 */
/**
 * When the graph follows the code being typed (#255). Off: on save.
 */
function LivePreviewRow() {
  const ms = useLivePreviewStore((s) => s.delayMs);
  const setMs = useLivePreviewStore((s) => s.setDelayMs);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Update the graph while typing" htmlFor="setting-live-preview">
        As you edit the code, the graph is rebuilt from it once you pause, without
        saving the file. Off: the graph updates when you save. Autosave is separate.
      </SettingLabel>
      <select
        id="setting-live-preview"
        data-testid="setting-live-preview"
        value={ms}
        onChange={(e) => setMs(Number(e.target.value))}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        {LIVE_PREVIEW_DELAYS.map((d) => (
          <option key={d.ms} value={d.ms}>
            {d.label}
            {d.ms === DEFAULT_LIVE_PREVIEW_MS ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * #696: after placing a component, keep it picked up for the next one (the
 * default), or put it back after one.
 */
function PlaceModeRow() {
  const mode = usePlaceModeStore((s) => s.mode);
  const setMode = usePlaceModeStore((s) => s.setMode);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)", marginBottom: 10 }}>
      <SettingLabel title="After placing a component" htmlFor="setting-place-mode">
        A component picked up in the Components panel goes where you click on the graph. Keep placing
        puts down another at each click until you press Esc or click Done; clicking the picked item again
        keeps it picked, and picking something else switches to it. A projection stays ready for the next
        pair of nodes. Place once puts it back after one
        ({optionKeyName()}-click still places several).
      </SettingLabel>
      <select
        id="setting-place-mode"
        data-testid="setting-place-mode"
        value={mode}
        onChange={(e) => { if (isPlaceMode(e.target.value)) setMode(e.target.value); }}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        {PLACE_MODES.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_PLACE_MODE ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * #618: which end of a projection is clicked first, when one is picked up
 * in the Components panel (or dropped from it onto a node).
 */
function ProjectionOrderRow() {
  const order = useProjectionOrderStore((s) => s.order);
  const setOrder = useProjectionOrderStore((s) => s.setOrder);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Connecting with a projection" htmlFor="setting-projection-order">
        A projection picked up in the Components panel is made by clicking the two nodes it connects (or by
        dropping it on one and clicking the other). This says which comes first. Either order works out which
        way it goes from what PsyNeuLink can connect, and asks when both ways can.
      </SettingLabel>
      <select
        id="setting-projection-order"
        data-testid="setting-projection-order"
        value={order}
        onChange={(e) => { if (isProjectionOrder(e.target.value)) setOrder(e.target.value); }}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        {PROJECTION_ORDERS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
            {o.id === DEFAULT_PROJECTION_ORDER ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Interface language (#660): US English by default, or UK English. Changes
 * PsyNeuView's own words at once; never a PsyNeuLink name or written code.
 */
function InterfaceLanguageRow() {
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Interface language" htmlFor="setting-interface-language">
        The spelling of PsyNeuView's own menus, labels and messages. PsyNeuLink's names and the code
        PsyNeuView writes are the same in every language, and search finds either spelling.
      </SettingLabel>
      <select
        id="setting-interface-language"
        data-testid="setting-interface-language"
        value={language}
        onChange={(e) => setLanguage(e.target.value as InterfaceLanguage)}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        {INTERFACE_LANGUAGES.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
            {l.id === DEFAULT_INTERFACE_LANGUAGE ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

function BusyThresholdRow() {
  const ms = useBusyStore((s) => s.thresholdMs);
  const setMs = useBusyStore((s) => s.setThresholdMs);
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <SettingLabel title="Show the busy wheel" htmlFor="setting-busy-threshold">
        When something takes a while (opening a model, saving, undo, a layout,
        a run), a spinning wheel shows over the graph, or in the middle of the
        window when the graph is hidden, and the pointer shows it is busy.
        Anything quicker than this shows nothing.
      </SettingLabel>
      <select
        id="setting-busy-threshold"
        data-testid="setting-busy-threshold"
        value={ms}
        onChange={(e) => setMs(Number(e.target.value))}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        {BUSY_THRESHOLDS.map((t) => (
          <option key={t.ms} value={t.ms}>
            {t.label}
            {t.ms === DEFAULT_BUSY_THRESHOLD_MS ? " (default)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * What happens when something a result depends on changes (#724): mark it
 * out of date (the default), or re-run it automatically when it is quick.
 * Off by default, as automatic behaviour is only by consent; Learn is never
 * automatic. The time limit shows only with the automatic choice.
 */
function OnChangeRow() {
  const mode = useAutoRerun((s) => s.mode);
  const setMode = useAutoRerun((s) => s.setMode);
  const limit = useAutoRerun((s) => s.limitSeconds);
  const setLimit = useAutoRerun((s) => s.setLimitSeconds);
  const [draft, setDraft] = useState(String(limit));
  useEffect(() => setDraft(String(limit)), [limit]);
  const commit = () => {
    const n = clampAutoLimit(Number(draft));
    setDraft(String(n));
    setLimit(n);
  };
  return (
    <div style={{ fontSize: "var(--pnv-fs-13)", marginBottom: 10 }}>
      <SettingLabel title="When something a result depends on changes" htmlFor="setting-results-on-change">
        A result (a run, a training, a show_graph picture) records what it was computed from. When one of those
        changes, Mark it out of date keeps the old values, dimmed, with a note and one action to bring them up to
        date. Re-run automatically does that for you when the last run took less than the time below, the code
        builds and you have paused typing; a slower one, or one that fails, is still marked out of date. Learn
        is never re-run automatically: training takes time and changes the weights.
      </SettingLabel>
      <select
        id="setting-results-on-change"
        data-testid="setting-results-on-change"
        value={mode}
        onChange={(e) => setMode(e.target.value as OnChangeMode)}
        style={{ marginTop: 6, fontSize: "var(--pnv-fs-12)", padding: "3px 6px" }}
      >
        {ON_CHANGE_MODES.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
            {m.id === "mark" ? " (default)" : ""}
          </option>
        ))}
      </select>
      {mode === "auto" && (
        <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
          <span>Only when the last run took less than</span>
          <input
            type="number"
            data-testid="setting-results-auto-limit"
            min={AUTO_LIMIT_MIN}
            max={AUTO_LIMIT_MAX}
            step={0.5}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
            }}
            style={{ width: 60, fontSize: "var(--pnv-fs-12)", padding: "2px 4px" }}
          />
          seconds
          <span style={{ color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-12)" }}>
            (default {DEFAULT_AUTO_LIMIT_SECONDS})
          </span>
        </label>
      )}
    </div>
  );
}

/**
 * How long a run may take before it is stopped (#681). Stored by the backend,
 * which enforces it; 120 seconds by default, 5 to 3600. A run stopped at the
 * limit says which trial was running and why it may never have finished.
 */
function RunTimeLimitRow() {
  const addNotification = useNotificationStore((s) => s.addNotification);
  const [limits, setLimits] = useState<{ seconds: number; min: number; max: number } | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/settings/run-time-limit")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (live && data) {
          setLimits({ seconds: data.seconds, min: data.min, max: data.max });
          setDraft(String(data.seconds));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const save = async (n: number) => {
    if (!limits || n === limits.seconds) return;
    try {
      const resp = await fetch("/api/settings/run-time-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seconds: n }),
      });
      if (!resp.ok) throw new Error((await resp.json()).detail ?? resp.statusText);
      const data = await resp.json();
      setLimits({ seconds: data.seconds, min: data.min, max: data.max });
    } catch (e: any) {
      addNotification("error", `Couldn't change the run time limit: ${e?.message || e}`);
    }
  };

  const clamp = (n: number) =>
    limits ? Math.max(limits.min, Math.min(limits.max, Math.round(Number.isFinite(n) ? n : limits.seconds))) : n;
  const commit = () => {
    const n = clamp(Number(draft));
    setDraft(String(n));
    void save(n);
  };

  return (
    <div style={{ fontSize: "var(--pnv-fs-13)" }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ fontWeight: 500 }}>Stop a run after</span>
        <input
          type="number"
          data-testid="setting-run-time-limit"
          min={limits?.min}
          max={limits?.max}
          step={1}
          value={draft}
          disabled={!limits}
          onChange={(e) => {
            setDraft(e.target.value);
            // Kept as typed, like autosave's delay (#37); out of range waits for blur/Enter.
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isInteger(n) && n === clamp(n)) void save(n);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          style={{ width: 70, fontSize: "var(--pnv-fs-12)", padding: "2px 4px" }}
        />
        seconds
        {limits && (
          <span style={{ color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-12)" }}>
            ({limits.min}–{limits.max})
          </span>
        )}
      </label>
      <span style={{ display: "block", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)", marginTop: 2, maxWidth: 560 }}>
        A run that takes longer is stopped, and the Run tab says which trial was running and why it may never have
        finished, such as a decision that never reaches its threshold. You can also stop a run yourself with Stop (⌘.).
      </span>
    </div>
  );
}
