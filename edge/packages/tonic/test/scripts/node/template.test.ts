// TON-0003: the content source's template (development/templates/
// profile-content). The workflow is read with the gate's own strict YAML
// reader (development/scripts/lib/workflow-policy.mjs), so a construct that
// reader can't read fails here too.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO = resolve(import.meta.dirname, "..", "..", "..", "..", "..", "..");
const TEMPLATE = join(REPO, "development", "templates", "profile-content");
const POLICY = join(REPO, "development", "scripts", "lib", "workflow-policy.mjs");

type Yaml = Record<string, unknown>;
type Step = { name?: string; uses?: string; run?: string; with?: Yaml; env?: Yaml };
type Job = { environment?: unknown; steps: Step[]; permissions?: Yaml; concurrency?: unknown; needs?: unknown; if?: string };

async function workflow(): Promise<{ text: string; doc: Yaml }> {
  const policy = (await import(POLICY)) as { readYaml(text: string, name: string): Yaml };
  const text = readFileSync(join(TEMPLATE, "workflow.yml"), "utf8");
  return { text, doc: policy.readYaml(text, "workflow.yml") };
}

const jobsOf = (doc: Yaml) => Object.entries(doc.jobs as Record<string, Job>);
const SECRET = /\$\{\{\s*secrets\./;

describe("the content source template", () => {
  it("holds a README with the D-51 checklist, an empty document skeleton and an example workflow", async () => {
    const readme = readFileSync(join(TEMPLATE, "README.md"), "utf8");
    expect(readme).toMatch(/D-51/);
    expect(readme).toMatch(/- \[ \]/);
    const skeleton = JSON.parse(readFileSync(join(TEMPLATE, "profile.json"), "utf8")) as Yaml;
    expect(skeleton.synthetic).toBe(false);
    const { doc } = await workflow();
    expect(Object.keys(doc.on as Yaml).sort()).toEqual(["pull_request", "push", "workflow_dispatch"]);
  });

  it("security: given a pull request in the content source, when its workflow runs, then it can validate but holds no publish credential or signing key", async () => {
    const { doc } = await workflow();
    const prJobs = jobsOf(doc).filter(([, j]) => String(j.if ?? "").includes("pull_request"));
    expect(prJobs.length).toBe(1);
    for (const [, j] of prJobs) {
      expect(j.environment).toBeUndefined();
      expect(JSON.stringify(j)).not.toMatch(SECRET);
      expect(j.steps.some((s) => /--check/.test(s.run ?? ""))).toBe(true);
    }
    for (const [name, j] of jobsOf(doc)) {
      if (j.environment === undefined) expect(JSON.stringify(j), name).not.toMatch(SECRET);
    }
  });

  it("security: given the template workflow, then Polyphony is checked out at a full commit SHA, installed with nothing, and only the publish step can read the credential and signing key", async () => {
    const { text, doc } = await workflow();
    expect(text).not.toMatch(/\b(pnpm|npm|yarn|npx|corepack)\b/);
    expect(text).not.toMatch(/\binstall\b/);
    for (const [name, j] of jobsOf(doc)) {
      const polyphony = j.steps.find((s) => (s.with as Yaml | undefined)?.repository !== undefined);
      expect(polyphony, name).toBeDefined();
      expect(String(((polyphony?.with ?? {}) as Yaml).ref)).toMatch(/^[0-9a-f]{40}$/);
      for (const s of j.steps) {
        if (s.uses !== undefined) expect(s.uses).toMatch(/^[a-z-]+\/[a-z-]+@[0-9a-f]{40}$/);
        // The strict reader gives every scalar as a string.
        if (s.uses?.startsWith("actions/checkout@")) expect(String((s.with as Yaml)["persist-credentials"])).toBe("false");
        const withSecrets = JSON.stringify(s).match(SECRET) !== null;
        if (withSecrets) expect(s.run ?? "", `${name}: ${s.name}`).toMatch(/publish-profile\.ts/);
      }
      expect(JSON.stringify({ ...j, steps: [] })).not.toMatch(SECRET);
    }
    expect(doc.permissions).toEqual({ contents: "read" });
  });

  it("security: given the template workflow, then the job holding the key installs no package", async () => {
    const { doc } = await workflow();
    for (const [, j] of jobsOf(doc).filter(([, x]) => x.environment !== undefined)) {
      for (const s of j.steps) expect(s.run ?? "").not.toMatch(/install|pnpm|npm|yarn|npx|bun|pip/);
    }
  });

  it("pushes publish to staging; production waits in its own environment for the Owner; each environment has its own concurrency group that never cancels", async () => {
    const { doc } = await workflow();
    const envs = new Map(jobsOf(doc).filter(([, j]) => j.environment !== undefined).map(([n, j]) => [n, j]));
    const byEnv = (e: string) => [...envs.values()].find((j) => j.environment === e || (j.environment as Yaml | undefined)?.name === e);
    const staging = byEnv("staging");
    const production = byEnv("production");
    expect(staging).toBeDefined();
    expect(production).toBeDefined();
    expect(String(staging?.if)).toMatch(/push|workflow_dispatch/);
    expect(String(production?.if)).toMatch(/workflow_dispatch/);
    for (const j of [staging, production]) {
      const c = j?.concurrency as Yaml;
      expect(String(c.group)).toMatch(/tonic-publish-(staging|production)/);
      expect(String(c["cancel-in-progress"])).toBe("false");
      expect(j?.steps.some((s) => /--env (staging|production)/.test(s.run ?? "") || /--env "\$TONIC_ENV"/.test(s.run ?? ""))).toBe(true);
    }
    const inputs = ((doc.on as Yaml).workflow_dispatch as Yaml).inputs as Yaml;
    expect(Object.keys(inputs)).toEqual(expect.arrayContaining(["action", "version"]));
    expect(JSON.stringify(inputs)).toMatch(/rollback/);
    expect(JSON.stringify(inputs)).toMatch(/withdraw/);
    expect(JSON.stringify(inputs)).toMatch(/rotate-key/);
  });
});
