// CAD-0005 PR 2 (FU-135): `bootstrap.sh --onboard-production-mail` onboards
// production's host (the zone's apex, which carries the Owner's real mail)
// to Email Sending through a one-off token, never touching its MX, SPF or
// DMARC, and records the host. The pinned calls are the whole of what it does.
import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { mailRecordChanges, PRODUCTION_EMAIL_TOKEN, PRODUCTION_MAIL_HOST, productionEmailTokenSpec, productionHost, runProductionMail } from "../../../bootstrap/lib/production-mail.mjs";
import { tokenSpecs } from "../../../bootstrap/lib/bootstrap.mjs";

const HOST = "example.test";
const OWN = {
  [`${HOST} MX`]: [{ type: 15, data: "13 route1.mx.cloudflare.net." }, { type: 15, data: "86 route2.mx.cloudflare.net." }],
  [`${HOST} TXT`]: [{ type: 16, data: '"v=spf1 include:_spf.mx.cloudflare.net ~all"' }, { type: 16, data: '"site-verification=x"' }],
  [`_dmarc.${HOST} TXT`]: [{ type: 16, data: '"v=DMARC1; p=reject"' }],
};
const BOUNCE = {
  [`cf-bounce._domainkey.${HOST} TXT`]: [{ type: 16, data: '"v=DKIM1; k=rsa; p=MIIBfixture"' }],
  [`cf-bounce.${HOST} MX`]: [{ type: 15, data: "10 route1.mx.cloudflare.net." }],
};

/**
 * A world: public DNS (a table, which onboarding extends with the cf-bounce
 * records, or with `onboardChanges` too), Cloudflare (tokens, sending
 * subdomains) and the production environment's variables. Every write is in calls.
 */
function world({ dns = { ...OWN }, sending = [], tokens = {}, variables = {}, addFails = false, deleteFails = false, onboardChanges = {}, dnsStatus = 200 } = {}) {
  const calls = [];
  const table = { ...dns };
  const fetchImpl = async (url, init) => {
    const u = new URL(String(url));
    assert.equal(init.headers.authorization, undefined, "public DNS is asked with no credential");
    const answer = table[`${u.searchParams.get("name")} ${u.searchParams.get("type")}`];
    return { ok: dnsStatus === 200, status: dnsStatus, json: async () => (answer === undefined ? { Status: 3 } : { Status: 0, Answer: answer }) };
  };
  const cf = {
    findToken: async (name) => tokens[name] ?? null,
    createToken: async ({ name, permissions, expiresInDays }) => {
      calls.push(["createToken", name, permissions, expiresInDays]);
      return { id: `id-of-${name}`, value: `value-of-${name}` };
    },
    deleteToken: async (id) => {
      calls.push(["deleteToken", id]);
      if (deleteFails) throw new Error("DELETE token answered 500");
    },
    withToken: (value) => {
      calls.push(["withToken", value]);
      return {
        sendingSubdomains: async () => sending,
        addSendingSubdomain: async (name) => {
          calls.push(["addSendingSubdomain", name]);
          if (addFails) throw new Error("Cloudflare API POST /zones/<zone>/email/sending/subdomains answered 400");
          sending.push({ name, enabled: true });
          Object.assign(table, BOUNCE, onboardChanges);
        },
        // Present on the real adapter; production's onboarding must never call them.
        enableRoutingDns: async () => calls.push(["enableRoutingDns"]),
      };
    },
  };
  const vars = { production: { ...variables } };
  const variableOf = async (env, name) => vars[env]?.[name];
  const setVariable = async (env, name, value) => {
    calls.push(["setVariable", env, name, value]);
    (vars[env] ??= {})[name] = value;
  };
  return { calls, cf, fetchImpl, vars, variableOf, setVariable };
}
const go = (w, lines = []) => runProductionMail({ cf: w.cf, host: HOST, variableOf: w.variableOf, setVariable: w.setVariable, fetchImpl: w.fetchImpl, log: (l) => lines.push(l) });

describe("given production's host, never onboarded, with the Owner's DMARC policy", () => {
  it("then it onboards the host through a one-off token, deletes it, and records the host; the host's MX, SPF and DMARC stay as they were", async () => {
    const w = world();
    const lines = [];
    assert.deepEqual(await go(w, lines), { changed: 2 });
    assert.deepEqual(w.calls, [
      ["createToken", PRODUCTION_EMAIL_TOKEN, [{ name: "Email Sending Write", scope: "account" }], 1],
      ["withToken", `value-of-${PRODUCTION_EMAIL_TOKEN}`],
      ["addSendingSubdomain", HOST],
      ["deleteToken", `id-of-${PRODUCTION_EMAIL_TOKEN}`],
      ["setVariable", "production", PRODUCTION_MAIL_HOST, HOST],
    ]);
    assert.match(lines.join("\n"), /own MX, SPF and DMARC are unchanged/);
  });
  it("then a second run changes nothing and mints no token (its records are in public DNS)", async () => {
    const w = world();
    await go(w);
    const before = w.calls.length;
    const lines = [];
    assert.deepEqual(await go(w, lines), { changed: 0 });
    assert.equal(w.calls.length, before);
    assert.match(lines.join("\n"), /already onboarded for Email Sending .*kept/);
  });
  it("then a host Cloudflare already lists is not added again", async () => {
    const w = world({ sending: [{ name: HOST, enabled: true }] });
    await go(w);
    assert.deepEqual(w.calls.map((c) => c[0]), ["createToken", "withToken", "deleteToken", "setVariable"]);
  });
});

