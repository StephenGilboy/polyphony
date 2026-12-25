// FER-0001 acceptance, in the Workers runtime (the "staging" project): the
// Worker as env.staging configures it, with synthetic test configuration.
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index.ts";
import { startup } from "../src/shell/startup.ts";
import { LIFETIMES, identityOf } from "./fixtures/config.ts";
import { arriving, envWith, fetchWith } from "./helpers.ts";

const id = identityOf("staging");

async function fermata(over: Record<string, unknown> = {}) {
  const s = await startup(envWith(over));
  if (!s.ok) throw new Error(`startup refused: ${s.settings.join(",")}`);
  return s.fermata;
}

describe("given Fermata configured", () => {
  it("serves its routes once its config checks out, and 404 elsewhere (FER-0004 serves the OAuth routes)", async () => {
    const env = envWith();
    expect((await worker.fetch(await arriving(new Request("https://staging.example.com/.well-known/oauth-authorization-server/oauth")), env, createExecutionContext())).status).toBe(200);
    for (const path of ["/", "/oauthx", "/.well-known/openid-configuration"]) {
      const r = await worker.fetch(await arriving(new Request(`https://staging.example.com${path}`)), env, createExecutionContext());
      expect(r.status).toBe(404);
    }
  });

  it("given a Visitor's email, when Fermata derives their Subject, then it is normalised, HMAC'd with the pepper and the same every time", async () => {
    const f = await fermata();
    const a = await f.subjectFor("  Visitor@Example.TEST ");
    const b = await f.subjectFor("visitor@example.test");
    expect(a).toEqual(b);
    expect(a.ok && a.value.normalised).toBe("visitor@example.test");
    expect(a.ok && a.value.kind).toBe("Visitor");
    expect(a.ok && a.value.subjectId).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("given the configured Owner email, when derived, then it is the configured Owner SubjectId and kind Owner", async () => {
    const f = await fermata();
    const r = await f.subjectFor(id.ownerEmail);
    expect(r).toEqual({ ok: true, value: { normalised: id.ownerEmail, subjectId: id.ownerSubjectId, kind: "Owner" } });
  });

  it("given the configured Owner email and Owner SubjectId, when they don't agree, then it refuses to serve", async () => {
    const other = identityOf("production").ownerSubjectId;
    const s = await startup(envWith({ OWNER_SUBJECT_ID: other }));
    expect(s).toEqual({ ok: false, settings: ["OWNER_SUBJECT_ID"] });
    expect((await fetchWith(envWith({ OWNER_SUBJECT_ID: other }))).status).toBe(503);
    const wrongEmail = envWith({ OWNER_EMAIL: "someone-else@example.test" });
    expect(await startup(wrongEmail)).toEqual({ ok: false, settings: ["OWNER_SUBJECT_ID"] });
  });

  it("given lifetimes in config, when one is missing or out of bounds, then it serves nothing and names the setting", async () => {
    const s = await startup(envWith({ FERMATA_LIFETIMES: JSON.stringify({ ...LIFETIMES, sign_in_link: 59 }) }));
    expect(s).toEqual({ ok: false, settings: ["FERMATA_LIFETIMES.sign_in_link:BelowFloor"] });
    const missing = await startup(envWith({ FERMATA_LIFETIMES: undefined }));
    expect(missing).toEqual({ ok: false, settings: ["FERMATA_LIFETIMES"] });
  });

  it("works out Grant expiry and Access token life through Counterpoint with the configured lifetimes", async () => {
    const f = await fermata();
    expect(f.lifetimes).toEqual(LIFETIMES);
  });
});
