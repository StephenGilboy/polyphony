// D-373 (PLAT-0021 PR 3): the bootstrap copies production's variables to
// production-plan from production's live values, and touches nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mirrorProductionVariables, realGh } from "../../../bootstrap/lib/bootstrap.mjs";
import { PLAN_MIRRORED_VARS } from "../../../deploy/lib/config.mjs";

function fakeGh(variables) {
  const calls = [];
  return {
    calls,
    variables,
    variableNames: async (env) => Object.keys(variables[env] ?? {}),
    variableGet: async (env, name) => variables[env]?.[name],
    setVariable: async (env, name, value) => {
      calls.push(["setVariable", env, name]);
      (variables[env] ??= {})[name] = value;
    },
    deleteVariable: async (env, name) => {
      calls.push(["deleteVariable", env, name]);
      delete variables[env][name];
    },
  };
}

const names = ["POLYPHONY_SITE_NAME", "POLYPHONY_OVERTURE_SITE", "POLYPHONY_TONIC_FRAME", "POLYPHONY_MCP_SERVER_NAME"];

test("given production holds X and production-plan a stale or missing copy, the copy becomes production's live value; a matching one is left; a name production lacks is removed", async () => {
  const gh = fakeGh({
    production: { POLYPHONY_SITE_NAME: "Live Site", POLYPHONY_OVERTURE_SITE: "live-overture", POLYPHONY_MCP_SERVER_NAME: "live-server" },
    "production-plan": { POLYPHONY_SITE_NAME: "Config Site", POLYPHONY_MCP_SERVER_NAME: "live-server", POLYPHONY_TONIC_FRAME: "stale-frame" },
    staging: { POLYPHONY_SITE_NAME: "Staging Site" },
  });
  const lines = [];
  const changed = await mirrorProductionVariables({ gh, log: (l) => lines.push(l), names });
  assert.deepEqual(gh.variables["production-plan"], { POLYPHONY_SITE_NAME: "Live Site", POLYPHONY_MCP_SERVER_NAME: "live-server", POLYPHONY_OVERTURE_SITE: "live-overture" });
  assert.equal(changed, 3);
  assert.ok(!gh.calls.some((c) => c[2] === "POLYPHONY_MCP_SERVER_NAME"), "a matching copy is untouched");
  assert.match(lines.join("\n"), /production-plan: updated POLYPHONY_SITE_NAME/);
  assert.match(lines.join("\n"), /production-plan: set POLYPHONY_OVERTURE_SITE/);
  assert.match(lines.join("\n"), /production-plan: removed POLYPHONY_TONIC_FRAME/);
  for (const v of ["Live Site", "live-overture", "live-server", "Config Site", "stale-frame"]) assert.ok(!lines.join("\n").includes(v), `no value in the log: ${v}`);
});

test("security: the mirror changes no environment but production-plan", async () => {
  const gh = fakeGh({ production: { POLYPHONY_SITE_NAME: "A" }, "production-plan": {}, staging: { POLYPHONY_SITE_NAME: "B" }, drift: {} });
  await mirrorProductionVariables({ gh, log: () => {}, names });
  assert.ok(gh.calls.length > 0);
  assert.deepEqual([...new Set(gh.calls.map((c) => c[1]))], ["production-plan"]);
  assert.deepEqual(gh.variables.production, { POLYPHONY_SITE_NAME: "A" });
  assert.deepEqual(gh.variables.staging, { POLYPHONY_SITE_NAME: "B" });
});

test("given a re-run with the copy in step, nothing changes", async () => {
  const gh = fakeGh({ production: { POLYPHONY_SITE_NAME: "A" }, "production-plan": { POLYPHONY_SITE_NAME: "A" } });
  assert.equal(await mirrorProductionVariables({ gh, log: () => {}, names }), 0);
  assert.equal(gh.calls.length, 0);
});

test("security: by default it mirrors exactly production's variables in settings.json, and never a secret", async () => {
  const settings = JSON.parse(readFileSync(new URL("../../../repo-settings/settings.json", import.meta.url), "utf8"));
  const gh = fakeGh({ production: Object.fromEntries(settings.environments.production.variables.map((n) => [n, `v-${n}`])), "production-plan": {} });
  await mirrorProductionVariables({ gh, log: () => {} });
  assert.deepEqual(Object.keys(gh.variables["production-plan"]).sort(), [...settings.environments.production.variables].sort());
  for (const env of Object.values(settings.environments)) for (const s of env.secrets ?? []) assert.ok(!PLAN_MIRRORED_VARS.includes(s), `${s} is a secret`);
});

test("given a variable whose value has its own spaces, the real gh adapter reads it exactly, dropping only the newline gh adds, so both jobs fingerprint alike", async () => {
  const gh = realGh({ repo: "o/r", run: () => ({ status: 0, out: " spaced value \n" }) });
  assert.equal(await gh.variableGet("production", "POLYPHONY_SITE_NAME"), " spaced value ");
});
