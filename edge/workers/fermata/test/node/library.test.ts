// FER-0004 (FU-442, security line 3): the pinned library's bounds and
// defaults Fermata relies on, read from the installed package itself, so a
// version bump that changes one fails here.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const worker = resolve(import.meta.dirname, "..", "..");
const pkgJson = join(worker, "node_modules", "@cloudflare", "workers-oauth-provider", "package.json");
const dist = join(dirname(pkgJson), "dist", "oauth-provider.js");
void createRequire;

describe("the pinned @cloudflare/workers-oauth-provider", () => {
  it("is exactly 1.4.2 in package.json and installed", () => {
    const ours = JSON.parse(readFileSync(join(worker, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(ours.dependencies["@cloudflare/workers-oauth-provider"]).toBe("1.4.2");
    expect((JSON.parse(readFileSync(pkgJson, "utf8")) as { version: string }).version).toBe("1.4.2");
  });

  it("caps a Client ID Metadata Document at 5 KB and 10 s, follows no redirect, and keeps the 60 s KV floor and the 90-day registration life", () => {
    const js = readFileSync(dist, "utf8");
    expect(js).toContain("const CIMD_MAX_SIZE_BYTES = 5 * 1024;");
    expect(js).toContain("const CIMD_FETCH_TIMEOUT_MS = 1e4;");
    expect(js).toMatch(/function fetchCimdOrigin\(metadataUrl, signal\) \{[\s\S]{0,400}redirect: "manual"/);
    expect(js).toContain("const KV_MIN_EXPIRATION_TTL_SECONDS = 60;");
    expect(js).toContain("const DEFAULT_CLIENT_REGISTRATION_TTL = 2160 * 60 * 60;");
    expect(js).toContain("if (grantData.clientId !== clientInfo.clientId) return this.createErrorResponse(\"invalid_grant\", { description: \"Client ID mismatch\" }");
  });
});
