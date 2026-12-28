// INFRA-0003: the testkit's environment helpers give each environment's
// host, origin, MCP resource URL (the token audience), Worker name and routes
// from one table (D-44, D-46). Hosts and the Owner's identity are deploy
// config, never constants (D-104): every host below comes from the synthetic
// sample (example.com) or a fixture config written in this file.
// Run by Node's own test runner.
import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import {
  AUDIENCE_FIXTURES,
  CADENCE_HEALTH_POLICY_KEYS,
  MAX_PROBE_TIMEOUT_MS,
  cadenceHealthPolicyProblem,
  fermataLifetimesProblem,
  oauthIssuerUrl,
  storageKey,
  COMPONENT_RE,
  DEPLOY_CONFIG_VARS,
  DEPLOYED_ENVIRONMENTS,
  ENVIRONMENTS,
  HOST_PLACEHOLDER,
  HOST_VARS,
  IDENTITY_VARS,
  LOCAL_HOST,
  NEVER_PRODUCTION,
  ROUTE_TABLE,
  SAMPLE_DEPLOY_CONFIG,
  SAMPLE_HOSTS,
  ZONE_PLACEHOLDER,
  audienceFor,
  hostFor,
  mcpResourceUrl,
  originFor,
  readDeployConfig,
  readHosts,
  routeTemplateFor,
  routesFor,
  workerName,
  type Hosts,
} from "../src/environments.ts";

function value<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) {
    assert.fail(`expected a value, got: ${r.reason}`);
  }
  return r.value;
}

function reason(r: { ok: true } | { ok: false; reason: string }): string {
  if (r.ok) assert.fail("expected an error value");
  return r.reason;
}

// A deployable fixture: not the sample, not a reserved name, and nobody's
// real config. Nothing here resolves or reaches a network.
const FIXTURE_CONFIG: Readonly<Record<string, string>> = {
  POLYPHONY_STAGING_HOST: "staging.owner-fixture.net",
  POLYPHONY_STAGING_ZONE: "owner-fixture.net",
  POLYPHONY_PRODUCTION_HOST: "owner-fixture.net",
  POLYPHONY_PRODUCTION_ZONE: "owner-fixture.net",
  POLYPHONY_OWNER_DISPLAY_NAME: "Fixture Owner",
  POLYPHONY_SITE_NAME: "Fixture Site",
  POLYPHONY_OWNER_EMAIL: "owner@owner-fixture.net",
  POLYPHONY_OWNER_SUBJECT_ID: "subject-fixture-0001",
  POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@owner-fixture.net",
  POLYPHONY_LICENCE_HOLDER: "Fixture Owner",
  POLYPHONY_CONTENT_LICENCE: "All rights reserved",
  POLYPHONY_LICENCE_REQUEST_POINTER: "Ask your agent to get in touch; reason: Commercial licence request",
};
const H: Hosts = value(readHosts(FIXTURE_CONFIG));

