import { describe, expect, it } from "vitest";
import { fitQuietLine, fitTitle, quietLine, shortAuthorEnd, shortFolder, shortenLabel, titleParts, windowTitle, type ModelIdentity } from "./modelTitle";

const CH: ModelIdentity = {
  source: "reference",
  title: "Stroop — Bidirectional (Cohen & Huston 1994)",
  file: "Cohen_Huston1994.py",
  path: "/Users/someone/.psyneuview/working-copies/Cohen_Huston1994.py",
  workingCopy: true,
};
const MINE: ModelIdentity = {
  source: "user",
  title: null,
  file: "my_stroop.py",
  path: "/Users/someone/Documents/research/2026/projects/stroop/my_stroop.py",
};

// 7px a character; the tag carries 12px of padding and border.
const measure = (text: string, part: string) => text.length * 7 + (part === "tag" ? 12 : 0);
const full = (id: ModelIdentity) => {
  const p = titleParts(id);
  return ["label", "file", "tag", "folder"]
    .filter((k) => p[k as keyof typeof p])
    .reduce((w, k) => w + measure(p[k as keyof typeof p] as string, k), 0);
};

describe("model title parts (#422)", () => {
  it("a reference model shows its menu label, its file and its source", () => {
    expect(titleParts(CH)).toEqual({ label: CH.title, file: "Cohen_Huston1994.py", tag: "Reference", folder: null });
  });

  it("the user's own file is named by its file, with its folder", () => {
    expect(titleParts(MINE)).toEqual({
      label: "my_stroop.py",
      file: null,
      tag: "Your file",
      folder: "~/…/projects/stroop",
    });
  });

  it("a short folder is shown whole", () => {
    expect(shortFolder("/Users/someone/models/x.py")).toBe("~/models");
  });

  it("the window title is the label", () => {
    expect(windowTitle(CH)).toBe("Stroop — Bidirectional (Cohen & Huston 1994) — PsyNeuView");
    expect(windowTitle(MINE)).toBe("my_stroop.py — PsyNeuView");
    expect(windowTitle(null)).toBe("PsyNeuView");
  });
});

describe("shortening the label (#422)", () => {
  it("leaves a label that fits alone", () => {
    expect(shortenLabel("Stroop — Basic", 40)).toBe("Stroop — Basic");
  });

  it("keeps the start and the author/year end", () => {
    const s = shortenLabel(CH.title!, 40);
    expect(s).toBe("Stroop — Bidirect… (Cohen & Huston 1994)");
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.startsWith("Stroop")).toBe(true);
    expect(s.endsWith("(Cohen & Huston 1994)")).toBe(true);
    expect(s).toContain("…");
  });

  it("then cuts the author/year end to first author and year, keeping what tells models apart (#522)", () => {
    expect(shortAuthorEnd("(Cohen & Huston 1994)")).toBe("(Cohen 1994)");
    expect(shortAuthorEnd("(Botvinick et al. 2001)")).toBe("(Botvinick 2001)");
    expect(shortAuthorEnd("(Kalanthroff, Davelaar & Usher 2018)")).toBe("(Kalanthroff 2018)");
    expect(shortAuthorEnd("(Cohen 1994)")).toBeNull();
    expect(shortAuthorEnd("(no year)")).toBeNull();
    // The start wins over co-authors: "Bidirection" says which Stroop model.
    expect(shortenLabel(CH.title!, 34)).toBe("Stroop — Bidirection… (Cohen 1994)");
    expect(shortenLabel("Conflict Monitoring — Stroop (Botvinick et al. 2001)", 36)).toBe(
      "Conflict Monitorin… (Botvinick 2001)",
    );
  });

  it("then keeps the start alone, which says which model it is (#522)", () => {
    expect(shortenLabel(CH.title!, 18)).toBe("Stroop — Bidirect…");
  });

  it("shortens in the middle when there is no author/year end", () => {
    const s = shortenLabel("Locus Coeruleus gain model without any authors", 20);
    expect(s.length).toBeLessThanOrEqual(20);
    expect(s.startsWith("Locus")).toBe(true);
    expect(s.endsWith("authors")).toBe(true);
  });

  it("is never empty", () => {
    expect(shortenLabel(CH.title!, 1).length).toBeGreaterThan(0);
    expect(shortenLabel(CH.title!, 0).length).toBeGreaterThan(0);
  });
});

