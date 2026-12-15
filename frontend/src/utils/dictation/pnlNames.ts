/**
 * PsyNeuLink names in a dictated transcript, written as in code (#617).
 *
 * Every speech engine writes "transfer mechanism" for TransferMechanism and
 * "mapping projection" for MappingProjection, and some mishear the rarer
 * names outright ("inside new link" for PsyNeuLink in the 8 December test on
 * #617). This is the cheap "glossary fix-up" the design chose: the names in
 * the Components catalog (and any others the caller passes, such as the open
 * model's), each matched as its spoken words, plus a few mishearings seen in
 * testing. Pure; no network, nothing kept.
 */

import { ALL_PNL_DEFS } from "@/constants/pnlTypes";

/** Words heard for a name that its own spoken form wouldn't match. */
const HEARD_AS: Record<string, string[]> = {
  PsyNeuLink: ["psy neu link", "psyneu link", "sigh new link", "psy new link", "inside new link", "sci new link", "cy new link"],
  PsyNeuView: ["psy neu view", "psyneu view", "sigh new view", "psy new view", "sci new view"],
  AutodiffComposition: ["auto diff composition", "auditive composition", "autodif composition"],
  DDM: ["d d m"],
  LCAMechanism: ["l c a mechanism"],
  KWTAMechanism: ["k w t a mechanism"],
  EMComposition: ["e m composition"],
  GRUComposition: ["g r u composition"],
};

/** Names of one word are left alone: "linear" and "identity" are ordinary English. */
function isCompound(name: string): boolean {
  return splitName(name).length > 1;
}

/**
 * A code name's spoken words: "TransferMechanism" → ["transfer",
 * "mechanism"], "LCAMechanism" → ["lca", "mechanism"], "my_layer" →
 * ["my", "layer"].
 */
export function splitName(name: string): string[] {
  return name
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function keyOf(s: string): string {
  return s.toLowerCase().replace(/[\s-]+/g, "");
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** One spoken form as a pattern: any spaces or hyphens between words, an optional plural. */
function phrasePattern(words: string[]): string {
  return words.map(escape).join("[\\s-]*") + "(?:s|es)?";
}

export interface NameDictionary {
  pattern: RegExp | null;
  /** A spoken form, lowercased with its spaces and hyphens taken out, → the name. */
  lookup: Map<string, string>;
}

/** The catalog's names, plus `extra` (the open model's, say). */
export function buildNameDictionary(extra: Iterable<string> = []): NameDictionary {
  const lookup = new Map<string, string>();
  const forms = new Set<string>();
  const add = (spoken: string, name: string) => {
    const key = keyOf(spoken);
    if (!key || lookup.has(key)) return;
    lookup.set(key, name);
    forms.add(spoken.toLowerCase().trim());
  };
  const names = new Set<string>([...ALL_PNL_DEFS.map((d) => d.type), "PsyNeuLink", "PsyNeuView"]);
  for (const n of extra) if (n && /^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) names.add(n);
  for (const name of names) {
    if (isCompound(name)) add(splitName(name).join(" "), name);
    for (const heard of HEARD_AS[name] ?? []) add(heard, name);
  }
  if (lookup.size === 0) return { pattern: null, lookup };
  // Longest first, so "recurrent transfer mechanism" wins over "transfer mechanism".
  const sorted = [...forms].sort((a, b) => b.length - a.length);
  const source = sorted.map((f) => phrasePattern(f.split(/\s+/))).join("|");
  return { pattern: new RegExp(`\\b(?:${source})\\b`, "gi"), lookup };
}

let catalogOnly: NameDictionary | null = null;

/**
 * The transcript with PsyNeuLink names written as in code. A plural keeps
 * its "s" ("two transfer mechanisms" → "two TransferMechanisms"). Everything
 * else is left as the engine wrote it, and the user can still edit it.
 */
export function correctPnlNames(text: string, dictionary?: NameDictionary): string {
  const dict = dictionary ?? (catalogOnly ??= buildNameDictionary());
  if (!dict.pattern || !text) return text;
  return text.replace(dict.pattern, (match) => {
    const key = keyOf(match);
    const exact = dict.lookup.get(key);
    if (exact) return exact;
    const plural = /es$/.test(key) && dict.lookup.get(key.slice(0, -2)) ? "es" : "s";
    const name = dict.lookup.get(key.slice(0, -plural.length));
    return name ? name + plural : match;
  });
}