describe("Given the three environments", () => {
  it("then they are local, staging and production, spelled out, and only staging and production are deployed", () => {
    assert.deepEqual([...ENVIRONMENTS], ["local", "staging", "production"]);
    assert.deepEqual([...DEPLOYED_ENVIRONMENTS], ["staging", "production"]);
  });

  it("then local's host is reserved, so a local test can never reach a real one, and needs no config", () => {
    assert.equal(LOCAL_HOST, "polyphony.test");
    assert.equal(value(hostFor("local")), "polyphony.test");
    assert.equal(value(mcpResourceUrl("local")), "https://polyphony.test/mcp");
  });

  it("then each deployed environment's host comes from the deploy config, never a constant (D-104)", () => {
    assert.equal(value(hostFor("production", H)), "owner-fixture.net");
    assert.equal(value(hostFor("staging", H)), "staging.owner-fixture.net");
    for (const env of DEPLOYED_ENVIRONMENTS) {
      assert.match(reason(hostFor(env)), /deploy config/);
      assert.match(reason(originFor(env)), /deploy config/);
      assert.match(reason(audienceFor(env)), /deploy config/);
      assert.match(reason(routesFor("cadence", env)), /deploy config/);
    }
  });

  it("then the origin is the https host and the MCP resource URL is the origin's /mcp", () => {
    assert.equal(value(originFor("staging", H)), "https://staging.owner-fixture.net");
    assert.equal(value(mcpResourceUrl("staging", H)), "https://staging.owner-fixture.net/mcp");
    assert.equal(value(mcpResourceUrl("production", H)), "https://owner-fixture.net/mcp");
  });

  it("then every Worker is named polyphony-<component>-<environment>", () => {
    assert.equal(value(workerName("cadence", "production")), "polyphony-cadence-production");
    assert.equal(value(workerName("motif-echo", "staging")), "polyphony-motif-echo-staging");
    assert.equal(value(workerName("fermata", "local")), "polyphony-fermata-local");
  });
});

describe("Given an unknown environment or a bad component name", () => {
  it("then each helper returns an error value instead of throwing", () => {
    for (const r of [
      hostFor("prod", H),
      originFor("dev", H),
      mcpResourceUrl("", H),
      audienceFor("Production", H),
      workerName("cadence", "preview"),
      routesFor("cadence", "prod", H),
      routeTemplateFor("cadence", "prod"),
    ]) {
      assert.equal(r.ok, false);
    }
    for (const bad of ["Cadence", "cadence_x", "-cadence", "cadence-", "9lives", "a--b", ""]) {
      assert.equal(COMPONENT_RE.test(bad), false, bad);
      assert.equal(workerName(bad, "staging").ok, false, bad);
      assert.equal(routesFor(bad, "staging", H).ok, false, bad);
      assert.equal(routeTemplateFor(bad, "staging").ok, false, bad);
    }
  });
});