describe("security: given the one-off token", () => {
  it("then it holds Email Sending Write on the account only, for a day, and no CI token holds Email Sending", () => {
    assert.deepEqual(productionEmailTokenSpec(), { permissions: [{ name: "Email Sending Write", scope: "account" }], expiresInDays: 1 });
    for (const t of Object.values(tokenSpecs())) assert.ok(!t.permissions.some((p) => /^Email Sending/.test(p.name)));
  });
  it("then one left by a run that died is deleted first, never reused", async () => {
    const w = world({ tokens: { [PRODUCTION_EMAIL_TOKEN]: { id: "leftover" } } });
    await go(w);
    assert.deepEqual(w.calls.slice(0, 2).map((c) => c.slice(0, 2)), [["deleteToken", "leftover"], ["createToken", PRODUCTION_EMAIL_TOKEN]]);
  });
  it("then a Cloudflare refusal still deletes it, records nothing, and says what Cloudflare answered", async () => {
    const w = world({ addFails: true });
    await assert.rejects(go(w), /production mail: Cloudflare refused to onboard example\.test for Email Sending \(.*answered 400\); nothing else was changed/);
    assert.equal(w.calls.at(-1)[0], "deleteToken");
    assert.equal(w.vars.production[PRODUCTION_MAIL_HOST], undefined);
  });
  it("then a failed delete after a refusal reports the refusal and says the next run deletes it", async () => {
    const w = world({ addFails: true, deleteFails: true });
    const lines = [];
    await assert.rejects(go(w, lines), /Cloudflare refused to onboard/);
    assert.match(lines.join("\n"), /couldn't delete the one-off token .*the next run deletes it/);
  });
});

describe("security: given the host's own mail records (the Owner's real mail)", () => {
  it("then a host without a DMARC record refuses before any token or write (onboarding would add p=reject)", async () => {
    const dns = { ...OWN };
    delete dns[`_dmarc.${HOST} TXT`];
    const w = world({ dns });
    await assert.rejects(go(w), /example\.test has no DMARC record; onboarding would add one with p=reject.*Nothing was changed/);
    assert.deepEqual(w.calls, []);
  });
  it("then MX, SPF or DMARC changing during the onboarding stops the run loudly and records nothing", async () => {
    for (const [key, data] of [[`${HOST} MX`, "5 mx.elsewhere.example."], [`${HOST} TXT`, '"v=spf1 -all"'], [`_dmarc.${HOST} TXT`, '"v=DMARC1; p=none"']]) {
      const w = world({ onboardChanges: { [key]: [{ type: key.endsWith("MX") ? 15 : 16, data }] } });
      await assert.rejects(go(w), /production mail: STOP, the host's own mail records changed during onboarding/, key);
      assert.equal(w.vars.production[PRODUCTION_MAIL_HOST], undefined, key);
    }
  });
  it("then unreadable public DNS refuses before any token", async () => {
    const w = world({ dnsStatus: 503 });
    await assert.rejects(go(w), /could not be read \(the resolver answered 503\); nothing was changed/);
    assert.deepEqual(w.calls, []);
  });
  it("then it never asks for routing DNS (the apex's Email Routing is the Owner's)", async () => {
    const w = world();
    await go(w);
    assert.ok(!w.calls.some((c) => c[0] === "enableRoutingDns"));
  });
  it("then the comparison names what moved", () => {
    assert.deepEqual(mailRecordChanges({ mx: ["a"], spf: [], dmarc: ["d"] }, { mx: ["a"], spf: [], dmarc: ["d"] }), []);
    assert.deepEqual(mailRecordChanges({ mx: ["a"], spf: [], dmarc: ["d"] }, { mx: ["b"], spf: [], dmarc: [] }), ['the host\'s MX changed: was ["a"], now ["b"]', 'the host\'s DMARC changed: was ["d"], now []']);
  });
});

describe("given where production's host comes from", () => {
  const none = async () => undefined;
  it("then the config's production entry wins, then staging's, then the production environment's variable", async () => {
    assert.equal(await productionHost({ config: { variables: { production: { POLYPHONY_PRODUCTION_HOST: "a.test" }, staging: { POLYPHONY_PRODUCTION_HOST: "b.test" } } }, variableOf: none }), "a.test");
    assert.equal(await productionHost({ config: { variables: { staging: { POLYPHONY_PRODUCTION_HOST: "b.test" } } }, variableOf: none }), "b.test");
    assert.equal(await productionHost({ config: {}, variableOf: async (env, n) => (env === "production" && n === "POLYPHONY_PRODUCTION_HOST" ? "c.test" : undefined) }), "c.test");
  });
  it("security: then a missing or misshaped host refuses before anything", async () => {
    await assert.rejects(productionHost({ config: {}, variableOf: none }), /POLYPHONY_PRODUCTION_HOST is not set/);
    for (const h of ["https://a.test", "A.test", "a.test.", "a.test/x"]) {
      await assert.rejects(productionHost({ config: { variables: { production: { POLYPHONY_PRODUCTION_HOST: h } } }, variableOf: none }), /not a lower-case DNS name/, h);
    }
  });
});
