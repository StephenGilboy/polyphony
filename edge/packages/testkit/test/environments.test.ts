// INFRA-0003: the testkit's environment helpers give each environment's
// host, origin, MCP resource URL (the token audience), Worker name and routes
// from one table (D-44, D-46). Run by Node's own test runner.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AUDIENCE_FIXTURES,
  COMPONENT_RE,
  DEPLOYED_ENVIRONMENTS,
  ENVIRONMENTS,
  ROUTE_TABLE,
  ZONE_NAME,
  audienceFor,
  hostFor,
  mcpResourceUrl,
  originFor,
  routesFor,
  workerName,
} from "../src/environments.ts";

function value<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) {
    assert.fail(`expected a value, got: ${r.reason}`);
  }
  return r.value;
}

describe("Given the three environments", () => {
  it("then they are local, staging and production, spelled out, and only staging and production are deployed", () => {
    assert.deepEqual([...ENVIRONMENTS], ["local", "staging", "production"]);
    assert.deepEqual([...DEPLOYED_ENVIRONMENTS], ["staging", "production"]);
  });

  it("then each has its own host, and local's is reserved so a local test can never reach a real one", () => {
    assert.equal(value(hostFor("production")), "stephengilboy.com");
    assert.equal(value(hostFor("staging")), "staging.stephengilboy.com");
    assert.equal(value(hostFor("local")), "polyphony.test");
  });

  it("then the origin is the https host and the MCP resource URL is the origin's /mcp", () => {
    assert.equal(value(originFor("staging")), "https://staging.stephengilboy.com");
    assert.equal(value(mcpResourceUrl("staging")), "https://staging.stephengilboy.com/mcp");
    assert.equal(value(mcpResourceUrl("production")), "https://stephengilboy.com/mcp");
    assert.equal(value(mcpResourceUrl("local")), "https://polyphony.test/mcp");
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
      hostFor("prod"),
      originFor("dev"),
      mcpResourceUrl(""),
      audienceFor("Production"),
      workerName("cadence", "preview"),
      routesFor("cadence", "prod"),
    ]) {
      assert.equal(r.ok, false);
    }
    for (const bad of ["Cadence", "cadence_x", "-cadence", "cadence-", "9lives", "a--b", ""]) {
      assert.equal(COMPONENT_RE.test(bad), false, bad);
      assert.equal(workerName(bad, "staging").ok, false, bad);
      assert.equal(routesFor(bad, "staging").ok, false, bad);
    }
  });
});

describe("Given the route table (D-44, with D-80/D-81's Overture rows)", () => {
  it("then Cadence, Fermata and Overture are its only rows", () => {
    assert.deepEqual(Object.keys(ROUTE_TABLE).sort(), ["cadence", "fermata", "overture"]);
  });

  it("then Cadence's routes are its two prefix routes on the env's host", () => {
    assert.deepEqual(value(routesFor("cadence", "production")), [
      { pattern: "stephengilboy.com/mcp*", zone_name: ZONE_NAME },
      { pattern: "stephengilboy.com/.well-known/oauth-protected-resource/mcp*", zone_name: ZONE_NAME },
    ]);
  });

  it("then Fermata's routes are its three prefix routes", () => {
    assert.deepEqual(
      value(routesFor("fermata", "staging")).map((r) => r.pattern),
      [
        "staging.stephengilboy.com/oauth*",
        "staging.stephengilboy.com/.well-known/oauth-authorization-server*",
        "staging.stephengilboy.com/.well-known/openid-configuration*",
      ],
    );
  });

  it("then Overture's home page is an exact route with no wildcard, beside its prefix and exact routes", () => {
    assert.deepEqual(
      value(routesFor("overture", "staging")).map((r) => r.pattern),
      [
        "staging.stephengilboy.com/connect*",
        "staging.stephengilboy.com/chat*",
        "staging.stephengilboy.com/",
        "staging.stephengilboy.com/llms.txt",
        "staging.stephengilboy.com/.well-known/ai-catalog.json",
      ],
    );
  });

  it("then staging's routes equal production's with only the host changed", () => {
    for (const component of Object.keys(ROUTE_TABLE)) {
      const staging = value(routesFor(component, "staging"));
      const production = value(routesFor(component, "production"));
      assert.equal(staging.length, production.length);
      staging.forEach((s, i) => {
        const p = production[i];
        assert.ok(p);
        assert.ok(s.pattern.startsWith("staging.stephengilboy.com/"), s.pattern);
        assert.ok(p.pattern.startsWith("stephengilboy.com/"), p.pattern);
        assert.equal(s.pattern.slice("staging.".length), p.pattern);
        assert.equal(s.zone_name, ZONE_NAME);
        assert.equal(p.zone_name, ZONE_NAME);
      });
    }
  });

  it("then no route takes the whole host", () => {
    for (const component of Object.keys(ROUTE_TABLE)) {
      for (const env of DEPLOYED_ENVIRONMENTS) {
        for (const r of value(routesFor(component, env))) {
          assert.ok(!r.pattern.endsWith("/*"), r.pattern);
        }
      }
    }
  });

  it("then the local top level and every Motif (no row, D-02) have no routes", () => {
    assert.deepEqual(value(routesFor("cadence", "local")), []);
    assert.deepEqual(value(routesFor("motif-echo", "staging")), []);
    assert.deepEqual(value(routesFor("motif-echo", "production")), []);
  });
});

describe("Security: given the testkit's staging and production audiences", () => {
  it("then they differ and each is the full https MCP URL of its own host", () => {
    const staging = value(audienceFor("staging"));
    const production = value(audienceFor("production"));
    assert.notEqual(staging, production);
    assert.equal(staging, "https://staging.stephengilboy.com/mcp");
    assert.equal(production, "https://stephengilboy.com/mcp");
    for (const a of [staging, production]) {
      assert.equal(new URL(a).protocol, "https:");
    }
  });

  it("then AUDIENCE_FIXTURES gives CAD-0003 the staging token's audience and the one production expects", () => {
    assert.equal(AUDIENCE_FIXTURES.stagingTokenAudience, value(audienceFor("staging")));
    assert.equal(AUDIENCE_FIXTURES.productionExpectedAudience, value(audienceFor("production")));
    assert.notEqual(AUDIENCE_FIXTURES.stagingTokenAudience, AUDIENCE_FIXTURES.productionExpectedAudience);
  });
});
