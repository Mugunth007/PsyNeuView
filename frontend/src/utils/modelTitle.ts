/**
 * What the toolbar title says about the open model, and what it drops when
 * space runs out (#422).
 *
 * The server says which model a file is (`/api/model/identity`, and the
 * `identity` on every open): its menu title, its file name and where it came
 * from. This module turns that into the parts the title shows, in priority
 * order, and fits them to the width there is:
 *
 *   1. the label (for the user's own file, the file name is the label);
 *   2. the file name;
 *   3. the source tag (Reference, Library, Example, Demo, Your file);
 *   4. the folder (the user's own file only).
 *
 * By default (#599) the second line is quiet words, not a tag: the file, the
 * source in full ("PsyNeuLink Library") and "read only" when it is
 * (`quietLine`, `fitQuietLine`). "read only" is never dropped. The tag is for
 * Settings ▸ Appearance ▸ Toolbar ▸ Show tags beside the model name.
 *
 * When they don't fit, parts go from the end: the folder first, then the tag,
 * then the file name. Then the label is shortened, keeping its start and its
 * author/year end (cut to first author and year, then dropped, if need be).
 * The label is never hidden entirely. The full text is always on hover and
 * in the model card.
 *
 * The label comes before everything else in the toolbar row (#522): the
 * badges after it switch to compact words first, and the app-update notice sits in the
 * bar under the toolbar, so at common window widths it is not shortened. Written down in
 * docs/file-conventions.md ("Which model is open").
 */

export type ModelSource = "reference" | "library" | "example" | "demo" | "user";

export interface ModelIdentity {
  source: ModelSource;
  /** The menu title; null for the user's own file (was `label` before #459). */
  title: string | null;
  /** The file name, `Cohen_Huston1994.py`. */
  file: string;
  /** The full path of the file that is open. */
  path: string;
  /** The catalog file this working copy was made from, if it is one. */
  original?: string | null;
  workingCopy?: boolean;
}

export const SOURCE_TAG: Record<ModelSource, string> = {
  reference: "Reference",
  library: "Library",
  example: "Example",
  demo: "Demo",
  user: "Your file",
};

export const SOURCE_DESCRIPTION: Record<ModelSource, string> = {
  reference: "A Reference Model bundled with PsyNeuView",
  library: "A model in the PsyNeuLink Library",
  example: "One of PsyNeuLink's own examples",
  demo: "A demo bundled with PsyNeuView",
  user: "Your own file",
};

/**
 * The source as the title's quiet second line says it (#599). Nothing for
 * your own file: its folder, in the same line, says where it is from.
 */
export const SOURCE_WORDS: Record<ModelSource, string | null> = {
  reference: "Reference Model",
  library: "PsyNeuLink Library",
  example: "PsyNeuLink Examples",
  demo: "Demo Model",
  user: null,
};

/** The title's second line by default (#599), in its three parts. */
export interface QuietLine {
  /** The file name, or your own file's folder; null when there is no room for it. */
  first: string | null;
  source: string | null;
  readOnly: boolean;
}

export const READ_ONLY_WORDS = "read only";
/** Between the parts. */
export const QUIET_SEPARATOR = " · ";

export function quietLine(id: ModelIdentity, readOnly: boolean, bundleOrigin?: string | null): QuietLine {
  // A bundle is unpacked to a hidden working folder; the bundle is the file
  // the person knows (docs/file-handling.md).
  if (bundleOrigin) {
    return { first: bundleOrigin.split("/").pop() || bundleOrigin, source: "project bundle", readOnly };
  }
  const p = titleParts(id);
  return { first: p.file ?? p.folder, source: SOURCE_WORDS[id.source], readOnly };
}

/**
 * The quiet line in `available` pixels: the source goes first, then the file
 * name or folder is shortened, then it goes. "read only" never does, so a
 * narrow window can't hide it. `measure` is told which part it measures.
 */
export function fitQuietLine(
  line: QuietLine,
  available: number,
  measure: (text: string, part: "first" | "words") => number,
): QuietLine {
  const width = (l: QuietLine) => {
    const words = [l.source, l.readOnly ? READ_ONLY_WORDS : null].filter((w): w is string => !!w);
    const lead = l.first ? measure(l.first, "first") : 0;
    return words.reduce((sum, w, i) => sum + measure(i === 0 && !l.first ? w : QUIET_SEPARATOR + w, "words"), lead);
  };
  if (width(line) <= available) return line;
  const bare = { ...line, source: null };
  if (width(bare) <= available || !line.first) return bare;
  for (let max = line.first.length - 1; max >= 4; max--) {
    const shorter = { ...bare, first: shortenLabel(line.first, max) };
    if (width(shorter) <= available) return shorter;
  }
  return line.readOnly ? { ...bare, first: null } : { ...bare, first: shortenLabel(line.first, 4) };
}

export interface TitleParts {
  label: string;
  file: string | null;
  tag: string;
  folder: string | null;
}

