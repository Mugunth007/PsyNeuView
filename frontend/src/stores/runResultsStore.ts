import { create } from "zustand";
import type { TrialInput } from "@/utils/pnlLabels";
import type { RunCounts } from "@/utils/schedule";
import type { ComputedFrom, InputKey } from "./computedFrom";

// The latest completed run's results, hoisted out of RunPanel's local state so
// other surfaces (e.g. the Inspector's per-node Trajectory card #465) can read
// them without prop-drilling. Cleared on model swap by RunPanel's filePath
// effect so a stale trajectory doesn't render for the next model (#433).
export interface RunResults {
  results: { trial: number; output: number[][] }[];
  // One friendly name per output vector (output_CIM port), same across trials
  // (#632). Absent on older backends — callers fall back to `output[i]`.
  outputNames?: string[];
  logs: Record<string, { trials: number[]; values: number[][][] }>;
  numTrials: number;
  // #770: how often each node ran in each trial, by composition, counted by
  // PsyNeuLink's schedulers. Null when the run kept no count (compiled, PyTorch).
  runCounts?: RunCounts[] | null;
  // #459: each labelled node's output labels, per trial and output port.
  nodeOutputLabels?: Record<string, string[][][]>;
  // #540: the inputs the run was sent, by input node varName: numbers, or the
  // label typed for a trial. Set by the Run panel, not the backend.
  trialInputs?: Record<string, TrialInput[]>;
  // #337: which version of the model this run ran — a hash of the source text
  // at run time, and the composition. Set by the Run panel, not the backend.
  sourceHash?: string;
  compositionName?: string;
  // The composition chosen in the app when the run started (activeComposition),
  // compared like with like to tell when another one is chosen. Null when none
  // was chosen, which never counts as a switch.
  chosenComposition?: string | null;
  // #674: everything this run was computed from (code, composition, inputs,
  // run settings), as versions. Set by the Run panel; `runStaleness` checks
  // it with the one currency check, `changedInputs`.
  computedFrom?: ComputedFrom;
}

interface RunResultsState {
  results: RunResults | null;
  /**
   * How many runs have completed this session.
   *
   * Trial counts cannot express "run it again": a second run of the same model
   * produces the same number of trials. A guided walkthrough that teaches
   * "change a parameter and re-run" needs to tell the two runs apart (#1181).
   */
  runCount: number;
  /**
   * #337: the open model's source no longer matches the one the results ran.
   * Kept current by `stores/runStaleness.ts`; Undo back to the run's exact
   * source makes it false again.
   */
  stale: boolean;
  /** #674: which inputs changed since the run, first named first. Empty when current. */
  staleBecause: InputKey[];
  /**
   * #674: the Run panel's "Run again", registered while it is mounted, so the
   * out-of-date note on another view (the trace bar, Run State) can offer the
   * same one action. Null when there is no Run panel to run from.
   */
  runAgain: (() => void) | null;
  setRunAgain: (fn: (() => void) | null) => void;
  setResults: (r: RunResults | null) => void;
  clearResults: () => void;
  setStale: (stale: boolean, because?: InputKey[]) => void;
}

export const useRunResults = create<RunResultsState>((set) => ({
  results: null,
  runCount: 0,
  stale: false,
  staleBecause: [],
  runAgain: null,
  setRunAgain: (fn) => set({ runAgain: fn }),
  setResults: (r) =>
    set((s) => ({ results: r, stale: false, staleBecause: [], runCount: r ? s.runCount + 1 : s.runCount })),
  clearResults: () => set({ results: null, stale: false, staleBecause: [] }),
  setStale: (stale, because) => set({ stale, staleBecause: stale ? because ?? ["code"] : [] }),
}));
