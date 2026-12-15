/**
 * A test run never touches the developer's real home (#738).
 *
 * The harness (playwright.config.ts) runs everything with a temporary home:
 * this run's own folder stands in for ~, so ~/.psyneuview and
 * ~/.psyneuview.json are throwaway ones. What could still name the real home
 * (a managed PsyNeuLink copy reused read-only, a folder found from the user's
 * account) is refused by the backend's guard, which logs each attempt; the
 * global teardown (e2e/realHomeGuard.teardown.ts) fails the run on any.
 *
 * This spec checks the arrangement itself: the backend and this process see
 * the temporary home; every folder the app keeps data in is outside the real
 * ~/.psyneuview; the guard is armed, in the server, and refuses a write there
 * (the probe writes into a folder that doesn't exist, so it can't land even
 * unguarded); and nothing has been refused so far in this run.
 */
import { homedir } from "os";
import path from "path";
import { readOnlyTest as test, expect } from "./test-base";
import { realHomeWrites } from "./realHomeGuard.teardown";

const realHome = process.env.PNV_E2E_REAL_HOME ?? "";
const realAppData = path.join(realHome, ".psyneuview");
const under = (p: string, root: string) => p === root || p.startsWith(root + path.sep);

test("the run has its own home; the real ~/.psyneuview is guarded and untouched", { tag: "@ci" }, async ({ request }) => {
  expect(realHome, "the harness records the real home (playwright.config.ts)").not.toBe("");
  // This process (a Playwright worker) has the temporary home.
  expect(homedir()).not.toBe(realHome);
  expect(under(homedir(), process.env.PW_SESSION_TMP ?? "\0")).toBe(true);

  const guard = await (await request.get("/api/test/real-home-guard")).json();
  // The backend has it too: a server started some other way (a developer's
  // own, reused) has neither, and fails here.
  expect(guard.home).toBe(homedir());
  expect(guard.armed, "the backend's real-home guard is armed").toBe(true);
  expect(guard.roots).toContain(realAppData);
  expect(guard.roots).toContain(path.join(realHome, ".psyneuview.json"));
  expect(guard.probe, "a write under the real ~/.psyneuview is refused").toBe("refused");

  // Every folder the app keeps data in is the temporary home's, or the
  // harness's own, never the real one's.
  const where = await (await request.get("/api/locations")).json();
  const app = where.appData as Record<string, unknown>;
  for (const key of ["root", "sources", "configFile", "workingCopies", "layouts", "cache"]) {
    const p = String(app[key] ?? "");
    expect(p, `appData.${key}`).not.toBe("");
    expect(under(p, realAppData), `appData.${key} (${p}) is outside the real ~/.psyneuview`).toBe(false);
    expect(p, `appData.${key}`).not.toBe(path.join(realHome, ".psyneuview.json"));
  }
  expect(String(where.releasesDir ?? "")).not.toMatch(new RegExp(`^${realAppData.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));

  // Nothing refused so far in this run (the teardown checks the whole run).
  expect(realHomeWrites()).toEqual([]);
});
