/**
 * The autosave status beside the model name (#1347): "Autosaved 12 s ago",
 * "Autosave waiting: code has an error", "Autosave paused: file changed on
 * disk". Nothing at all while autosave is off, the default.
 *
 * Only what needs attention is on the bar by default (#599): autosave that is
 * paused, waiting or didn't save. The normal states are in the model card.
 * With Show tags beside the model name on, every state is here, as before.
 *
 * It also runs autosave's timer (useAutosave), since it is mounted once, for
 * the open model, whether or not it shows anything. Errors are not shown
 * here: an autosave that fails says so the way a manual Save does, and this
 * only notes that it didn't save.
 */

import { useEffect, useState } from "react";
import { openSettings } from "@/components/common/settings/sections";
import { chip, mark, useBadgesCompact } from "./badgeChip";
import { currentAutosaveInputs, useAutosave } from "@/hooks/useAutosave";
import { useAutosaveStore } from "@/stores/autosaveStore";
import { useEditLockStore } from "@/stores/editLockStore";
import { useExternalChangeStore } from "@/stores/externalChangeStore";
import { useModelStore } from "@/stores/modelStore";
import { useModelTagsStore } from "@/stores/modelTagsStore";
import { usePnlSourceStore } from "@/stores/pnlSourceStore";
import { autosaveBlock, autosaveShort, autosaveStatus, autosaveTooltip } from "@/utils/autosave";

/** What autosave is doing for the open model: here, and in the model card (#599). */
export function useAutosaveStatus() {
  const enabled = useAutosaveStore((s) => s.enabled);
  const seconds = useAutosaveStore((s) => s.seconds);
  const due = useAutosaveStore((s) => s.due);
  const autosaving = useAutosaveStore((s) => s.autosaving);
  const lastAutosaved = useAutosaveStore((s) => s.lastAutosaved);
  const lastFailedPath = useAutosaveStore((s) => s.lastFailedPath);
  // Subscribed so the status follows every input the rules read.
  useAutosaveStore((s) => s.diskChangedPath);
  useAutosaveStore((s) => s.savesInFlight);
  useEditLockStore((s) => s.mode);
  usePnlSourceStore((s) => s.status);
  useExternalChangeStore((s) => s.pending);
  const filePath = useModelStore((s) => s.filePath);
  const dirty = useModelStore((s) => s.source !== s.savedSource);
  useModelStore((s) => s.modelError);
  useModelStore((s) => s.lastGoodSource);
  useModelStore((s) => s.bundleOrigin);

  const lastAt = lastAutosaved && lastAutosaved.filePath === filePath ? lastAutosaved.at : null;

  // "12 s ago" has to move.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled || lastAt === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [enabled, lastAt]);

  const block = autosaveBlock(currentAutosaveInputs());
  const status = autosaveStatus({
    enabled,
    block,
    dirty,
    due,
    autosaving,
    lastAutosavedAt: lastAt,
    lastFailed: lastFailedPath !== null && lastFailedPath === filePath,
    now: Math.max(now, lastAt ?? 0),
  });
  return { enabled, seconds, block, status };
}

export function AutosaveStatus({ cardOpen, onToggleCard }: { cardOpen: boolean; onToggleCard: () => void }) {
  // A chip in the badge column beside the model title (#522).
  const compact = useBadgesCompact();
  const tags = useModelTagsStore((s) => s.shown);
  useAutosave();
  const { seconds, block, status } = useAutosaveStatus();
  if (!status) return null;

  const warning = status.tone === "warning";
  if (!tags) {
    if (!warning) return null;
    return (
      <button
        type="button"
        data-testid="autosave-status"
        data-tone={status.tone}
        data-opens-model-card
        aria-haspopup="dialog"
        aria-expanded={cardOpen}
        onClick={onToggleCard}
        {...mark(
          compact,
          status.text,
          autosaveShort(status.text),
          "var(--pnv-warning-tag-text)",
          autosaveTooltip(seconds, block, "Click for details."),
        )}
      />
    );
  }

  return (
    <button
      type="button"
      data-testid="autosave-status"
      data-tone={status.tone}
      onClick={() => openSettings("general")}
      {...chip(
        compact,
        status.text,
        undefined,
        { background: "none", cursor: "pointer", color: warning ? "var(--pnv-warning-tag-text)" : "var(--pnv-text-hint)" },
        autosaveTooltip(seconds, block),
      )}
    />
  );
}