describe("Given the route table (D-44, with D-80/D-81's Overture rows)", () => {
  it("then Cadence, Fermata, Overture and staging's mail capture store (D-280) are its only rows", () => {
    assert.deepEqual(Object.keys(ROUTE_TABLE).sort(), ["cadence", "fermata", "mail-capture", "overture"]);
  });

  it("security: then the mail capture store has one staging-only prefix route and none on production, and never deploys to production (D-280)", () => {
    assert.deepEqual(value(routesFor("mail-capture", "staging", H)), [{ pattern: "staging.owner-fixture.net/_mail-capture*", zone_name: "owner-fixture.net" }]);
    assert.deepEqual(value(routeTemplateFor("mail-capture", "staging")), [{ pattern: "{{host}}/_mail-capture*", zone_name: "{{zone}}" }]);
    assert.deepEqual(value(routesFor("mail-capture", "production", H)), []);
    assert.deepEqual(value(routeTemplateFor("mail-capture", "production")), []);
    assert.deepEqual(value(routesFor("mail-capture", "local")), []);
    assert.deepEqual([...NEVER_PRODUCTION], ["mail-capture"]);
  });

  it("then the committed config's routes are the table with the host and zone as placeholders (D-104)", () => {
    assert.equal(HOST_PLACEHOLDER, "{{host}}");
    assert.equal(ZONE_PLACEHOLDER, "{{zone}}");
    for (const env of DEPLOYED_ENVIRONMENTS) {
      assert.deepEqual(value(routeTemplateFor("cadence", env)), [
        { pattern: "{{host}}/mcp*", zone_name: "{{zone}}" },
        { pattern: "{{host}}/.well-known/oauth-protected-resource/mcp*", zone_name: "{{zone}}" },
      ]);
    }
    assert.deepEqual(value(routeTemplateFor("cadence", "local")), []);
    assert.deepEqual(value(routeTemplateFor("motif-echo", "production")), []);
  });

  it("then Cadence's routes are its two prefix routes on the env's configured host and zone", () => {
    assert.deepEqual(value(routesFor("cadence", "production", H)), [
      { pattern: "owner-fixture.net/mcp*", zone_name: "owner-fixture.net" },
      { pattern: "owner-fixture.net/.well-known/oauth-protected-resource/mcp*", zone_name: "owner-fixture.net" },
    ]);
  });

  it("then Fermata's routes are its three prefix routes", () => {
    assert.deepEqual(
      value(routesFor("fermata", "staging", H)).map((r) => r.pattern),
      [
        "staging.owner-fixture.net/oauth*",
        "staging.owner-fixture.net/.well-known/oauth-authorization-server*",
        "staging.owner-fixture.net/.well-known/openid-configuration*",
      ],
    );
  });

  it("then Overture's home page, its legal pages and their Markdown twins (D-260, OVT-0009) are exact routes with no wildcard, beside its prefix routes and the catch-all (FU-921)", () => {
    assert.deepEqual(
      value(routesFor("overture", "staging", H)).map((r) => r.pattern),
      [
        "staging.owner-fixture.net/connect*",
        "staging.owner-fixture.net/chat*",
        "staging.owner-fixture.net/pages*",
        "staging.owner-fixture.net/draft*",
        "staging.owner-fixture.net/",
        "staging.owner-fixture.net/index.md",
        "staging.owner-fixture.net/llms.txt",
        "staging.owner-fixture.net/.well-known/ai-catalog.json",
        "staging.owner-fixture.net/privacy",
        "staging.owner-fixture.net/privacy.md",
        "staging.owner-fixture.net/terms",
        "staging.owner-fixture.net/terms.md",
        "staging.owner-fixture.net/robots.txt",
        "staging.owner-fixture.net/*",
      ],
    );
  });

  it("security: then production's Overture names the home page, the legal pages, their twins, the page shell's assets, the chat and robots.txt (FU-909), the Owner's Pages (OVT-0011), a draft's page (FUG-0019), no connect page or discovery file (CAD-0005, D-369, OVT-0007), and takes the rest of the host (D-425)", () => {
    assert.deepEqual(
      value(routesFor("overture", "production", H)).map((r) => r.pattern),
      ["owner-fixture.net/connect/assets*", "owner-fixture.net/chat*", "owner-fixture.net/pages*", "owner-fixture.net/draft*", "owner-fixture.net/", "owner-fixture.net/index.md", "owner-fixture.net/privacy", "owner-fixture.net/privacy.md", "owner-fixture.net/terms", "owner-fixture.net/terms.md", "owner-fixture.net/robots.txt", "owner-fixture.net/*"],
    );
  });

  it("then staging's routes equal production's with only the host changed, for every component with no environment-limited row", () => {
    for (const component of Object.keys(ROUTE_TABLE).filter((c) => (ROUTE_TABLE[c] ?? []).every((r) => r.environments === undefined))) {
      const staging = value(routesFor(component, "staging", H));
      const production = value(routesFor(component, "production", H));
      assert.equal(staging.length, production.length);
      staging.forEach((s, i) => {
        const p = production[i];
        assert.ok(p);
        assert.ok(s.pattern.startsWith("staging.owner-fixture.net/"), s.pattern);
        assert.ok(p.pattern.startsWith("owner-fixture.net/"), p.pattern);
        assert.equal(s.pattern.slice("staging.".length), p.pattern);
        assert.equal(s.zone_name, "owner-fixture.net");
        assert.equal(p.zone_name, "owner-fixture.net");
      });
    }
  });

  it("security: then only Overture takes the whole host, once per environment, so no path is left without a Worker and no other Worker can take one (D-425)", () => {
    for (const env of DEPLOYED_ENVIRONMENTS) {
      const taking = Object.keys(ROUTE_TABLE).flatMap((component) => value(routesFor(component, env, H)).filter((r) => r.pattern === `${H[env].host}/*`).map(() => component));
      assert.deepEqual(taking, ["overture"], env);
    }
  });

  it("then the local top level and every Motif (no row, D-02) have no routes", () => {
    assert.deepEqual(value(routesFor("cadence", "local")), []);
    assert.deepEqual(value(routesFor("motif-echo", "staging", H)), []);
    assert.deepEqual(value(routesFor("motif-echo", "production", H)), []);
  });
});

