/**
 * The versions at a glance (#729): "app 0.6.21, PsyNeuView 0.6.28,
 * PsyNeuLink 0.21.0.0", for Help ▸ About PsyNeuView's row, and the text
 * Settings ▸ About's Copy versions copies in a browser (inside the Mac app it
 * copies the app's own About text, so the two never differ).
 */

export interface Versions {
  /** The Mac app's version; absent in a browser. */
  app?: string | null;
  psyneuview?: string | null;
  psyneulink?: string | null;
}

/** "app 0.6.21, PsyNeuView 0.6.28, PsyNeuLink 0.21.0.0", leaving out what isn't known. */
export function versionsLine(v: Versions): string {
  const parts: string[] = [];
  if (v.app) parts.push(`app ${v.app}`);
  if (v.psyneuview) parts.push(`PsyNeuView ${v.psyneuview}`);
  if (v.psyneulink) parts.push(`PsyNeuLink ${v.psyneulink}`);
  return parts.join(", ");
}

/**
 * Copy versions in a browser: the same facts About shows, one per line, in
 * the native About's order. Paths are left out but for PsyNeuView's own.
 */
export function browserVersionReport(f: {
  psyneuview: string | null;
  commit?: string | null;
  psyneulink: string | null;
  psyneulinkSource?: string | null;
  mdf?: string | null;
  runningFrom?: string | null;
  page?: string | null;
}): string {
  const lines = [
    `PsyNeuView ${f.psyneuview ?? "(unknown)"}${f.commit && f.commit !== "unknown" ? `, commit ${f.commit}` : ""}`,
    f.psyneulink ? `PsyNeuLink ${f.psyneulink}${f.psyneulinkSource ? `, ${f.psyneulinkSource}` : ""}` : "PsyNeuLink not installed",
  ];
  if (f.mdf) lines.push(`ModECI MDF ${f.mdf}`);
  if (f.runningFrom) lines.push(`Running from ${f.runningFrom}`);
  if (f.page) lines.push(`Page built from ${f.page}`);
  return lines.join("\n");
}
