// Run by the "production" project: Fermata as env.production configures it,
// with production's own synthetic pepper. Held from every deploy until its
// config handover (FU-440), not by a refusal here.
import { describe, expect, it } from "vitest";
import { startup } from "../../src/shell/startup.ts";
import { TURNSTILE_GRANTS_ACTION } from "../../src/domain/sign_in/turnstile.ts";
import { grantsPage } from "../../src/shell/grants_view/page.ts";
import { identityOf, oauthOf } from "../fixtures/config.ts";
import { fermataFor } from "../oauth/harness.ts";
import { envWith } from "../helpers.ts";

describe("security: given two environments", () => {
  it("when the same email is derived in each, then the SubjectIds differ because each has its own pepper (D-46)", async () => {
    const s = await startup(envWith());
    if (!s.ok) throw new Error(`startup refused: ${s.settings.join(",")}`);
    expect(s.fermata.environment).toBe("production");
    const email = identityOf("staging").ownerEmail;
    expect(identityOf("production").ownerEmail).toBe(email);
    const r = await s.fermata.subjectFor(email);
    expect(r.ok && r.value.subjectId).toBe(identityOf("production").ownerSubjectId);
    expect(r.ok && r.value.subjectId).not.toBe(identityOf("staging").ownerSubjectId);
  });

  it("refuses production started with staging's Owner SubjectId", async () => {
    expect(await startup(envWith({ OWNER_SUBJECT_ID: identityOf("staging").ownerSubjectId }))).toEqual({ ok: false, settings: ["OWNER_SUBJECT_ID"] });
  });
});

// FER-0005 PR 3a review, blocking 1: production checks Turnstile strictly, and the Grants form's answer must carry the grants action.
describe("security: given production's Grants email form", () => {
  it("when it is posted, then siteverify's answer is checked strictly for this host and the grants action, not the sign-in form's", async () => {
    const checks: unknown[] = [];
    const deps = { verify: async (v: { check: unknown }) => (checks.push(v.check), false), now: () => Math.floor(Date.now() / 1000), random: () => "unused" };
    const f = fermataFor({ env: "production", grants: grantsPage(deps), over: { SIGN_IN_IP_LIMIT: { limit: async () => ({ success: true }) } } });
    const r = await f.send(
      new Request(`${f.origin}/oauth/grants`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin: f.origin, "cf-connecting-ip": "192.0.2.44" },
        body: new URLSearchParams({ email: "visitor@example.test", "cf-turnstile-response": "a-token" }).toString(),
      }),
    );
    expect(r.status).toBe(400);
    expect(checks).toEqual([{ kind: "strict", hostname: new URL(oauthOf("production").issuer).hostname, action: TURNSTILE_GRANTS_ACTION }]);
  });
});

describe("given production, which has no Access in front (FER-0014)", () => {
  it("when a request arrives with no assertion, then Fermata answers it and fetches no certs", async () => {
    let fetched = 0;
    const f = fermataFor({ env: "production", fetchCerts: async () => ((fetched += 1), "") });
    const r = await f.send(new Request(`${f.origin}/.well-known/oauth-authorization-server/oauth`));
    expect(r.status).toBe(200);
    expect(fetched).toBe(0);
  });
});