describe("Given the deploy config (D-104: hosts and identity are required config)", () => {
  it("then the required variables are each env's host and zone and the Owner's identity, and the sample holds every one", () => {
    assert.deepEqual(HOST_VARS, {
      staging: { host: "POLYPHONY_STAGING_HOST", zone: "POLYPHONY_STAGING_ZONE" },
      production: { host: "POLYPHONY_PRODUCTION_HOST", zone: "POLYPHONY_PRODUCTION_ZONE" },
    });
    assert.deepEqual(
      [...IDENTITY_VARS],
      [
        "POLYPHONY_OWNER_DISPLAY_NAME",
        "POLYPHONY_SITE_NAME",
        "POLYPHONY_OWNER_EMAIL",
        "POLYPHONY_OWNER_SUBJECT_ID",
        "POLYPHONY_ACCESS_OWNER_IDENTITY",
        "POLYPHONY_LICENCE_HOLDER",
        "POLYPHONY_CONTENT_LICENCE",
        "POLYPHONY_LICENCE_REQUEST_POINTER",
      ],
    );
    assert.deepEqual(Object.keys(SAMPLE_DEPLOY_CONFIG).sort(), [...DEPLOY_CONFIG_VARS].sort());
    assert.deepEqual(Object.keys(FIXTURE_CONFIG).sort(), [...DEPLOY_CONFIG_VARS].sort());
  });

  it("then the sample is the neutral Example Owner on example.com", () => {
    assert.equal(SAMPLE_DEPLOY_CONFIG.POLYPHONY_OWNER_DISPLAY_NAME, "Example Owner");
    assert.equal(SAMPLE_DEPLOY_CONFIG.POLYPHONY_PRODUCTION_HOST, "example.com");
    assert.equal(SAMPLE_DEPLOY_CONFIG.POLYPHONY_STAGING_HOST, "staging.example.com");
    assert.deepEqual(SAMPLE_HOSTS, {
      staging: { host: "staging.example.com", zone: "example.com" },
      production: { host: "example.com", zone: "example.com" },
    });
  });

  it("then a complete, real-looking config is read, hosts and identity alike", () => {
    const c = value(readDeployConfig(FIXTURE_CONFIG));
    assert.deepEqual(c.hosts, H);
    assert.equal(c.identity.POLYPHONY_OWNER_DISPLAY_NAME, "Fixture Owner");
    assert.deepEqual(Object.keys(c.identity), [...IDENTITY_VARS]);
  });

  it("then each missing or empty variable is named, and nothing falls back to a default", () => {
    for (const name of DEPLOY_CONFIG_VARS) {
      for (const v of [undefined, "", "   "]) {
        const vars: Record<string, string | undefined> = { ...FIXTURE_CONFIG, [name]: v };
        const why = reason(readDeployConfig(vars));
        assert.ok(why.includes(name), `${name}=${JSON.stringify(v)}: ${why}`);
      }
    }
    const none = reason(readDeployConfig({}));
    for (const name of DEPLOY_CONFIG_VARS) assert.ok(none.includes(name), name);
  });

  it("then the sample config, or any sample value, is refused for a deploy", () => {
    assert.match(reason(readDeployConfig(SAMPLE_DEPLOY_CONFIG)), /sample/);
    for (const name of IDENTITY_VARS) {
      const why = reason(readDeployConfig({ ...FIXTURE_CONFIG, [name]: SAMPLE_DEPLOY_CONFIG[name] }));
      assert.ok(why.includes(name) && why.includes("sample"), why);
    }
  });

  it("then an error names variables, never their values (some are secrets)", () => {
    const why = reason(
      readDeployConfig({ ...FIXTURE_CONFIG, POLYPHONY_OWNER_EMAIL: "secret-owner\u0007@owner-fixture.net", POLYPHONY_SITE_NAME: "" }),
    );
    assert.ok(why.includes("POLYPHONY_OWNER_EMAIL"), why);
    assert.ok(!why.includes("secret-owner"), why);
  });

  it("then a placeholder left unfilled, or a control character, is refused", () => {
    for (const [name, v] of [
      ["POLYPHONY_OWNER_DISPLAY_NAME", "{{display name}}"],
      ["POLYPHONY_PRODUCTION_HOST", "{{host}}"],
      ["POLYPHONY_SITE_NAME", "Site\nName"],
    ] as const) {
      assert.ok(reason(readDeployConfig({ ...FIXTURE_CONFIG, [name]: v })).includes(name), name);
    }
  });
});

