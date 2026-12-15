/**
 * View server log (#729): Help ▸ View Logs in a browser.
 *
 * Inside the Mac app, View Logs opens the app's own Logs window. A browser
 * has none, so this shows PsyNeuView's own recent log lines from the server
 * (`/api/settings/server-log`): the app's lines only, cleaned of the user's
 * own paths, addresses and secrets (diagnostics privacy). Read-only, with
 * Refresh and Copy. Not offered on a hosted PsyNeuView, whose server log is
 * many people's (the server refuses it there too).
 *
 * Closes the shared ways (#1289): the × in its header, Escape, a click
 * outside, and Close.
 */

import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { Z_DIALOG } from "@/constants/zLayers";
import { Button } from "./Button";
import { DialogHeader } from "./dialog/DialogHeader";
import { useDismiss } from "./dialog/useDismiss";
import { MONO } from "./LineDiffView";

export interface ServerLogLine {
  time: string;
  level: string;
  logger: string;
  message: string;
}

export const useServerLogStore = create<{ open: boolean; show: () => void; hide: () => void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

/** One line as people read it: "12:03:04 INFO sandbox: Model engine restarted". */
export function formatServerLogLine(l: ServerLogLine): string {
  const time = l.time.includes("T") ? l.time.split("T")[1] : l.time;
  const who = l.logger.replace(/^app\.(services\.|api\.)?/, "");
  return `${time} ${l.level} ${who}: ${l.message}`;
}

export async function fetchServerLog(lines = 200): Promise<ServerLogLine[]> {
  const resp = await fetch(`/api/settings/server-log?lines=${lines}`);
  if (!resp.ok) {
    const body = await resp.json().catch(() => null);
    throw new Error(typeof body?.detail === "string" ? body.detail : `HTTP ${resp.status}`);
  }
  return ((await resp.json()).lines ?? []) as ServerLogLine[];
}

/** Drawn by App; renders nothing until View Logs opens it. */
export function ServerLogDialog() {
  const open = useServerLogStore((s) => s.open);
  if (!open) return null;
  return <ServerLog />;
}

function ServerLog() {
  const hide = useServerLogStore((s) => s.hide);
  const [lines, setLines] = useState<ServerLogLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useDismiss(true, hide);

  const load = useCallback(() => {
    setError(null);
    fetchServerLog()
      .then(setLines)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);

  const text = (lines ?? []).map(formatServerLogLine).join("\n");

  return (
    <div
      data-testid="server-log-backdrop"
      style={{
        position: "fixed", inset: 0, zIndex: Z_DIALOG, display: "flex",
        alignItems: "center", justifyContent: "center", background: "var(--pnv-scrim)",
      }}
      onClick={hide}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-log-title"
        data-testid="server-log"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(900px, 94%)", maxHeight: "80%", display: "flex", flexDirection: "column",
          background: "var(--pnv-surface)", borderRadius: 8, boxShadow: "var(--pnv-shadow-dialog)", overflow: "hidden",
        }}
      >
        <DialogHeader title="PsyNeuView server log" titleId="server-log-title" onClose={hide} />
        <div style={{ padding: "6px 16px", fontSize: "var(--pnv-fs-12)", color: "var(--pnv-text-muted)" }}>
          PsyNeuView&apos;s own recent lines, newest last. Your files, email addresses and keys are left out.
        </div>
        <div style={{ flex: 1, minHeight: 120, overflow: "auto", padding: "0 16px 8px" }}>
          {error && <div data-testid="server-log-error" style={{ color: "var(--pnv-danger)", fontSize: "var(--pnv-fs-13)" }}>Couldn&apos;t read the log: {error}</div>}
          {!error && !lines && <div style={{ color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-13)" }}>Loading…</div>}
          {lines && lines.length === 0 && (
            <div data-testid="server-log-empty" style={{ color: "var(--pnv-text-hint)", fontSize: "var(--pnv-fs-13)" }}>
              Nothing logged since the server started.
            </div>
          )}
          {lines && lines.length > 0 && (
            <pre
              data-testid="server-log-lines"
              style={{ margin: 0, fontFamily: MONO, fontSize: "var(--pnv-fs-12)", lineHeight: 1.45, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "var(--pnv-text)" }}
            >
              {text}
            </pre>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "10px 16px", borderTop: "1px solid var(--pnv-border-faint)" }}>
          <Button kind="secondary" onClick={load} data-testid="server-log-refresh" data-tip="Read the newest lines again">
            Refresh
          </Button>
          <Button
            kind="secondary"
            disabled={!lines?.length}
            data-testid="server-log-copy"
            onClick={() => {
              void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false));
            }}
          >
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button kind="primary" onClick={hide} data-testid="server-log-close">
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
