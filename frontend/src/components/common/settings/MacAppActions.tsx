/**
 * Settings' controls for things the Mac app does natively (#729,
 * PsyNeuView-MacApp#121): Check now, Start a report…, the developer tools
 * and Re-run setup…. Each is an action, not a stored setting, run through
 * the app's settings bridge (`runMacAppAction`) exactly as its menu item
 * runs it.
 *
 * Each control shows only where it can work: inside the Mac app, when the
 * app says it can (an older app can't, and the control isn't shown); the two
 * developer tools a browser can do itself (Open API docs, Copy backend URL)
 * also show in a browser, but not on a hosted PsyNeuView. The developer
 * ones need developer mode, as their menu items do, and are disabled with a
 * tooltip saying so while it is off.
 */

import { useState, type ReactNode } from "react";
import { useUIStore } from "@/stores/uiStore";
import { hasSettingsBridge, macAppCan, runMacAppAction, type MacAppAction } from "@/utils/macAppSettings";
import { checkForAppUpdatesNow, useAppUpdateCheckStore } from "@/stores/appUpdateCheckStore";
import { useAppUpdateProgressStore } from "@/stores/appUpdateProgressStore";
import { checkResultSentence, progressSteps, progressText, updateMenuItem, type UpdateStep } from "@/utils/appUpdateNotice";
import { runUpdateStep } from "@/utils/restartToUpdate";
import { DeveloperBadge } from "../DeveloperBadge";
import { Button } from "../Button";
import { useMacAppSettings } from "../MacAppSettingsSection";
import { Group, errorStyle, mutedStyle } from "./shared";
import type { DeploymentMode } from "./types";

/** A button that runs a Mac app action, with what came of it underneath. */
function useAction() {
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, action: () => Promise<void>, done: string | null) => {
    setBusy(key);
    setMessage(null);
    try {
      await action();
      if (done) setMessage({ text: done, error: false });
    } catch (e) {
      setMessage({ text: String((e as Error)?.message ?? e), error: true });
    } finally {
      setBusy(null);
    }
  };
  return { message, busy, run };
}

function Message({ message, testId }: { message: { text: string; error: boolean } | null; testId: string }) {
  if (!message) return null;
  return (
    <div data-testid={testId} style={{ ...(message.error ? errorStyle : mutedStyle), marginTop: 6 }}>
      {message.text}
    </div>
  );
}

/**
 * General ▸ Updates ▸ Check now: the app menu's Check for App Updates…. What
 * it finds shows here and in the update notice (#739): "Checking…", "You're
 * up to date (X)", "Found X: …" or what went wrong. An app from before #739
 * says it in its own window instead, and nothing shows here.
 *
 * Under it, the update itself, with the notice's own buttons, so Later in the
 * notice never hides the way to install it (PsyNeuView-MacApp#130).
 */
