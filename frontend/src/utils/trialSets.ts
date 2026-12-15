// Trial sets written into the model's code (#673): the calls the Run and Learn
// tabs and the Inspector share. A set is a module-level dict in the shape
// PsyNeuLink takes (#1216); every change to one is one code edit through
// /api/model/structural-change, recorded first, so one Undo takes it back.

import { create } from "zustand";
import type { InputSet } from "@/types/model";
import { useModelStore } from "@/stores/modelStore";
import { recordAction } from "@/utils/history";
import { modelViewOptions } from "@/utils/showGraphLoadRequest";
import type { TrialInput } from "@/utils/pnlLabels";

/** Where the docs page the hint links to is read. */
export const TRIAL_SETS_DOC = "https://github.com/jonhanke-nam/PsyNeuView/blob/devel/docs/trials-and-trial-sets.md";

/** A node a set gives values to, as the import and export read it. */
export interface TrialSetNode {
  varName: string;
  name: string;
  role: "input" | "target";
  /** One per input port: its name, its size, and its labels' values. */
  ports: { name?: string; size: number; labels?: Record<string, number[]> }[];
}

/** What a tab's trials are, ready to save as a set. */
export interface TrialsPayload {
  inputs: Record<string, TrialInput[]>;
  targets?: Record<string, number[][]>;
  epochs?: number;
}

/** What an import read, as `/api/trial-sets/parse` answers. */
export interface ParsedTrials {
  inputs: Record<string, TrialInput[]>;
  targets: Record<string, number[][]>;
  epochs: number | null;
  trials: number;
  errors: { row: number | null; column: string | null; message: string }[];
  header: string[];
  rows: string[][];
  filename: string;
}

const PY_WORDS = new Set(
  ("False None True and as assert async await break class continue def del elif else except finally for " +
    "from global if import in is lambda nonlocal not or pass raise return try while with yield match case type _")
    .split(" "),
);

/**
 * Why `name` can't be a new set's name, or null. The backend checks again
 * against the whole file; this answers while the name is typed.
 */
export function setNameProblem(name: string, taken: Iterable<string>): string | null {
  const n = name.trim();
  if (!n) return "Give the set a name.";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) {
    return "Use letters, digits and _ only, and don't start with a digit.";
  }
  if (PY_WORDS.has(n)) return `“${n}” is a Python word; choose another name.`;
  if (n.startsWith("_")) return "A name starting with _ is hidden from the Run and Learn tabs.";
  for (const t of taken) if (t === n) return `The code already uses the name “${n}”.`;
  return null;
}

/** A name not yet used: `base`, else `base_2`, `base_3`, … */
export function freeName(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** The names a new set can't take: the code's variables and the sets'. */
export function takenNames(): string[] {
  const { lineMap, inputSets } = useModelStore.getState();
  return [...Object.keys(lineMap), ...inputSets.map((s) => s.name)];
}

/**
 * Make one change to a set in the code: one write, one Undo step. Null when
 * it was made, else what went wrong (the code is then as it was).
 */
export async function changeTrialSet(
  changes: Record<string, unknown>,
  description: string,
): Promise<string | null> {
  const { filePath } = useModelStore.getState();
  if (!filePath) return "No model is open";
  try {
    // The write is made to the file on disk; unsaved typing must reach it first.
    await useModelStore.getState().flushBuffer();
    recordAction(description);
    const resp = await fetch("/api/model/structural-change", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file_path: filePath, changes, ...modelViewOptions() }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) return typeof data.detail === "string" ? data.detail : "The code couldn't be changed";
    const store = useModelStore.getState();
    store.setSource(data.source);
    store.loadModelFromServer(data.model, data.layout);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

/** Read trials from a file's text (a browser) or its path (the Mac app's picker). */
export async function parseTrialsFile(req: {
  text?: string;
  path?: string;
  filename?: string;
  nodes: TrialSetNode[];
  kind: InputSet["kind"];
}): Promise<ParsedTrials> {
  const resp = await fetch("/api/trial-sets/parse", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(typeof data.detail === "string" ? data.detail : "The file couldn't be read");
  return data as ParsedTrials;
}

/** A set's trials as CSV, YAML or JSON text. */
export async function exportTrialsText(req: {
  format: "csv" | "yaml" | "json";
  kind: InputSet["kind"];
  name?: string;
  nodes: TrialSetNode[];
  inputs: Record<string, unknown>;
  targets?: Record<string, unknown>;
  epochs?: number;
}): Promise<string> {
  const resp = await fetch("/api/trial-sets/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(typeof data.detail === "string" ? data.detail : "The trials couldn't be written");
  return data.text as string;
}

/** The set's entry for a node: its exact name, or the name plus a session suffix. */
function hasEntry(values: Record<string, unknown> | undefined, name: string): number | null {
  if (!values) return null;
  const key = values[name] ? name : Object.keys(values).find((k) => name.startsWith(`${k}-`));
  return key ? ((values[key] as unknown[])?.length ?? 0) : null;
}

/** The sets that give `nodeName` values, with how many trials each (#673, the Inspector). */
export function setsForNode(
  sets: InputSet[],
  nodeName: string,
): { set: InputSet; trials: number; as: "input" | "target" }[] {
  const out: { set: InputSet; trials: number; as: "input" | "target" }[] = [];
  for (const set of sets) {
    const asInput = hasEntry(set.inputs, nodeName);
    if (asInput !== null) {
      out.push({ set, trials: asInput, as: "input" });
      continue;
    }
    const asTarget = hasEntry(set.targets, nodeName);
    if (asTarget !== null) out.push({ set, trials: asTarget, as: "target" });
  }
  return out;
}

/**
 * The trials a run sends, as one string: what makes results current (#673).
 * The trials, not the set's name: another set with other trials makes the
 * results out of date, while the same trials under another name (a set
 * just saved, or "Typed trials") leave them as they are, still accurate.
 */
export function inputsKey(inputs: Record<string, TrialInput[]>): string {
  return JSON.stringify(inputs);
}

/**
 * A request to open a set in its tab, from the Inspector (#673). App shows
 * the tab; the tab takes the request and chooses the set.
 */
interface OpenSetRequest {
  kind: InputSet["kind"];
  name: string;
  /** Distinguishes asking twice for the same set. */
  n: number;
}

export const useTrialSetRequest = create<{
  request: OpenSetRequest | null;
  open: (kind: InputSet["kind"], name: string) => void;
  done: () => void;
}>((set) => ({
  request: null,
  open: (kind, name) => set((s) => ({ request: { kind, name, n: (s.request?.n ?? 0) + 1 } })),
  done: () => set({ request: null }),
}));
