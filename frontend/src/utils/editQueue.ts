/**
 * Edits of the model's code run one at a time, and Undo waits its turn (#784).
 *
 * An edit is on its way from the press until the server's reply is loaded.
 * Undo pressed in between took back the step before it, the code typed last,
 * and the reply then landed on top: the edit stayed and the typed code was gone.
 */

let last: Promise<unknown> = Promise.resolve();
let pending = 0;

/** Run `edit` after every edit asked for before it. */
export function inTurn<T>(edit: () => Promise<T>): Promise<T> {
  pending++;
  const run = last.then(edit).finally(() => { pending--; });
  last = run.catch(() => undefined);
  return run;
}

/**
 * Take a step of History in its turn: now when no edit is on its way, else
 * after those asked for so far, and before any asked for later.
 */
export function afterEdits(move: () => Promise<void>): Promise<void> {
  return pending > 0 ? last.then(move) : move();
}
