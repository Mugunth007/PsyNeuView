import { describe, expect, it } from "vitest";
import { browserVersionReport, versionsLine } from "./versionsLine";

describe("versions at a glance (#729)", () => {
  it("names each version that is known", () => {
    expect(versionsLine({ app: "0.6.21", psyneuview: "0.6.28", psyneulink: "0.21.0.0" })).toBe(
      "app 0.6.21, PsyNeuView 0.6.28, PsyNeuLink 0.21.0.0",
    );
    expect(versionsLine({ psyneuview: "0.6.28", psyneulink: null })).toBe("PsyNeuView 0.6.28");
    expect(versionsLine({})).toBe("");
  });

  it("copies the browser's versions one per line", () => {
    expect(
      browserVersionReport({ psyneuview: "0.6.28", commit: "abc1234", psyneulink: "0.21.0.0", psyneulinkSource: "from PyPI", mdf: "0.4.11" }),
    ).toBe("PsyNeuView 0.6.28, commit abc1234\nPsyNeuLink 0.21.0.0, from PyPI\nModECI MDF 0.4.11");
    expect(browserVersionReport({ psyneuview: null, commit: "unknown", psyneulink: null })).toBe(
      "PsyNeuView (unknown)\nPsyNeuLink not installed",
    );
  });
});
