/**
 * Whether the open file is in PsyNeuView's standard format, in plain words
 * (#523).
 *
 * A file in the standard format starts with the `# PsyNeuLink Model File`
 * header and keeps its parts in PsyNeuView's sections
 * (docs/python-code-conventions-peps.md). Any other PsyNeuLink file is an
 * ordinary Python script: it opens, runs and edits as usual, and only where
 * PsyNeuView can't follow its code is an edit from the graph or the
 * Inspector view only (Model Diagnostics lists those). This used to be an
 * orange FREE-FORM tag in the toolbar, which read like a warning and said
 * nothing until hovered. Now the model card says it in words, explains it and
 * offers Convert where the file can be changed. It is information, not an
 * alert, so the toolbar's tag for it ("Python script · not standard format")
 * shows only with Show tags beside the model name on (#599).
 */

export type ModelFormat = "standard" | "script" | "converted";

export const FORMAT_HEADER = "# PsyNeuLink Model File";

/** The open file's format, from its text; null with no file. */
export function modelFormat(source: string | null | undefined, starImportsConverted: boolean): ModelFormat | null {
  if (!source) return null;
  if (source.trimStart().startsWith(FORMAT_HEADER)) return "standard";
  return starImportsConverted ? "converted" : "script";
}

/** The format's name, as the model card shows it. */
export const FORMAT_NAME: Record<ModelFormat, string> = {
  standard: "Standard format",
  script: "Python script",
  converted: "Python script",
};

/** The toolbar badge's words, and its compact words when the title needs the room (#522). */
export const FORMAT_BADGE: Record<ModelFormat, { text: string; short: string }> = {
  standard: { text: "Standard format", short: "Standard" },
  script: { text: "Python script · not standard format", short: "Python script" },
  converted: { text: "Python script · not standard format", short: "Python script" },
};

/** What it means. What to do about a Python script is `convertNote`. */
export const FORMAT_EXPLANATION: Record<ModelFormat, string> = {
  standard:
    "This file is in PsyNeuView's standard format: it starts with the \"# PsyNeuLink Model File\" header " +
    "and keeps its parts in sections, so every edit from the graph and the Inspector can find its line.",
  script:
    "An ordinary PsyNeuLink Python script, not in PsyNeuView's standard format. It opens, runs and edits as " +
    "usual. Where PsyNeuView can't follow its code, an edit from the graph or the Inspector may be view " +
    "only; Model Diagnostics, under the toolbar, lists any.",
  converted:
    "An ordinary PsyNeuLink Python script, not in PsyNeuView's standard format. Its \"from psyneulink " +
    "import *\" was changed to \"import psyneulink as pnl\" when it opened, so PsyNeuView can follow its " +
    "names.",
};

/**
 * What Convert to Standard Format does, or, for a file that can't be changed,
 * where it is (#599): the button isn't there, since the server would refuse.
 */
export function convertNote(readOnly: boolean): string {
  return readOnly
    ? "This file is read only, so it can't be converted. Save a copy as… gives you a copy that can."
    : "Convert to Standard Format reorganizes the file into sections and keeps your original as .original.py.";
}
