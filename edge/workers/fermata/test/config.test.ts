// FER-0001: Fermata's configuration, read by the pure domain
// (src/domain/config.ts). Every problem is named by its setting, never by
// its value; the rules themselves are Counterpoint's.
import { TEST_ACCESS_AUD, TEST_ACCESS_TEAM } from "@polyphony/testkit/access";
import { describe, expect, it } from "vitest";
import { readConfig } from "../src/domain/config.ts";
import { LIFETIMES, TEST_SECRET, TEST_SITEKEY, fermataBindings } from "./fixtures/config.ts";

const good = { POLYPHONY_ENVIRONMENT: "staging", ...fermataBindings("staging") };

function problems(over: Record<string, unknown>): string[] {
  const r = readConfig({ ...good, ...over });
  return r.ok ? [] : [...r.problems];
}

describe("Fermata's config, read in the domain", () => {
  it("reads a complete config", () => {
    const r = readConfig(good);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.environment).toBe("staging");
      expect(r.value.lifetimes).toEqual(LIFETIMES);
      expect(r.value.issuer).toBe("https://staging.example.com/oauth");
      expect(r.value.resource).toBe("https://staging.example.com/mcp");
      expect(r.value.liveMotifs).toEqual(["antiphon", "arpeggio", "echo", "fugue", "repertoire", "tonic"]);
    }
  });

  it("reads the switch for the Owner's pages: only `on` is on, and a missing one is off, never a problem (FER-0013)", () => {
    const on = (OWNER_PAGES: unknown) => {
      const r = readConfig({ ...good, OWNER_PAGES });
      return r.ok ? r.value.ownerPages : r.problems;
    };
    expect(on("on")).toBe(true);
    for (const off of ["off", "", "On", "on ", "true", true, 1, undefined]) expect(on(off)).toBe(false);
  });

  it("reads staging's Access settings, names a bad one, and ignores them everywhere else (FER-0014)", () => {
    const facts = (over: Record<string, unknown>) => {
      const r = readConfig({ ...good, ...over });
      return r.ok ? r.value.access : r.problems;
    };
    expect(facts({})).toEqual({ teamDomain: TEST_ACCESS_TEAM, aud: TEST_ACCESS_AUD });
    for (const team of [undefined, "", "{{access-team-domain}}", "team.example.test"]) expect(facts({ ACCESS_TEAM_DOMAIN: team })).toEqual(["ACCESS_TEAM_DOMAIN"]);
    for (const aud of [undefined, "", "{{access-aud}}"]) expect(facts({ ACCESS_AUD: aud })).toEqual(["ACCESS_AUD"]);
    for (const env of ["local", "production"] as const) {
      const base = { ...good, ...fermataBindings(env), POLYPHONY_ENVIRONMENT: env };
      for (const over of [{}, { ACCESS_TEAM_DOMAIN: undefined, ACCESS_AUD: undefined }]) {
        const r = readConfig({ ...base, ...over });
        expect(r.ok && r.value.access).toBeNull();
      }
    }
  });

  it("reads the live Motifs from the live components: each motif-<id> entry, nothing else (D-379)", () => {
    const live = (list: unknown) => {
      const r = readConfig({ ...good, LIVE_COMPONENTS: JSON.stringify(list) });
      return r.ok ? r.value.liveMotifs : null;
    };
    expect(live(["fermata", "cadence", "overture", "motif-tonic"])).toEqual(["tonic"]);
    expect(live(["fermata", "cadence"])).toEqual([]);
    expect(live(["motif-echo", "motif-tonic"])).toEqual(["echo", "tonic"]);
  });

  it.each([
    [{ POLYPHONY_ENVIRONMENT: "dev" }, ["POLYPHONY_ENVIRONMENT"]],
    [{ POLYPHONY_ENVIRONMENT: undefined }, ["POLYPHONY_ENVIRONMENT"]],
    [{ SUBJECT_PEPPER: undefined }, ["SUBJECT_PEPPER"]],
    [{ SUBJECT_PEPPER: "" }, ["SUBJECT_PEPPER"]],
    [{ OWNER_EMAIL: undefined }, ["OWNER_EMAIL"]],
    [{ OWNER_EMAIL: 7 }, ["OWNER_EMAIL"]],
    [{ OWNER_SUBJECT_ID: undefined }, ["OWNER_SUBJECT_ID"]],
    [{ OWNER_SUBJECT_ID: "chat" }, ["OWNER_SUBJECT_ID"]],
    [{ OWNER_SUBJECT_ID: "" }, ["OWNER_SUBJECT_ID"]],
    [{ FERMATA_LIFETIMES: undefined }, ["FERMATA_LIFETIMES"]],
    [{ FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, access_token: 3601 }) }, ["FERMATA_LIFETIMES.access_token:AboveCeiling"]],
    [{ FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, grant_owner: undefined }) }, ["FERMATA_LIFETIMES.grant_owner:Missing"]],
    [{ SUBJECT_PEPPER: undefined, OWNER_EMAIL: undefined }, ["SUBJECT_PEPPER", "OWNER_EMAIL"]],
    // D-267: a production Fermata holding Cloudflare's public test keys doesn't start (security 10).
    [{ POLYPHONY_ENVIRONMENT: "production", ...fermataBindings("production"), TURNSTILE_SECRET: TEST_SECRET }, ["TURNSTILE_SECRET"]],
    [{ POLYPHONY_ENVIRONMENT: "production", ...fermataBindings("production"), TURNSTILE_SITEKEY: TEST_SITEKEY }, ["TURNSTILE_SITEKEY"]],
    // FER-0004: the OAuth issuer and the one resource, from the deploy.
    [{ FERMATA_ISSUER: undefined }, ["FERMATA_ISSUER"]],
    [{ FERMATA_RESOURCE: undefined }, ["FERMATA_RESOURCE"]],
    [{ FERMATA_ISSUER: "http://staging.example.com/oauth" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://staging.example.com" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://staging.example.com/oauth/" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://Staging.example.com/oauth" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://staging.example.com:8443/oauth" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://u@staging.example.com/oauth" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://staging.example.com/oauth?x=1" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://staging.example.com/oauth#x" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "https://other.example.com/oauth" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_ISSUER: "{{oauth-issuer}}" }, ["FERMATA_ISSUER"]],
    [{ FERMATA_RESOURCE: "http://staging.example.com/mcp" }, ["FERMATA_RESOURCE"]],
    [{ FERMATA_RESOURCE: "https://staging.example.com/mcp?x" }, ["FERMATA_RESOURCE"]],
    [{ FERMATA_RESOURCE: "{{mcp-url}}" }, ["FERMATA_RESOURCE"]],
    // D-379: the live components, from the deploy; a bad list is refused, never read as "nothing live".
    [{ LIVE_COMPONENTS: undefined }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: "" }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: "{{live-components}}" }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: '{"motif-tonic":true}' }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: '["motif-tonic","motif-tonic"]' }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: '["motif-tonic",7]' }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: '["motif-Tonic"]' }, ["LIVE_COMPONENTS"]],
    [{ LIVE_COMPONENTS: '["motif-fugue-x"]' }, ["LIVE_COMPONENTS"]],
  ] as const)("refuses %o naming %o", (over, names) => {
    expect(problems(over)).toEqual(names);
  });
});
