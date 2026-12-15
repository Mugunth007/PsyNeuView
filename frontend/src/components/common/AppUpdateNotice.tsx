/**
 * An app update is waiting (PsyNeuView-MacApp#6), ready to install on quit,
 * or just installed (PsyNeuView-MacApp#79), and the one-time question whether
 * to install updates automatically (#79: consent first, default off).
 *
 * Inside the Mac app, a small notice says a newer version is ready: in the
 * bar under the toolbar while a model is open, so the toolbar's room goes to
 * the model's name (#522), and in the toolbar otherwise. Install… opens the app's own update window; Later hides it for that
 * version for a day. The app supplies the state through its settings bridge
 * (`appUpdate`), so this works only inside the app; in a browser, or with an
 * app from before #6, nothing shows.
 *
 * Check for Updates' result shows here too (#739): "Checking…", "You're up
 * to date (0.6.21-rc4)", "Found 0.6.21-rc6:" with Restart to update to
 * 0.6.21-rc6, or what went wrong. While a result shows, it takes the
 * notice's place; OK puts the usual notice back.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/common/Button";
import { useNotificationStore } from "@/stores/notificationStore";
import { useStatusBarSlotStore } from "@/stores/statusBarSlotStore";
import {
  answerAutoInstallOffer,
  dismissJustUpdated,
  getMacAppSettings,
  hasSettingsBridge,
  installAndRelaunch,
  installMacAppUpdate,
  onAppUpdateReady,
  onMacAppSettingsChanged,
  onUpdateCheckResult,
  type MacAppSettings,
  type UpdateCheckResult,
} from "@/utils/macAppSettings";
import { useAppUpdateCheckStore } from "@/stores/appUpdateCheckStore";
import { openSettings } from "@/components/common/settings/sections";
import { AutoInstallOffer } from "@/components/common/AutoInstallOffer";
import {
  checkResultAction,
  checkResultText,
  checkResultTip,
  loadDismissal,
  noticeKind,
  readyNoticeText,
  restartLabel,
  saveDismissal,
  updatedNoticeText,
  updateNoticeText,
  type Dismissal,
} from "@/utils/appUpdateNotice";

type Shown = Pick<MacAppSettings, "appUpdate" | "justUpdated" | "autoInstallOffer" | "autoInstallUpdates">;

const pick = (s: MacAppSettings): Shown => ({
  appUpdate: s.appUpdate,
  justUpdated: s.justUpdated,
  autoInstallOffer: s.autoInstallOffer,
  autoInstallUpdates: s.autoInstallUpdates,
});

export function AppUpdateNotice() {
  const [shown, setShown] = useState<Shown | null>(null);
  // Closed without an answer (× or Escape): asked again at the next launch.
  const [offerClosed, setOfferClosed] = useState(false);
  const [dismissal, setDismissal] = useState<Dismissal | null>(() => loadDismissal());
  const addNotification = useNotificationStore((s) => s.addNotification);
  // The bar under the toolbar, while a model is open (#522).
  const slot = useStatusBarSlotStore((s) => s.el);

  useEffect(() => {
    if (!hasSettingsBridge()) return;
    let live = true;
    getMacAppSettings()
      .then((s) => live && setShown(pick(s)))
      .catch(() => {});
    const stop = onMacAppSettingsChanged((s) => setShown(pick(s)));
    // Downloaded and installs on quit (PsyNeuView-MacApp#79).
    const stopReady = onAppUpdateReady((version) =>
      setShown((prev) => ({
        ...prev,
        appUpdate: { ...prev?.appUpdate, available: true, version, readyToInstall: true },
      })),
    );
    // What a Check for Updates found (#739).
    const stopCheck = onUpdateCheckResult((r) => useAppUpdateCheckStore.getState().receive(r));
    return () => {
      live = false;
      stop();
      stopReady();
      stopCheck();
    };
  }, []);

  const check = useAppUpdateCheckStore((s) => s.result);
  const clearCheck = useAppUpdateCheckStore((s) => s.clear);

  const update = shown?.appUpdate ?? null;
  const kind = noticeKind(update, shown?.justUpdated, dismissal, Date.now());
  const notesURL = kind === "updated" ? shown?.justUpdated?.releaseNotesURL : update?.releaseNotesURL;
  const wrap = (node: React.ReactNode) => (slot ? createPortal(node, slot) : node);
  const fail = (what: string) => (e: any) => addNotification("error", `${what}: ${e?.message || e}`);

  return (
    <>
      <AutoInstallOffer
        open={!!shown?.autoInstallOffer && !offerClosed}
        onClose={() => setOfferClosed(true)}
        onAnswer={(yes) => {
          setOfferClosed(true);
          answerAutoInstallOffer(yes)
            .then((s) => setShown(pick(s)))
            .catch(fail("Couldn't save your choice"));
        }}
      />
      {check && wrap(
        <CheckResultNotice
          result={check}
          autoInstall={!!shown?.autoInstallUpdates}
          inBar={!!slot}
          onDone={clearCheck}
          fail={fail}
        />,
      )}
      {!check && kind && wrap(
        <div role="status" data-testid="app-update-notice" data-kind={kind} data-place={slot ? "bar" : "toolbar"} style={slot ? inBarStyle : noticeStyle}>
          <span
            data-testid="app-update-text"
            data-tip={kind !== "updated" && update?.releasedAt ? `Released ${new Date(update.releasedAt).toLocaleString()}` : undefined}
          >
            {kind === "ready"
              ? readyNoticeText(update!)
              : kind === "available"
                ? updateNoticeText(update!)
                : updatedNoticeText(shown!.justUpdated!.version)}
          </span>
          {notesURL && (
            <a href={notesURL} target="_blank" rel="noreferrer" data-testid="app-update-notes" style={linkStyle}>
              What's new
            </a>
          )}
          {kind === "ready" && (
            <Button kind={slot ? "link" : "small"} style={slot ? ON_TINT : undefined} data-testid="app-update-restart" onClick={() => installAndRelaunch().catch(fail("Couldn't restart"))}>
              {restartLabel(update!)}
            </Button>
          )}
          {kind === "available" && (
            <Button
              kind={slot ? "link" : "small"}
              style={slot ? ON_TINT : undefined}
              data-testid="app-update-install"
              onClick={() => installMacAppUpdate().catch(fail("Couldn't open the update"))}
            >
              Install and restart
            </Button>
          )}
          {kind === "updated" ? (
            <Button
              kind="link"
              data-testid="app-update-dismiss"
              style={ON_TINT}
              onClick={() => {
                setShown((prev) => (prev ? { ...prev, justUpdated: null } : prev));
                void dismissJustUpdated();
              }}
            >
              OK
            </Button>
          ) : (
            <Button
              kind="link"
              data-testid="app-update-later"
              style={ON_TINT}
              data-tip="Hide this for a day"
              onClick={() => setDismissal(saveDismissal(update!.version!, Date.now()))}
            >
              Later
            </Button>
          )}
        </div>,
      )}
    </>
  );
}

/**
 * The notice while it shows a Check for Updates result (#739). Its buttons
 * keep the notice's look and take a 24 px target (`pnv-hit-24`) without
 * growing the bar; "Checking…"'s ring stands still under Reduce motion.
 */