export function CheckNowButton() {
  const { settings } = useMacAppSettings();
  const [asking, setAsking] = useState(false);
  const check = useAppUpdateCheckStore((s) => s.result);
  const progress = useAppUpdateProgressStore((s) => s.progress);
  if (!macAppCan(settings, "checkNow")) return null;
  const checking = asking || check?.state === "checking";
  const downloading = progressText(progress);
  const offer = downloading ? null : updateMenuItem(progress, settings?.appUpdate);
  const steps: { step: UpdateStep; label: string; tip?: string }[] = downloading ? progressSteps(progress) : offer ? [offer] : [];
  const said = !downloading && check && check.state !== "checking" ? checkResultSentence(check, !!settings?.autoInstallUpdates) : null;
  return (
    <div style={{ marginTop: 8 }}>
      <Button
        data-testid="setting-check-now"
        kind="small"
        size="slim"
        disabled={checking}
        data-tip="Look for a new version of the app now (the app menu's Check for App Updates…)"
        onClick={() => {
          setAsking(true);
          void checkForAppUpdatesNow().finally(() => setAsking(false));
        }}
      >
        {checking ? "Checking…" : "Check now"}
      </Button>
      {said && <Message message={{ text: said, error: check?.state === "error" }} testId="check-now-message" />}
      {downloading && (
        <Message message={{ text: downloading, error: progress?.state === "failed" }} testId="update-progress-in-settings" />
      )}
      {steps.length > 0 && (
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          {steps.map((s) => (
            <Button key={s.step} data-testid={`update-step-${s.step}`} kind="small" size="slim" data-tip={s.tip}
              onClick={() => runUpdateStep(s.step, settings?.appUpdate?.version, !!settings?.autoInstallUpdates)}>
              {s.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Problem reports ▸ Start a report…: the app's Report a Problem…, which
 * adds a screenshot and the server log to the report.
 */
export function StartReportButton() {
  const { settings } = useMacAppSettings();
  const { message, busy, run } = useAction();
  if (!macAppCan(settings, "startReport")) return null;
  return (
    <div style={{ margin: "8px 0" }}>
      <Button
        data-testid="setting-start-report"
        kind="secondary"
        disabled={busy !== null}
        data-tip="Open the app's Report a Problem window (the same as Help ▸ Report a Problem… in the menu bar)"
        onClick={() => void run("startReport", () => runMacAppAction("startReport"), null)}
      >
        Start a report…
      </Button>
      <Message message={message} testId="start-report-message" />
    </div>
  );
}

const DEV_MODE_TIP = "Turn on developer mode (Under development, below) to use this";

/** One developer tool: a button, disabled with the reason when it can't run. */
function Tool({
  label,
  tip,
  disabledWhy,
  onClick,
  busy,
  ...rest
}: {
  "data-testid": string;
  label: string;
  tip: string;
  disabledWhy: string | null;
  onClick: () => void;
  busy: boolean;
}): ReactNode {
  return (
    <Button
      {...rest}
      kind="small"
      size="slim"
      disabled={!!disabledWhy || busy}
      data-tip={disabledWhy ?? tip}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

/**
 * Developer ▸ Developer tools: the Mac app's Development menu, and Re-run
 * setup…. In a browser, the two that need no app.
 */
export function DeveloperTools({ mode }: { mode: DeploymentMode | null }) {
  const { settings } = useMacAppSettings();
  const developerMode = useUIStore((st) => st.developerMode);
  const { message, busy, run } = useAction();
  const inMacApp = hasSettingsBridge();
  if (mode === "hosted") return null;
  if (inMacApp && !settings?.actions?.length) return null;

  const checkout = settings?.install.choice === "checkout";
  const devWhy = developerMode ? null : DEV_MODE_TIP;
  const mac = (action: MacAppAction, done: string | null) => () =>
    void run(action, () => runMacAppAction(action), done);
  const can = (action: MacAppAction) => inMacApp && macAppCan(settings, action);

  const backendURL = typeof window === "undefined" ? "" : window.location.origin;
  const openDocs = inMacApp
    ? mac("openAPIDocs", "Opened in your browser.")
    : () => void run("openAPIDocs", async () => void window.open("/docs", "_blank", "noopener"), null);
  const copyURL = inMacApp
    ? mac("copyBackendURL", "Copied.")
    : () =>
        void run("copyBackendURL", async () => {
          await navigator.clipboard.writeText(backendURL);
        }, `Copied ${backendURL}.`);

  return (
    <Group id="developer-tools" title="Developer tools" badge={<DeveloperBadge audience="developers" />}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, fontSize: "var(--pnv-fs-13)" }}>
        {can("switchBranch") && checkout && (
          <Tool data-testid="setting-dev-switch-branch" label="Switch branch…" busy={busy !== null} disabledWhy={devWhy}
            tip="Pick a branch of your PsyNeuView checkout; the app switches, rebuilds and restarts" onClick={mac("switchBranch", null)} />
        )}
        {can("pullCheckout") && checkout && (
          <Tool data-testid="setting-dev-pull-now" label="Pull now" busy={busy !== null} disabledWhy={devWhy}
            tip="Pull your PsyNeuView checkout from its remote, then restart (the app menu's Update PsyNeuView checkout…)"
            onClick={mac("pullCheckout", "Pulling. The Logs window shows how it goes.")} />
        )}
        {can("runSelfCheck") && (
          <Tool data-testid="setting-dev-self-check" label="Run self-check…" busy={busy !== null} disabledWhy={devWhy}
            tip="Check the server, PsyNeuLink, the checkout and the app's update feed" onClick={mac("runSelfCheck", "Running. The Logs window shows the result.")} />
        )}
        {(can("openAPIDocs") || !inMacApp) && (
          <Tool data-testid="setting-dev-api-docs" label="Open API docs" busy={busy !== null} disabledWhy={devWhy}
            tip="The server's API documentation (/docs), in your browser" onClick={openDocs} />
        )}
        {(can("copyBackendURL") || !inMacApp) && (
          <Tool data-testid="setting-dev-copy-backend-url" label="Copy backend URL" busy={busy !== null} disabledWhy={devWhy}
            tip="Copy the address of the PsyNeuView server" onClick={copyURL} />
        )}
        {can("revealRepo") && (
          <Tool data-testid="setting-dev-reveal-repo" label="Reveal in Finder" busy={busy !== null} disabledWhy={devWhy}
            tip="Show the PsyNeuView folder the app runs, in Finder" onClick={mac("revealRepo", null)} />
        )}
        {can("openRepoInEditor") && (
          <Tool data-testid="setting-dev-open-in-editor" label="Open in editor" busy={busy !== null} disabledWhy={devWhy}
            tip="Open the PsyNeuView folder in VS Code, or Finder without it" onClick={mac("openRepoInEditor", null)} />
        )}
        {can("copyDiagnostics") && (
          <Tool data-testid="setting-dev-copy-diagnostics" label="Copy app diagnostics" busy={busy !== null} disabledWhy={devWhy}
            tip="Copy the app's versions, paths and settings, for a bug report" onClick={mac("copyDiagnostics", "Copied.")} />
        )}
        {can("runSetupWizard") && (
          <Tool data-testid="setting-rerun-setup" label="Re-run setup…" busy={busy !== null} disabledWhy={null}
            tip="Open the app's Setup Wizard, to choose again where PsyNeuView and PsyNeuLink come from" onClick={mac("runSetupWizard", null)} />
        )}
      </div>
      <Message message={message} testId="developer-tools-message" />
    </Group>
  );
}
