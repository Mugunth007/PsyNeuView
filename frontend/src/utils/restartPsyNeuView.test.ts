import { describe, expect, it } from "vitest";
import { restartPlan } from "./restartPsyNeuView";

describe("Restart PsyNeuView never loses unsaved edits (#729)", () => {
  it("restarts at once with nothing unsaved", () => {
    expect(restartPlan({ unsaved: false, versionsOn: false })).toBe("restart");
    expect(restartPlan({ unsaved: false, versionsOn: true })).toBe("restart");
  });
  it("keeps a version first when Versions is on", () => {
    expect(restartPlan({ unsaved: true, versionsOn: true })).toBe("keep-version");
  });
  it("asks Save / Don't save / Cancel otherwise", () => {
    expect(restartPlan({ unsaved: true, versionsOn: false })).toBe("ask");
  });
});
