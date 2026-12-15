/**
 * Global teardown: a write the backend, or a model worker it started, tried
 * under the developer's real ~/.psyneuview (or ~/.psyneuview.json) fails the
 * run (#738). The harness runs everything with a temporary home
 * (playwright.config.ts); the backend's guard (backend/app/services/
 * real_home_guard.py) refuses what still names the real one and logs it to
 * the file read here. Each line names the path, the event and where in the
 * code the write came from.
 */
import { existsSync, readFileSync } from "fs";
import path from "path";

export function realHomeWrites(sessionTmp = process.env.PW_SESSION_TMP): string[] {
  if (!sessionTmp) return [];
  const log = path.join(sessionTmp, "real-home-writes.jsonl");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      try {
        const v = JSON.parse(l) as { event: string; path: string; argv0?: string; stack?: string[] };
        return `${v.event} ${v.path} (${v.argv0 ?? "?"}; ${(v.stack ?? []).slice(-3).join(" < ")})`;
      } catch {
        return l;
      }
    });
}

export default function globalTeardown(): void {
  const writes = realHomeWrites();
  if (!writes.length) return;
  const text =
    `The test run tried to write under the real home ${writes.length} time(s); each was refused (#738):\n  ` +
    writes.slice(0, 40).join("\n  ") +
    (writes.length > 40 ? `\n  … and ${writes.length - 40} more` : "") +
    `\nFull log: ${path.join(process.env.PW_SESSION_TMP ?? "", "real-home-writes.jsonl")}`;
  console.error(`\n${text}\n`);
  throw new Error(text);
}
