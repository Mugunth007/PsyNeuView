/**
 * The one way the page gives the user a file (PsyNeuView-MacApp#135).
 *
 * In a browser that is an ordinary download. In the Mac app the same link
 * opens the Mac's save panel, and the app says where the file went. The app
 * has to be ready for it: before #135 its window *opened* a JSON, CSV or text
 * file in place of PsyNeuView, and reloaded the page for a zip, dropping what
 * was open either way. So the link is clicked only once the app has said it is
 * ready, and an older app throws `ExportUnsupported` with the page untouched.
 *
 * Nothing else may start a download: `exportGuard.test.ts` fails if it does.
 * Most callers want `exportAndTell`, which also tells the user what happened.
 *
 * The messages (the app's half: Services/PageExport.swift), on `pnvFile`:
 *   { op: "export", id }        -> { ready: true } | { busy: true }, before the click
 *   { op: "exportResult", id }  -> { saved: true, name, folder, path } | { canceled: true },
 *                                  after it; rejects with words for the user
 */

export type ExportOutcome =
  /** The Mac app wrote it; `folder` starts with ~ where it can. */
  | { status: "saved"; name: string; folder: string; path: string }
  /** The browser has it, and shows its own progress. */
  | { status: "downloaded"; name: string }
  /** Cancel in the save panel, or a panel was already asking. */
  | { status: "canceled" };

/** The Mac app is from before #135 and can't save a file the page made. */
export class ExportUnsupported extends Error {
  constructor() {
    super("This version of the Mac app can't save exported files. Update the PsyNeuView app to export.");
    this.name = "ExportUnsupported";
  }
}

/** A plain file name: never a path, nothing hidden, no invisible characters. */
export function cleanFileName(raw: string): string {
  const name = (raw.split(/[\\/]/).filter(Boolean).pop() ?? "")
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")
    .replace(/:/g, "-")
    .replace(/^[.\s]+/, "")
    .trim();
  return name || "export";
}

const bridge = () => (window as any).webkit?.messageHandlers?.pnvFile;

let exports = 0;

/** How long a browser may take to read the file after the click. */
const KEEP_MS = 60_000;

/** Click a download link; the returned function lets the contents go. */
function clickLink(file: Blob, name: string): () => void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return () => URL.revokeObjectURL(url);
}

/**
 * Give the user `contents` as a file called `name`. Resolves once the file is
 * written (Mac app) or handed to the browser; throws with words for the user.
 * `mime` is for text; a Blob has its own type.
 */
export async function exportFile(name: string, contents: string | Blob, mime = "text/plain"): Promise<ExportOutcome> {
  const file = typeof contents === "string" ? new Blob([contents], { type: mime }) : contents;
  const clean = cleanFileName(name);
  const app = bridge();
  if (!app) {
    const release = clickLink(file, clean);
    setTimeout(release, KEEP_MS);
    return { status: "downloaded", name: clean };
  }

  const id = `${Date.now()}-${++exports}`;
  let ready: any;
  try {
    ready = await app.postMessage({ op: "export", id });
  } catch (e: any) {
    if (/unknown op/i.test(String(e?.message ?? e))) throw new ExportUnsupported();
    throw e;
  }
  if (ready?.busy === true) return { status: "canceled" };
  if (ready?.ready !== true) throw new ExportUnsupported();

  const release = clickLink(file, clean);
  try {
    const reply = await app.postMessage({ op: "exportResult", id });
    if (reply?.saved === true) {
      return { status: "saved", name: String(reply.name), folder: String(reply.folder), path: String(reply.path) };
    }
    return { status: "canceled" };
  } finally {
    release();
  }
}
