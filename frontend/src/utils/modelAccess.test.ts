import { describe, expect, it } from "vitest";
import type { PnlSourceStatus } from "@/stores/pnlSourceStore";
import { modelAccess } from "./modelAccess";

const OWN: PnlSourceStatus = { owned: false };
const CHECKOUT: PnlSourceStatus = { owned: true, kind: "local", root: "/Users/me/PsyNeuLink", editable: true };
const CLOSED: PnlSourceStatus = { ...CHECKOUT, editable: false };
const GITHUB: PnlSourceStatus = { owned: true, kind: "github", editable: false };
const free = { mode: "editable", rule: null } as const;
const locked = { mode: "viewOnly", rule: "lock" } as const;

describe("whether the open model can be edited, and why not (#599)", () => {
  it("a file of yours can", () => {
    expect(modelAccess(free, OWN)).toMatchObject({ known: true, readOnly: false, reason: null, editingPsyNeuLink: false });
  });

  it("nothing is claimed until both rules are answered", () => {
    expect(modelAccess({ mode: null, rule: null }, OWN)).toMatchObject({ known: false, readOnly: false });
    expect(modelAccess(free, null)).toMatchObject({ known: false, readOnly: false });
    // In your checkout, but the lock not answered yet: not "editing".
    expect(modelAccess({ mode: null, rule: null }, CHECKOUT).editingPsyNeuLink).toBe(false);
    // One of them is enough to know it is read only.
    expect(modelAccess({ mode: null, rule: null }, GITHUB)).toMatchObject({ readOnly: true, reason: "managed" });
  });

  it("each rule of the model's own", () => {
    expect(modelAccess(locked, OWN).reason).toBe("lock");
    expect(modelAccess({ mode: "viewOnly", rule: "protected" }, OWN).reason).toBe("protected");
    expect(modelAccess({ mode: "viewOnly", rule: "protectedPermanently" }, OWN).reason).toBe("permanent");
  });

  it("where the file lives comes first", () => {
    expect(modelAccess(locked, GITHUB)).toMatchObject({ reason: "managed", managedFrom: "GitHub" });
    expect(modelAccess(free, { ...GITHUB, kind: "pypi" }).managedFrom).toBe("PyPI");
    expect(modelAccess(locked, CLOSED)).toMatchObject({ reason: "checkout", ownRule: "lock", inCheckout: true });
  });

  it("editing PsyNeuLink only when the file can be changed", () => {
    expect(modelAccess(free, CHECKOUT)).toMatchObject({ editingPsyNeuLink: true, checkoutRoot: CHECKOUT.root });
    expect(modelAccess(locked, CHECKOUT)).toMatchObject({ editingPsyNeuLink: false, reason: "lock", inCheckout: true });
    expect(modelAccess(free, CLOSED).editingPsyNeuLink).toBe(false);
  });
});
