/**
 * The menu bar's two ends (#292, #729): the PsyNeuView ▾ app menu on the left
 * and Help ▾ on the right, matching the Mac app's own menus item for item
 * (PsyNeuView-MacApp#121), as the owner decided on 2026-12-11:
 *
 *   PsyNeuView ▾  ⚙  File ▾  Edit ▾  View ▾  Tutorials ▾•          Help ▾
 *
 * PsyNeuView ▾, in order:
 *   About PsyNeuView        Settings ▸ About, with the versions on a second line
 *   Check for Updates…      the Mac app only: its Check for App Updates…
 *   Restart to update to X   the Mac app only, while there is an update: install
 *                           it, restart when it has downloaded, cancel that, or
 *                           try again, whichever fits (PsyNeuView-MacApp#130)
 *   Settings…               ⌘, (in the Mac app; the ⚙ beside it stays as a one-click way in)
 *   ─────
 *   Restart PsyNeuView      the Mac app only: the server and this page, asking
 *                           first about unsaved changes
 *   Restart model engine
 *
 * Help ▾, in order:
 *   Tutorials and walkthroughs   opens the Tutorials menu (first: tutorials matter)
 *   ─────
 *   Keyboard Shortcuts           the read-only reference (also ⌘/ and "?")
 *   View Logs                    the Mac app's Logs window; in a browser,
 *                                PsyNeuView's own server log (not on a hosted one)
 *   Report a Problem…            in the Mac app, Settings ▸ Problem reports, with
 *                                Start a report…; in a browser, Settings ▸ About,
 *                                where Download diagnostics is
 *
 * Both are menus of the bar (#712): hover-switching, the arrow keys (which
 * skip the dividers) and the 24 px rows, through useMenuBarMenu and MenuItem.
 * Each item shows only where it can work: the Mac app's through its settings
 * bridge, and only when the app says it can (an older app can't).
 */

import { useEffect, useState, type CSSProperties } from "react";
import { MENU_PANEL_STYLE, MenuItem, MenuSeparator, useMenuBarMenu } from "./menuBar";
import { toggleColours } from "@/components/common/toolbarStyles";
import { openSettings } from "@/components/common/settings/sections";
import { checkForAppUpdatesNow } from "@/stores/appUpdateCheckStore";
import { useAppUpdateProgressStore } from "@/stores/appUpdateProgressStore";
import { updateMenuItem } from "@/utils/appUpdateNotice";
import { runUpdateStep } from "@/utils/restartToUpdate";
import { displayBinding } from "@/shortcuts/binding";
import { openShortcutsReference } from "@/shortcuts/reference";
import { useResolvedShortcuts } from "@/shortcuts/useAppShortcuts";
import { hasSettingsBridge, macAppCan, runMacAppAction, type MacAppAction } from "@/utils/macAppSettings";
import { record as recordActivity } from "@/utils/activityLog";
import { restartModelEngine } from "@/utils/modelEngine";
import { restartPsyNeuView } from "@/utils/restartPsyNeuView";
import { fetchServerInfo } from "@/utils/diagnostics";
import { versionsLine } from "@/utils/versionsLine";
import { useMacAppSettings } from "@/components/common/MacAppSettingsSection";
import { useServerLogStore } from "@/components/common/ServerLogDialog";
import { useNotificationStore } from "@/stores/notificationStore";
import type { SettingsInfo } from "@/components/common/settings/types";

/** Asks the Tutorials menu to open, for Help ▸ Tutorials and walkthroughs. */
export const OPEN_TUTORIALS_MENU = "psyneuview:open-tutorials-menu";

/** `/api/settings/info`, read the first time a menu opens (for the versions and the deployment). */
function useServerInfo(open: boolean): SettingsInfo | null {
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  useEffect(() => {
    if (!open || info) return;
    let live = true;
    fetchServerInfo()
      .then((i) => live && setInfo(i))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open, info]);
  return info;
}

/** Run a Mac app action; say why when the app can't. */
function runOnMac(action: MacAppAction) {
  runMacAppAction(action).catch((e) =>
    useNotificationStore.getState().addNotification("error", String((e as Error)?.message ?? e)),
  );
}

const PANEL: CSSProperties = { ...MENU_PANEL_STYLE, position: "absolute", top: "calc(100% + 4px)", minWidth: 240 };

