import { describe, expect, it } from "vitest";

import { buildNameDictionary, correctPnlNames, splitName } from "./pnlNames";

describe("PsyNeuLink names in a dictated transcript (#617)", () => {
  it("splits a code name into its spoken words", () => {
    expect(splitName("TransferMechanism")).toEqual(["transfer", "mechanism"]);
    expect(splitName("LCAMechanism")).toEqual(["lca", "mechanism"]);
    expect(splitName("my_task_layer")).toEqual(["my", "task", "layer"]);
    expect(splitName("DDM")).toEqual(["ddm"]);
  });

  it("writes the catalog's names as in code", () => {
    expect(correctPnlNames("In psy new link, I added a transfer mechanism with a logistic function")).toBe(
      "In PsyNeuLink, I added a TransferMechanism with a logistic function",
    );
    expect(correctPnlNames("connected it to the DDM with a mapping projection.")).toBe(
      "connected it to the DDM with a MappingProjection.",
    );
    expect(correctPnlNames("The EGO model uses an auditive composition")).toBe("The EGO model uses an AutodiffComposition");
  });

  it("matches whatever case, spacing or hyphens the engine used", () => {
    expect(correctPnlNames("Transfer Mechanism")).toBe("TransferMechanism");
    expect(correctPnlNames("transfer-mechanism")).toBe("TransferMechanism");
    expect(correctPnlNames("transfer  mechanism")).toBe("TransferMechanism");
    expect(correctPnlNames("transfermechanism")).toBe("TransferMechanism");
  });

  it("prefers the longest name", () => {
    expect(correctPnlNames("a recurrent transfer mechanism")).toBe("a RecurrentTransferMechanism");
    expect(correctPnlNames("a drift diffusion integrator")).toBe("a DriftDiffusionIntegrator");
  });

  it("keeps a plural", () => {
    expect(correctPnlNames("two transfer mechanisms")).toBe("two TransferMechanisms");
  });

  it("leaves one-word names and other words alone", () => {
    // "linear", "identity" and "composition" are ordinary English too.
    const text = "A linear composition with identity weights, and a transfer of control.";
    expect(correctPnlNames(text)).toBe(text);
    expect(correctPnlNames("TransferMechanism already")).toBe("TransferMechanism already");
    expect(correctPnlNames("")).toBe("");
  });

  it("does not match inside a longer word", () => {
    expect(correctPnlNames("transfer mechanismsx")).toBe("transfer mechanismsx");
  });

  it("adds the open model's own names", () => {
    const dict = buildNameDictionary(["color_input", "TaskLayer", "bad name!"]);
    expect(correctPnlNames("connect color input to the task layer", dict)).toBe("connect color_input to the TaskLayer");
    expect(correctPnlNames("bad name", dict)).toBe("bad name");
    // The catalog is still there.
    expect(correctPnlNames("a mapping projection", dict)).toBe("a MappingProjection");
  });
});