function CheckResultNotice({
  result,
  autoInstall,
  inBar,
  onDone,
  fail,
}: {
  result: UpdateCheckResult;
  autoInstall: boolean;
  inBar: boolean;
  onDone: () => void;
  fail: (what: string) => (e: any) => void;
}) {
  const action = checkResultAction(result, autoInstall);
  const kind = inBar ? "link" : "small";
  const style = inBar ? ON_TINT : undefined;
  return (
    <div
      role="status"
      data-testid="app-update-notice"
      data-kind={`check-${result.state}`}
      data-place={inBar ? "bar" : "toolbar"}
      style={{ ...(inBar ? inBarStyle : noticeStyle), ...(result.state === "error" ? errorTint : null) }}
    >
      {result.state === "checking" && <CheckingRing />}
      <span data-testid="app-update-text" data-tip={checkResultTip(result)} style={textStyle}>
        {checkResultText(result, autoInstall)}
      </span>
      {action === "restart" && result.state === "found" && (
        <Button kind={kind} style={style} className="pnv-hit-24" data-testid="app-update-restart"
          onClick={() => installAndRelaunch().catch(fail("Couldn't restart"))}>
          {restartLabel({ available: true, version: result.version })}
        </Button>
      )}
      {action === "install" && (
        <Button kind={kind} style={style} className="pnv-hit-24" data-testid="app-update-install"
          data-tip="Download the update, then restart to finish"
          onClick={() => {
            onDone();
            installMacAppUpdate().catch(fail("Couldn't open the update"));
          }}>
          Install and restart
        </Button>
      )}
      {action === "settings" && (
        <Button kind={kind} style={style} className="pnv-hit-24" data-testid="app-update-open-settings"
          data-tip="Settings ▸ General, where Connect to GitHub is"
          onClick={() => {
            onDone();
            openSettings("general");
          }}>
          Open Settings
        </Button>
      )}
      {result.state !== "checking" && (
        <Button kind="link" style={ON_TINT} className="pnv-hit-24" data-testid="app-update-check-ok"
          data-tip="Hide this" onClick={onDone}>
          OK
        </Button>
      )}
    </div>
  );
}

/** A small turning ring for "Checking…"; `pnv-busy-anim` stands it still under Reduce motion. */
function CheckingRing() {
  return (
    <svg data-testid="app-update-checking-ring" className="pnv-busy-turn pnv-busy-anim" width="10" height="10"
      viewBox="0 0 10 10" aria-hidden="true" style={{ flexShrink: 0 }}>
      <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <path d="M5 1.5 A3.5 3.5 0 0 1 8.5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const noticeStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  flexShrink: 0,
  padding: "2px 4px 2px 10px",
  fontSize: "var(--pnv-fs-12)",
  color: "var(--pnv-text)",
  background: "var(--pnv-primary-tint)",
  border: "1px solid var(--pnv-primary-tint-border)",
  borderRadius: 4,
  whiteSpace: "nowrap",
};

// In the bar under the toolbar: that bar's text size, and no taller than its
// line, so the bar keeps its height (#522).
const inBarStyle: React.CSSProperties = {
  ...noticeStyle,
  fontSize: "var(--pnv-fs-11)",
  padding: "0 2px 0 8px",
  lineHeight: "14px",
  maxHeight: 16,
  marginRight: 10,
};

// On the notice's blue tint the primary blue reads below WCAG AA (3.9:1);
// the deeper blue made for text on a tint passes.
const ON_TINT: React.CSSProperties = { color: "var(--pnv-primary-deep)" };
const linkStyle: React.CSSProperties = { ...ON_TINT, fontSize: "var(--pnv-fs-12)" };

// A long message in plain words stays on one line; the tooltip has it all.
const textStyle: React.CSSProperties = { maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis" };
const errorTint: React.CSSProperties = {
  background: "var(--pnv-danger-tint)",
  borderColor: "var(--pnv-danger-border)",
};
