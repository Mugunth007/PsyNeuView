/**
 * The answer to the first-launch offer of PsyNeuView First Steps (#1310), for
 * whatever shows it: the reminder in the tutorials list, the dot that leads to
 * it (on Help ▾, or on Tutorials ▾ while that button is shown, #772), and its
 * setting. One copy, so the dot goes the moment the reminder is dismissed and
 * comes the moment "Maybe later" is chosen.
 *
 * Kept by utils/orientationOffer.ts, which also decides what each answer means.
 */
import { create } from "zustand";
import { clearOfferChoice, readOfferChoice, writeOfferChoice, type OfferChoice } from "@/utils/orientationOffer";

interface State {
  choice: OfferChoice | null;
  /** Remember an answer; null forgets it, so the offer is made again. */
  choose: (choice: OfferChoice | null) => void;
  /** Read it again: another window may have answered. */
  refresh: () => void;
}

export const useOrientationOfferStore = create<State>((set) => ({
  choice: readOfferChoice(),
  choose: (choice) => {
    if (choice === null) clearOfferChoice();
    else writeOfferChoice(choice);
    set({ choice });
  },
  refresh: () => set({ choice: readOfferChoice() }),
}));