describe("fitting the title to the room (#422)", () => {
  it("shows everything when it fits", () => {
    expect(fitTitle(titleParts(MINE), 10_000, measure, 0)).toEqual(titleParts(MINE));
  });

  it("drops the folder first, then the tag, then the file", () => {
    const p = titleParts(MINE);
    const noFolder = fitTitle(p, full(MINE) - 1, measure, 0);
    expect(noFolder.folder).toBeNull();
    expect(noFolder.tag).toBe("Your file");

    const r = titleParts(CH);
    const w = full(CH);
    const noTag = fitTitle(r, w - 1, measure, 0);
    expect(noTag).toMatchObject({ tag: null, file: "Cohen_Huston1994.py", label: CH.title });
    const labelOnly = fitTitle(r, measure(CH.title!, "label"), measure, 0);
    expect(labelOnly).toMatchObject({ tag: null, file: null, label: CH.title });
  });

  it("then shortens the label, keeping its author/year end, never hiding it", () => {
    const out = fitTitle(titleParts(CH), 40 * 7, measure, 0);
    expect(out.file).toBeNull();
    expect(out.label.length).toBeLessThanOrEqual(40);
    expect(out.label.endsWith("(Cohen & Huston 1994)")).toBe(true);
    const tiny = fitTitle(titleParts(CH), 0, measure, 0);
    expect(tiny.label.length).toBeGreaterThan(0);
  });

  it("counts the gaps between parts", () => {
    const p = titleParts(CH);
    const exact = fitTitle(p, full(CH), measure, 0);
    expect(exact.tag).toBe("Reference");
    const withGaps = fitTitle(p, full(CH), measure, 8);
    expect(withGaps.tag).toBeNull();
  });
});

describe("the quiet second line (#599)", () => {
  const px = (text: string) => text.length * 6;
  const words = (l: ReturnType<typeof quietLine>) =>
    [l.first, l.source, l.readOnly ? "read only" : null].filter(Boolean).join(" · ");
  const LIB: ModelIdentity = { ...CH, source: "library", workingCopy: false };

  it("the file, where it comes from, and read only when it is", () => {
    expect(words(quietLine(LIB, true))).toBe("Cohen_Huston1994.py · PsyNeuLink Library · read only");
    expect(words(quietLine(CH, false))).toBe("Cohen_Huston1994.py · Reference Model");
    expect(words(quietLine(MINE, false))).toBe("~/…/projects/stroop");
    expect(words(quietLine(MINE, true))).toBe("~/…/projects/stroop · read only");
  });

  it("a bundle by its own name, never its hidden working folder", () => {
    const unpacked = { ...MINE, path: "/Users/someone/.psyneuview/bundles/my_project-1a2b3c4d/model.py" };
    expect(words(quietLine(unpacked, false, "/Users/someone/Documents/my_project.pnlproject"))).toBe(
      "my_project.pnlproject · project bundle",
    );
  });

  it("drops the source, then shortens the file, and never drops read only", () => {
    const whole = quietLine(LIB, true);
    expect(fitQuietLine(whole, 10_000, px)).toEqual(whole);
    expect(words(fitQuietLine(whole, px(words(whole)), px))).toBe(words(whole));
    expect(words(fitQuietLine(whole, px(words(whole)) - 1, px))).toBe("Cohen_Huston1994.py · read only");
    const tight = fitQuietLine(whole, 24 * 6, px);
    expect(tight.first).toContain("…");
    expect(px(words(tight))).toBeLessThanOrEqual(24 * 6);
    for (const room of [150, 120, 80, 40, 0]) expect(fitQuietLine(whole, room, px).readOnly).toBe(true);
    expect(words(fitQuietLine(whole, 60, px))).toBe("read only");
  });

  it("without read only, something of the file is always left", () => {
    expect(fitQuietLine(quietLine(CH, false), 0, px).first!.length).toBeGreaterThan(0);
  });
});
