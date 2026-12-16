/**
 * A question PsyNeuView asks before it writes a condition (#770): how a second
 * one joins the first, which of two contradicting orders to keep, or whether
 * to add one that can never be met. `ask` waits for the answer; null is Cancel.
 * Drawn by components/inspector/scheduling/ScheduleQuestion.tsx.
 */
import { create } from "zustand";
import type { Condition } from "@/utils/schedule";

export interface Choice {
  id: string;
  words: string;
  /** PsyNeuLink's own way of writing it, smaller. */
  code?: string;
  /** What is certain to go wrong with this choice. */
  warning?: string | null;
  /** Why it can't be chosen. */
  blocked?: string;
}

export interface Question {
  title: string;
  /** "Now" and "New", each a condition on a node. */
  cards: { label: string; owner: string; condition: Condition }[];
  text?: string;
  lead?: string;
  choices: Choice[];
  /** The button; "… anyway" when the choice has a warning. */
  action: string;
}

interface State {
  question: Question | null;
  answer: (id: string | null) => void;
  ask: (question: Question) => Promise<string | null>;
}

export const useScheduleQuestion = create<State>((set, get) => ({
  question: null,
  answer: () => {},
  ask: (question) => {
    get().answer(null); // only one at a time
    return new Promise((resolve) => {
      set({
        question,
        answer: (id) => {
          set({ question: null, answer: () => {} });
          resolve(id);
        },
      });
    });
  },
}));
