// OVT-0005 acceptance 1: Fermata and Cadence ignore the chat session cookie.
// Both share the host, so the browser sends them `__Host-overture-chat`; it
// must never mean anything to them (it is not a Grant and carries no
// Scopes, D-83). Pinned by reading their sources: neither names it.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE } from "../../src/domain/chat/session.ts";

const workers = resolve(import.meta.dirname, "..", "..", "..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.(ts|js|mjs)$/.test(e.name) ? [p] : [];
  });
}

describe("given the chat session cookie", () => {
  it.each(["fermata", "cadence"])("then %s's source never names it, so it ignores it", (worker) => {
    const files = sources(join(workers, worker, "src"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      expect(text.includes(SESSION_COOKIE), f).toBe(false);
      expect(text.includes("overture-chat"), f).toBe(false);
    }
  });
});
