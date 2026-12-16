/**
 * The scheduling conditions the PsyNeuLink in use has (#770), asked for once,
 * and again when the model was built by another version. Until it comes, a
 * condition shows as its code.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { useModelStore } from "./modelStore";
import type { Catalog } from "@/utils/schedule";

interface State {
  catalog: Catalog | null;
  load: () => Promise<void>;
}

let asking: Promise<void> | null = null;

export const useConditionCatalogStore = create<State>((set) => ({
  catalog: null,
  load: () => {
    asking ??= fetch("/api/scheduling/conditions")
      .then(async (r) => {
        if (r.ok) set({ catalog: (await r.json()) as Catalog });
      })
      .catch(() => {})
      .finally(() => {
        asking = null;
      });
    return asking;
  },
}));

/** The list as it is now, for code outside a component. */
export const currentCatalog = () => useConditionCatalogStore.getState().catalog;

/** The list, asked for on first use while a model is open. */
export function useConditionCatalog(): Catalog | null {
  const catalog = useConditionCatalogStore((s) => s.catalog);
  const load = useConditionCatalogStore((s) => s.load);
  const version = useModelStore((s) => s.diagnostics?.pnlVersion as string | undefined);
  useEffect(() => {
    if (version && catalog?.pnlVersion !== version) void load();
  }, [version, catalog, load]);
  return catalog;
}