describe("Security: given the hosts in a deploy config", () => {
  it("then a host that isn't a lower-case DNS name is refused", () => {
    for (const bad of [
      "Owner-Fixture.net",
      "owner-fixture.net.",
      "https://owner-fixture.net",
      "owner-fixture.net/mcp",
      "owner-fixture.net:443",
      "*.owner-fixture.net",
      "192.0.2.1",
      "localhost",
      "owner_fixture.net",
      "-owner.net",
    ]) {
      const why = reason(readHosts({ ...FIXTURE_CONFIG, POLYPHONY_PRODUCTION_HOST: bad }));
      assert.ok(why.includes("POLYPHONY_PRODUCTION_HOST"), `${bad}: ${why}`);
    }
  });

  it("then a host outside its zone is refused", () => {
    const why = reason(readHosts({ ...FIXTURE_CONFIG, POLYPHONY_STAGING_HOST: "staging.other-fixture.net" }));
    assert.ok(why.includes("POLYPHONY_STAGING_HOST") && why.includes("POLYPHONY_STAGING_ZONE"), why);
    assert.equal(readHosts({ ...FIXTURE_CONFIG, POLYPHONY_STAGING_HOST: "notowner-fixture.net" }).ok, false);
  });

  it("then staging and production can't share a host, so their audiences can't match", () => {
    const why = reason(readHosts({ ...FIXTURE_CONFIG, POLYPHONY_STAGING_HOST: "owner-fixture.net" }));
    assert.ok(why.includes("POLYPHONY_STAGING_HOST") && why.includes("POLYPHONY_PRODUCTION_HOST"), why);
  });

  it("then a reserved name (.test, .example, .invalid, .localhost) is refused for a deploy", () => {
    for (const tld of ["test", "example", "invalid", "localhost"]) {
      const vars = { ...FIXTURE_CONFIG, POLYPHONY_STAGING_HOST: `staging.owner.${tld}`, POLYPHONY_STAGING_ZONE: `owner.${tld}` };
      assert.ok(readHosts(vars).ok, tld);
      assert.match(reason(readDeployConfig(vars)), /POLYPHONY_STAGING_HOST/);
    }
  });
});

describe("Security: given the staging and production audiences", () => {
  it("then they differ and each is the full https MCP URL of its own host", () => {
    const staging = value(audienceFor("staging", H));
    const production = value(audienceFor("production", H));
    assert.notEqual(staging, production);
    assert.equal(staging, "https://staging.owner-fixture.net/mcp");
    assert.equal(production, "https://owner-fixture.net/mcp");
    for (const a of [staging, production]) {
      assert.equal(new URL(a).protocol, "https:");
    }
  });

  it("then AUDIENCE_FIXTURES gives CAD-0003 the synthetic sample's staging token audience and the one production expects", () => {
    assert.equal(AUDIENCE_FIXTURES.stagingTokenAudience, value(audienceFor("staging", SAMPLE_HOSTS)));
    assert.equal(AUDIENCE_FIXTURES.productionExpectedAudience, value(audienceFor("production", SAMPLE_HOSTS)));
    assert.equal(AUDIENCE_FIXTURES.stagingTokenAudience, "https://staging.example.com/mcp");
    assert.notEqual(AUDIENCE_FIXTURES.stagingTokenAudience, AUDIENCE_FIXTURES.productionExpectedAudience);
  });
});

