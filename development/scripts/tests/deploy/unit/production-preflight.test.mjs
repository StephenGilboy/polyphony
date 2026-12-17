// CAD-0005 PR 2: production's pre-flight before any apply: the host keeps a
// proxied record in the plan (D-44, D-368), and its sign-in sender is
// onboarded for Email Sending, read from public DNS (FU-135).
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { hostRecordProblem, preflightFindings, RESOLVER, senderProblem } from "../../../deploy/lib/production-preflight.mjs";

const HOST = "example.net";
const planWith = (values) => ({
  planned_values: {
    root_module: {
      resources: [{ type: "cloudflare_dns_record", values: { name: "other.example.net", proxied: true } }],
      child_modules: values === null ? [] : [{ address: "module.dns", resources: [{ address: 'module.dns.cloudflare_dns_record.this["host"]', type: "cloudflare_dns_record", values: { name: HOST, type: "AAAA", content: "100::", ...values } }] }],
    },
  },
});

/** A public resolver that answers from a table of "name type" -> answer, logging each request. */
function resolver(table, { status = 200, calls = [] } = {}) {
  return async (url, init) => {
    calls.push({ url: String(url), init });
    const u = new URL(String(url));
    assert.equal(`${u.origin}${u.pathname}`, RESOLVER);
    const answer = table[`${u.searchParams.get("name")} ${u.searchParams.get("type")}`];
    return { ok: status === 200, status, json: async () => (answer === undefined ? { Status: 3 } : { Status: 0, Answer: answer }) };
  };
}
const ONBOARDED = {
  [`cf-bounce._domainkey.${HOST} TXT`]: [{ type: 16, data: '"v=DKIM1; h=sha256; k=rsa; " "p=MIIBfixture"' }],
  [`cf-bounce.${HOST} MX`]: [{ type: 15, data: "10 route1.mx.cloudflare.net." }],
};

describe("given production's plan, when the pre-flight reads the host's record", () => {
  it("then a proxied record for the host passes", () => {
    assert.equal(hostRecordProblem(planWith({ proxied: true }), HOST), null);
  });
  it("then a plan without one refuses, naming the host (another host's record doesn't count)", () => {
    assert.match(hostRecordProblem(planWith(null), HOST), /the production plan has no DNS record for example\.net; Polyphony's routes need a proxied one/);
    assert.match(hostRecordProblem({}, HOST), /no DNS record for example\.net/);
  });
  it("then an unproxied record refuses", () => {
    assert.match(hostRecordProblem(planWith({ proxied: false }), HOST), /record for example\.net is not proxied/);
  });
});

describe("given the host's Email Sending records in public DNS, when the pre-flight reads them", () => {
  it("then DKIM at cf-bounce._domainkey and MX at cf-bounce pass, asked of the public resolver with no credential", async () => {
    const calls = [];
    assert.equal(await senderProblem(HOST, resolver(ONBOARDED, { calls })), null);
    assert.equal(calls.length, 2);
    for (const c of calls) {
      assert.equal(c.init.headers.accept, "application/dns-json");
      assert.equal(c.init.headers.authorization, undefined);
      assert.equal(c.init.redirect, "error");
    }
  });
  it("then a host never onboarded refuses, naming both records and the bootstrap step", async () => {
    assert.equal(
      await senderProblem(HOST, resolver({})),
      "sign-in@example.net is not onboarded for Email Sending (no DKIM record at cf-bounce._domainkey.example.net, no MX record at cf-bounce.example.net): run the bootstrap with --onboard-production-mail, wait for the records to appear, then run the deploy again (FU-135)",
    );
  });
  it("then a TXT record there that isn't DKIM doesn't count", async () => {
    const table = { ...ONBOARDED, [`cf-bounce._domainkey.${HOST} TXT`]: [{ type: 16, data: '"v=spf1 -all"' }] };
    assert.match(await senderProblem(HOST, resolver(table)), /\(no DKIM record at cf-bounce\._domainkey\.example\.net\)/);
  });
  it("then an answer of another type (a CNAME on the way) doesn't count as the record", async () => {
    const table = { ...ONBOARDED, [`cf-bounce.${HOST} MX`]: [{ type: 5, data: "elsewhere.example." }] };
    assert.match(await senderProblem(HOST, resolver(table)), /\(no MX record at cf-bounce\.example\.net\)/);
  });
  it("security: then a resolver that fails or can't be reached refuses rather than assume", async () => {
    assert.match(await senderProblem(HOST, resolver(ONBOARDED, { status: 503 })), /could not be checked \(the resolver answered 503\); nothing was assumed/);
    assert.match(await senderProblem(HOST, async () => { throw new Error("offline"); }), /could not be checked \(the resolver could not be reached\)/);
    const garbled = async () => ({ ok: true, status: 200, json: async () => ({ Status: 2 }) });
    assert.match(await senderProblem(HOST, garbled), /could not be checked \(the resolver's answer doesn't read\)/);
  });
});

describe("given every gap at once, when the pre-flight runs", () => {
  it("then it lists the record and the sender together", async () => {
    const f = await preflightFindings({ plan: planWith(null), host: HOST, fetchImpl: resolver({}) });
    assert.equal(f.length, 2);
    assert.match(f[0], /no DNS record/);
    assert.match(f[1], /not onboarded for Email Sending/);
  });
  it("then nothing is left when both hold", async () => {
    assert.deepEqual(await preflightFindings({ plan: planWith({ proxied: true }), host: HOST, fetchImpl: resolver(ONBOARDED) }), []);
  });
  it("security: then a host that isn't a plain DNS name refuses before any lookup", async () => {
    const calls = [];
    for (const host of [undefined, "", "Example.net", "example.net.", "https://example.net", "example.net/x"]) {
      assert.deepEqual(await preflightFindings({ plan: planWith({ proxied: true }), host, fetchImpl: resolver(ONBOARDED, { calls }) }), ["POLYPHONY_PRODUCTION_HOST is not a lower-case DNS name"]);
    }
    assert.equal(calls.length, 0);
  });
});