/** The home folder as `~`, as everywhere else the app shows a path. */
export function abbreviateHome(p: string): string {
  const m = p.match(/^\/Users\/[^/]+(\/.*)?$/);
  return m ? `~${m[1] ?? ""}` : p;
}

/**
 * A folder shortened to its last two names: `~/…/projects/stroop`. The full
 * path is on hover and in the model card.
 */
export function shortFolder(path: string): string {
  const dir = abbreviateHome(path.replace(/\/[^/]*$/, ""));
  const parts = dir.split("/");
  if (parts.length <= 4) return dir;
  return [parts[0], "…", ...parts.slice(-2)].join("/");
}

/** The parts of the title, in priority order, before any fitting. */
export function titleParts(id: ModelIdentity): TitleParts {
  const user = id.source === "user" || !id.title;
  return {
    label: user ? id.file : (id.title as string),
    file: user ? null : id.file,
    tag: SOURCE_TAG[id.source],
    folder: id.source === "user" ? shortFolder(id.path) : null,
  };
}

/** The label's author/year end: a closing parenthesis group, "(Cohen & Huston 1994)". */
const AUTHOR_END = /\s*\([^()]*\)$/;

/**
 * The least of the label's start kept before its author/year end (#522): the
 * start is what tells two models apart ("Stroop — Bidirectional", "Stroop —
 * Horse Race"), so it wins over co-authors. With the whole end it keeps at
 * least MIN_START_FULL_END characters; with the end cut to first author and
 * year, at least MIN_START.
 */
const MIN_START_FULL_END = 16;
const MIN_START = 10;

/**
 * The author/year end cut to its first author and year (#522):
 * "(Botvinick et al. 2001)" → "(Botvinick 2001)". Null when it has no year
 * or is already that short.
 */
export function shortAuthorEnd(end: string): string | null {
  const m = end.match(/^\(\s*([^\s,&]+)[^()]*?(\d{4}[a-z]?)\s*\)$/);
  if (!m) return null;
  const short = `(${m[1]} ${m[2]})`;
  return short.length < end.length ? short : null;
}

/**
 * The label shortened to at most `max` characters (#422, #522). In order,
 * the first that fits:
 *
 *   1. its start, an ellipsis and its whole author/year end, when that
 *      leaves at least MIN_START_FULL_END characters of start:
 *      "Conflict Monitoring… (Botvinick et al. 2001)";
 *   2. the same with the end cut to first author and year, when that leaves
 *      at least MIN_START: "Stroop — Bidirection… (Cohen 1994)";
 *   3. with an author/year end, its start alone: "Stroop — Bidirect…";
 *   4. without one, its start and its last characters, about half each.
 *
 * Never empty — at worst its first character and an ellipsis.
 */
export function shortenLabel(label: string, max: number): string {
  if (label.length <= max) return label;
  const keep = Math.max(1, max - 1); // room for the ellipsis
  const end = label.match(AUTHOR_END)?.[0].trim() ?? "";
  const ends: [string | null, number][] = [[end, MIN_START_FULL_END], [end ? shortAuthorEnd(end) : null, MIN_START]];
  for (const [e, least] of ends) {
    if (e && keep - e.length - 1 >= least) {
      const head = label.slice(0, keep - e.length - 1).trimEnd();
      return `${head}… ${e}`;
    }
  }
  // With an author/year end, the start alone: it says which model (#522).
  if (end) return `${label.slice(0, keep).trimEnd()}…`;
  const headLen = Math.ceil(keep / 2);
  const tailLen = keep - headLen;
  return `${label.slice(0, headLen).trimEnd()}…${tailLen > 0 ? label.slice(-tailLen).trimStart() : ""}`;
}

/** Width of a part as shown; the tag includes its padding and border. */
export type Measure = (text: string, part: keyof TitleParts) => number;

/**
 * Fit the parts to `available` pixels by the rule above. `gap` is the space
 * between shown parts (the " · " or the flex gap).
 */
export function fitTitle(parts: TitleParts, available: number, measure: Measure, gap = 8): TitleParts {
  const width = (p: TitleParts) => {
    const shown = (["label", "file", "tag", "folder"] as const).filter((k) => p[k]);
    return shown.reduce((sum, k) => sum + measure(p[k] as string, k), 0) + gap * Math.max(0, shown.length - 1);
  };
  let out = { ...parts };
  for (const drop of ["folder", "tag", "file"] as const) {
    if (width(out) <= available) return out;
    out = { ...out, [drop]: null };
  }
  if (width(out) <= available) return out;
  // Longest shortened label that fits, never below one character.
  let lo = 1;
  let hi = parts.label.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(shortenLabel(parts.label, mid), "label") <= available) lo = mid;
    else hi = mid - 1;
  }
  return { ...out, label: shortenLabel(parts.label, lo) };
}

/** The window or tab title: the label, then the app. */
export function windowTitle(id: ModelIdentity | null): string {
  if (!id) return "PsyNeuView";
  return `${id.title ?? id.file} — PsyNeuView`;
}
