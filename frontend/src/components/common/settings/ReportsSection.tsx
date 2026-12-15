/**
 * Settings ▸ Problem reports: how Report a Problem sends a report. (#1295)
 *
 * The Mac app's section: it is listed only when the pnvSettings bridge is
 * present (sections.ts, `macAppOnly`), and its two settings are the app's
 * (PsyNeuView-MacApp#202). Open from the start, since the section is its
 * own. Start a report… opens the app's Report a Problem window, which adds
 * a screenshot and the server log (#729, PsyNeuView-MacApp#121).
 */

import { hasSettingsBridge } from "@/utils/macAppSettings";
import { MacAppProblemReports } from "../MacAppSettingsSection";
import { StartReportButton } from "./MacAppActions";
import { mutedStyle } from "./shared";

export function ReportsSection() {
  if (!hasSettingsBridge()) return null;
  return (
    <>
      <MacAppProblemReports defaultFolded={false} />
      <StartReportButton />
      <div style={mutedStyle}>
        <strong>Start a report…</strong>, or <strong>Help ▸ Report a Problem…</strong> in the menu bar, makes a report: a screenshot, the versions, the last log
        lines and your description, saved to Downloads and ready to send.
      </div>
    </>
  );
}
