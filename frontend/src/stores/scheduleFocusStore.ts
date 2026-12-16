/**
 * Bringing a Scheduling section into view (#770): the mark on a node opens the
 * Inspector at that node's, and "See the whole model's schedule" at the
 * composition's. `at` changes each time, so asking twice scrolls twice.
 */
import { create } from "zustand";
import { runCommand } from "@/shortcuts/commands";

interface State {
  /** The node's name in its schedule; null for a composition's own. */
  node: string | null;
  at: number;
  show: (node: string | null) => void;
}

export const useScheduleFocus = create<State>((set) => ({
  node: null,
  at: 0,
  show: (node) => {
    runCommand("inspector.focus");
    set((s) => ({ node, at: s.at + 1 }));
  },
}));
