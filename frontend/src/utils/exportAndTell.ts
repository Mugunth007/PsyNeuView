/**
 * Export a file and tell the user what happened (PsyNeuView-MacApp#135):
 * where it went, or why it didn't. Cancel says nothing.
 */

import { useNotificationStore } from "@/stores/notificationStore";
import { exportFile, ExportUnsupported, type ExportOutcome } from "./exportFile";
import { track } from "./pendingWork";
import { copyToClipboard } from "./revealPath";

/**
 * `what` names it in a failure: "the trained weights", "the diary". Returns
 * null when it failed, and "unsupported" when the Mac app is too old to save
 * it, where trying again can't help. The user has been told either way.
 */
export async function exportAndTell(
  what: string,
  name: string,
  contents: string | Blob,
  mime?: string,
): Promise<ExportOutcome | { status: "unsupported" } | null> {
  const tell = useNotificationStore.getState().addNotification;
  try {
    const outcome = await track("export", exportFile(name, contents, mime));
    if (outcome.status === "saved") tell("success", `Saved ${outcome.name} in ${outcome.folder}.`);
    else if (outcome.status === "downloaded") tell("success", `Downloaded ${outcome.name}.`);
    return outcome;
  } catch (e) {
    // An app too old to save it can still copy text.
    const text = e instanceof ExportUnsupported && typeof contents === "string" ? contents : null;
    tell(
      "error",
      `Couldn't export ${what}: ${e instanceof Error ? e.message : e}`,
      text === null
        ? undefined
        : {
            action: {
              label: "Copy it instead",
              testId: "export-copy-instead",
              onClick: () =>
                void copyToClipboard(text).then(
                  () => tell("success", `Copied ${what}.`),
                  () => tell("error", `Couldn't copy ${what}.`),
                ),
            },
          },
    );
    return e instanceof ExportUnsupported ? { status: "unsupported" } : null;
  }
}