// FER-0004 (D-255): Fermata's OAuth issuer is the environment's origin plus
// /oauth, from the deploy's hosts (D-104), and its lifetimes' deploy value
// has the four lifetimes and nothing else.
test("the OAuth issuer is https://<host>/oauth per environment, and needs the hosts outside local", () => {
  assert.deepEqual(oauthIssuerUrl("staging", SAMPLE_HOSTS), { ok: true, value: "https://staging.example.com/oauth" });
  assert.deepEqual(oauthIssuerUrl("production", SAMPLE_HOSTS), { ok: true, value: "https://example.com/oauth" });
  assert.deepEqual(oauthIssuerUrl("local"), { ok: true, value: "https://polyphony.test/oauth" });
  assert.equal(oauthIssuerUrl("staging").ok, false);
});

test("Fermata's lifetimes deploy value is a JSON object with exactly the four lifetimes, each a number", () => {
  const good = { sign_in_link: 420, access_token: 1800, grant_visitor: 864000, grant_owner: 432000 };
  assert.equal(fermataLifetimesProblem(JSON.stringify(good)), null);
  for (const bad of [undefined, "", "null", "[]", "{}", JSON.stringify({ ...good, extra: 1 }), JSON.stringify({ ...good, grant_owner: "1" }), JSON.stringify({ sign_in_link: 1 })]) {
    assert.match(String(fermataLifetimesProblem(bad)), /POLYPHONY_FERMATA_LIFETIMES/);
  }
});

test("Cadence's Health policy deploy value is exactly the eight keys, each a positive whole number, the probe timeout at most the cap (CAD-0006, D-391)", () => {
  const good = { open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 };
  assert.deepEqual([...CADENCE_HEALTH_POLICY_KEYS].sort(), Object.keys(good).sort());
  assert.equal(MAX_PROBE_TIMEOUT_MS, 30_000);
  assert.equal(cadenceHealthPolicyProblem(JSON.stringify(good)), null);
  assert.equal(cadenceHealthPolicyProblem(JSON.stringify({ ...good, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS })), null);
  const { snapshot_max_age_secs: _, ...seven } = good;
  for (const bad of [
    undefined,
    "",
    "not json",
    "null",
    "[]",
    "{}",
    JSON.stringify(seven),
    JSON.stringify({ ...good, extra: 1 }),
    JSON.stringify({ ...good, probe_timeout_ms: MAX_PROBE_TIMEOUT_MS + 1 }),
    JSON.stringify({ ...good, probe_timeout_ms: 60_000 }),
    JSON.stringify({ ...good, slow_probe_ms: 0 }),
    JSON.stringify({ ...good, isolate_open_after: -3 }),
    JSON.stringify({ ...good, snapshot_fresh_secs: 1.5 }),
    JSON.stringify({ ...good, close_after_successes: "2" }),
  ]) {
    const problem = String(cadenceHealthPolicyProblem(bad));
    assert.match(problem, /POLYPHONY_CADENCE_HEALTH_POLICY/, String(bad));
    assert.doesNotMatch(problem, /4321|1234/, "never echoes the value");
  }
});

test("a component's storage key is its name, a Motif's without motif- (the storage map's keys and resource names)", () => {
  assert.equal(storageKey("fermata"), "fermata");
  assert.equal(storageKey("motif-fugue"), "fugue");
  assert.equal(storageKey("motif-tonic"), "tonic");
});
