// TON-0003: the real script, run as the content source runs it: plain
// `node`, no install (D-233). Nothing here reaches the network: every run
// stops before the KV API (no --env, --check, an invalid or synthetic
// document, a missing credential).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const PKG = resolve(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(PKG, "scripts", "publish-profile.ts");
const fixture = JSON.parse(readFileSync(join(PKG, "test", "fixtures", "synthetic-profile.json"), "utf8")) as Record<string, unknown>;

const dir = mkdtempSync(join(tmpdir(), "tonic-publish-"));
function file(name: string, doc: unknown): string {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(doc, null, 2));
  return p;
}
const real = (edit: (d: Record<string, unknown>) => void = () => {}) => {
  const d = structuredClone(fixture);
  d.synthetic = false;
  edit(d);
  return d;
};

const SEED = randomBytes(32).toString("base64url");
const TOKEN = randomBytes(30).toString("base64url");

function cli(args: string[], extra: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", CI: "true", TONIC_PUBLISH_PRIVATE_KEY: SEED, TONIC_PUBLISH_KID: "tonic-staging-1", CLOUDFLARE_KV_TOKEN: TOKEN, ...extra },
    timeout: 30_000,
  });
  return { code: r.status, text: `${r.stdout}${r.stderr}` };
}

describe("the publish script under plain node", () => {
  it("imports only node: built-ins and the package's own domain, by relative path (D-233)", () => {
    const files = [SCRIPT, ...readdirSync(join(PKG, "scripts", "lib")).map((f) => join(PKG, "scripts", "lib", f))];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gms)) {
        const spec = m[1] ?? "";
        expect(spec.startsWith("node:") || spec.startsWith("./") || spec.startsWith("../"), `${f}: ${spec}`).toBe(true);
      }
    }
  });

  it("security: given a run without --env, when it starts, then it refuses and writes nothing", () => {
    const r = cli([file("ok.json", real())]);
    expect(r.code).toBe(2);
    expect(r.text).toMatch(/--env staging\|production is required/);
  });

  it("given --check on a valid document, then it validates with no credential at all, as a pull request's job does", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "--env", "staging", "--check", file("ok.json", real())], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", CI: "true" } });
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    expect(r.stdout).toMatch(/^valid: [A-Za-z0-9_-]{43}$/m);
  });

  it("security: given an invalid document in CI, then the error names path and rule and never the offending text", () => {
    const r = cli(["--env", "staging", "--check", file("bad.json", real((d) => ((d.person as Record<string, unknown>).region = "Exampleland ‮ reversed")))]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/the document is invalid at person\.region: [a-z_]+/);
    expect(r.text).not.toMatch(/Exampleland|reversed/);
  });

  it("security: given a document marked synthetic, then it is refused", () => {
    const r = cli(["--env", "production", "--check", file("synthetic.json", fixture)]);
    expect(r.code).toBe(1);
    expect(r.text).toMatch(/synthetic/);
  });

  it("security: given the publish credential or signing key, when the script fails, then neither appears in its output", () => {
    const runs = [
      cli(["--env", "staging", file("ok.json", real())], { CLOUDFLARE_ACCOUNT_ID: "" }),
      cli(["--env", "staging", file("ok.json", real())], { TONIC_PUBLISH_VERIFYING_KEYS: "{" }),
      cli(["--env", "staging", "--check", file("leak.json", real((d) => ((d.person as Record<string, unknown>).region = SEED)))]),
    ];
    for (const r of runs) {
      expect(r.code).not.toBe(0);
      expect(r.text).not.toContain(SEED);
      expect(r.text).not.toContain(TOKEN);
    }
  });
});
