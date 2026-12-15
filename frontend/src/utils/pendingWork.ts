/**
 * Work a restart has to let finish first: a file being exported (its save
 * panel may still be asking where; PsyNeuView-MacApp#135) and an entry on its
 * way to the diary (#616). Restart PsyNeuView and Restart to update wait for
 * both, so neither is cut off (utils/restartPsyNeuView.ts, restartToUpdate.ts).
 */

type Kind = "export" | "diary";

const pending: Record<Kind, Set<Promise<unknown>>> = { export: new Set(), diary: new Set() };

/** Count `work` as under way until it ends, either way. Returns it. */
export function track<T>(kind: Kind, work: Promise<T>): Promise<T> {
  const end = () => void pending[kind].delete(work);
  pending[kind].add(work);
  work.then(end, end);
  return work;
}

export const underWay = (kind: Kind): boolean => pending[kind].size > 0;

/** Resolves when none is under way, or after `limitMs`. */
export async function settled(kind: Kind, limitMs?: number): Promise<void> {
  const all = async () => {
    while (pending[kind].size) await Promise.allSettled(pending[kind]);
  };
  if (limitMs === undefined || !underWay(kind)) return all();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => (timer = setTimeout(resolve, limitMs)));
  await Promise.race([all(), limit]);
  clearTimeout(timer);
}