/** PsyNeuView ▾, the app menu: what used to be the toolbar's "PsyNeuView" word. */
export function AppMenu() {
  const { open, setOpen, ref, triggerProps, onMenuKeyDown } = useMenuBarMenu("app", () =>
    recordActivity("menu", "PsyNeuView menu opened"),
  );
  const inMacApp = hasSettingsBridge();
  const { settings: mac } = useMacAppSettings();
  const updateItem = updateMenuItem(useAppUpdateProgressStore((s) => s.progress), mac?.appUpdate);
  const info = useServerInfo(open);
  const versions = versionsLine({
    app: mac?.app?.version,
    psyneuview: info?.psyneuview.version,
    psyneulink: info?.psyneulink.version,
  });

  const choose = (what: string, action: () => void) => () => {
    recordActivity("menu", `PsyNeuView ▸ ${what}`);
    setOpen(false);
    action();
  };

  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block", flexShrink: 0 }}>
      <button
        {...triggerProps}
        // The size of the bar's other menus (File ▾ and the rest), so it
        // stands level with them; bold, as the name it was.
        style={{
          fontSize: "var(--pnv-fs-13)",
          fontWeight: 700,
          padding: "4px 10px",
          cursor: "pointer",
          ...toggleColours(open),
          borderRadius: 4,
          whiteSpace: "nowrap",
        }}
        data-tip="About PsyNeuView, updates, Settings and restarting"
        data-testid="app-menu-button"
      >
        PsyNeuView {"▾"}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="PsyNeuView"
          data-testid="app-menu-list"
          data-pnv-menu="PsyNeuView"
          onKeyDown={onMenuKeyDown}
          style={{ ...PANEL, left: 0 }}
        >
          <MenuItem
            testId="app-menu-about"
            label={
              <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-start" }}>
                About PsyNeuView
                {versions && (
                  <span data-testid="app-menu-about-detail" style={{ fontSize: "var(--pnv-fs-11)", color: "var(--pnv-text-faint)" }}>
                    {versions}
                  </span>
                )}
              </span>
            }
            tip={versions ? `About PsyNeuView: ${versions}` : "Versions and links (Settings ▸ About)"}
            onSelect={choose("About PsyNeuView", () => openSettings("about"))}
          />
          {macAppCan(mac, "checkNow") && (
            <MenuItem
              testId="app-menu-check-updates"
              label="Check for Updates…"
              tip="Look for a new version of the PsyNeuView app now"
              onSelect={choose("Check for Updates…", () => void checkForAppUpdatesNow())}
            />
          )}
          {updateItem && (
            <MenuItem
              testId="app-menu-update"
              label={updateItem.label}
              tip="The same as the update notice; asks first about unsaved changes before restarting"
              onSelect={choose(updateItem.label, () => runUpdateStep(updateItem.step, mac?.appUpdate?.version, !!mac?.autoInstallUpdates))}
            />
          )}
          <MenuItem
            testId="app-menu-settings"
            label="Settings…"
            // ⌘, is the Mac app's menu key; a browser keeps ⌘, for its own settings.
            keys={inMacApp ? "⌘," : undefined}
            tip="PsyNeuView's Settings (the ⚙ beside this menu too)"
            onSelect={choose("Settings…", () => openSettings())}
          />
          <MenuSeparator />
          {macAppCan(mac, "restartPsyNeuView") && (
            <MenuItem
              testId="app-menu-restart-psyneuview"
              label="Restart PsyNeuView"
              tip="Restart the PsyNeuView server and reload this window; asks first about unsaved changes"
              onSelect={choose("Restart PsyNeuView", () => void restartPsyNeuView())}
            />
          )}
          <MenuItem
            testId="app-menu-restart-engine"
            label="Restart model engine"
            tip="Start the processes that build and run models afresh, if a model error seems stuck"
            onSelect={choose("Restart model engine", () => void restartModelEngine())}
          />
        </div>
      )}
    </div>
  );
}

export function HelpMenu() {
  // The last of the menu bar's menus (#712): hovering from Tutorials opens it,
  // and the arrow keys reach it.
  const { open, setOpen, ref, triggerProps, onMenuKeyDown } = useMenuBarMenu("help", () =>
    recordActivity("menu", "Help menu opened"),
  );
  const inMacApp = hasSettingsBridge();
  const { settings: mac } = useMacAppSettings();
  const info = useServerInfo(open);
  const hosted = info?.deployment?.mode === "hosted";
  const showServerLog = useServerLogStore((st) => st.show);

  const shortcuts = useResolvedShortcuts();
  const referenceKey = (() => {
    const s = shortcuts.find((x) => x.id === "help.shortcuts");
    return s ? displayBinding(s.binding) : "";
  })();

  const choose = (what: string, action: () => void) => () => {
    recordActivity("menu", `Help ▸ ${what}`);
    setOpen(false);
    action();
  };

  // The app's Logs window; in a browser, the server's own lines. Not on a
  // hosted PsyNeuView, whose log is many people's.
  const logs = inMacApp
    ? macAppCan(mac, "openLogs") && { tip: "Open the Mac app's Logs window: the server's output and the app's own lines", run: () => runOnMac("openLogs") }
    : !hosted && { tip: "PsyNeuView's own recent server log lines (no files or personal details)", run: showServerLog };

  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block", marginLeft: "auto" }}>
      <button
        {...triggerProps}
        style={{
          fontSize: "var(--pnv-fs-13)",
          padding: "4px 10px",
          cursor: "pointer",
          ...toggleColours(open),
          borderRadius: 4,
        }}
        data-tip="Tutorials, keyboard shortcuts, logs and reporting a problem"
        data-testid="help-menu-button"
      >
        Help {"▾"}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Help"
          data-testid="help-menu-list"
          data-pnv-menu="Help"
          onKeyDown={onMenuKeyDown}
          // Right-aligned: the button sits at the toolbar's right-hand end.
          style={{ ...PANEL, right: 0 }}
        >
          <MenuItem
            testId="help-menu-tutorials"
            label="Tutorials and walkthroughs"
            tip="Guided walkthroughs (also the Tutorials menu)"
            onSelect={choose("Tutorials and walkthroughs", () => window.dispatchEvent(new CustomEvent(OPEN_TUTORIALS_MENU)))}
          />
          <MenuSeparator />
          <MenuItem
            testId="help-menu-shortcuts"
            label="Keyboard Shortcuts"
            keys={referenceKey}
            tip="Every keyboard shortcut, and which ones you have changed"
            onSelect={choose("Keyboard Shortcuts", openShortcutsReference)}
          />
          {logs && <MenuItem testId="help-menu-logs" label="View Logs" tip={logs.tip} onSelect={choose("View Logs", logs.run)} />}
          <MenuItem
            testId="help-menu-report"
            label="Report a Problem…"
            tip={
              inMacApp
                ? "Start a report, and how the app's Report a Problem… sends it (Settings ▸ Problem reports)"
                : "Download diagnostics to send with a problem report (Settings ▸ About)"
            }
            onSelect={choose("Report a Problem…", () => openSettings(inMacApp ? "reports" : "about"))}
          />
        </div>
      )}
    </div>
  );
}
