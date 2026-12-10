// INFRA-0007 (FU-536): the read-only pre-flight before switching staging's
// mail capture on. A fake resolver stands in for public DNS; nothing here
// touches the network or writes outside the test's own file sink.
import { test } from "node:test";
import assert from "node:assert/strict";
import { apexChanges, main, preflightFindings } from "../../../infra/lib/mail-preflight.mjs";

const APEX = "owner-fixture.net";
const HOST = `staging.${APEX}`;
const READY = { mx: ["10 route1.mx.cloudflare.net", "20 route2.mx.cloudflare.net"], spf: ["v=spf1 include:_spf.mx.cloudflare.net ~all"] };
const PERMS = [{ name: "Email Routing Rules Write", scope: "zone" }];

function resolver({ mx = [{ priority: 10, exchange: "route1.mx.cloudflare.net" }, { priority: 20, exchange: "route2.mx.cloudflare.net" }], txt = [["v=spf1 include:_spf.mx.cloudflare.net ~all"]] } = {}) {
  return { resolveMx: async () => mx, resolveTxt: async () => txt };
}

function io() {
  const got = { log: [], error: [], files: new Map() };
  return {
    got,
    opts: { log: (s) => got.log.push(s), error: (s) => got.error.push(s), writeFile: (f, s) => got.files.set(f, s), readFile: (f) => got.files.get(f) },
  };
}

test("given an apex whose mail is Cloudflare's and a deploy token with Email Routing Rules Write, the pre-flight finds no gap", () => {
  assert.deepEqual(preflightFindings({ apex: APEX, host: HOST, records: READY, permissions: PERMS }), []);
});

test("given every gap at once, the pre-flight lists them all in one run rather than stopping at the first", () => {
  const found = preflightFindings({ apex: APEX, host: HOST, records: { mx: ["10 mx.other-mail.example"], spf: ["v=spf1 -all"] }, permissions: [] });
  assert.equal(found.length, 3, found.join("\n"));
  assert.match(found[0], /MX records are not all Cloudflare's.*FU-135/);
  assert.match(found[1], /SPF record does not include/);
  assert.match(found[2], /lacks Email Routing Rules Write/);
});

test("given no SPF record or two, the pre-flight names the count", () => {
  assert.match(preflightFindings({ apex: APEX, host: HOST, records: { ...READY, spf: [] }, permissions: PERMS })[0], /has 0 SPF records/);
  assert.match(preflightFindings({ apex: APEX, host: HOST, records: { ...READY, spf: [READY.spf[0], "v=spf1 -all"] }, permissions: PERMS })[0], /has 2 SPF records/);
});

test("given a host outside the apex, the pre-flight refuses its arguments", () => {
  assert.match(preflightFindings({ apex: APEX, host: "staging.other.example", records: READY, permissions: PERMS })[0], /--host/);
});

test("given the apex's records before and after, any change is named and an unchanged apex gives none", () => {
  assert.deepEqual(apexChanges(READY, READY), []);
  const changed = apexChanges(READY, { ...READY, mx: ["10 mx.other-mail.example"] });
  assert.equal(changed.length, 1);
  assert.match(changed[0], /MX changed/);
});

test("given a ready apex, the before run keeps its records and the after run against them passes", async () => {
  const { got, opts } = io();
  assert.equal(await main(["--apex", APEX, "--host", HOST, "--save", "before.json"], { ...opts, resolver: resolver() }), 0, got.error.join("\n"));
  assert.deepEqual(JSON.parse(got.files.get("before.json")), READY);
  assert.equal(await main(["--apex", APEX, "--host", HOST, "--before", "before.json"], { ...opts, resolver: resolver() }), 0, got.error.join("\n"));
  assert.match(got.log.at(-1), /apex is unchanged/);
});

test("security: given the apex's MX changed after the bootstrap, the after run fails and says to stop", async () => {
  const { got, opts } = io();
  await main(["--apex", APEX, "--host", HOST, "--save", "before.json"], { ...opts, resolver: resolver() });
  const code = await main(["--apex", APEX, "--host", HOST, "--before", "before.json"], { ...opts, resolver: resolver({ mx: [{ priority: 10, exchange: "mx.other-mail.example" }] }) });
  assert.equal(code, 1);
  assert.ok(got.error.some((l) => /MX changed.*stop/.test(l)), got.error.join("\n"));
});

test("security: given the apex's SPF changed after the bootstrap, the after run fails and says to stop", async () => {
  const { got, opts } = io();
  await main(["--apex", APEX, "--host", HOST, "--save", "before.json"], { ...opts, resolver: resolver() });
  const code = await main(["--apex", APEX, "--host", HOST, "--before", "before.json"], { ...opts, resolver: resolver({ txt: [["v=spf1 include:_spf.mx.cloudflare.net include:other-mail.example ~all"]] }) });
  assert.equal(code, 1);
  assert.ok(got.error.some((l) => /SPF changed.*stop/.test(l)), got.error.join("\n"));
});

test("given Email Routing Rules Write only at account scope, the pre-flight still names it as missing", () => {
  const found = preflightFindings({ apex: APEX, host: HOST, records: READY, permissions: [{ name: "Email Routing Rules Write", scope: "account" }] });
  assert.equal(found.length, 1);
  assert.match(found[0], /lacks Email Routing Rules Write/);
});

test("given a gap, the before run writes nothing, so a later after run can't compare against a bad snapshot", async () => {
  const { got, opts } = io();
  const code = await main(["--apex", APEX, "--host", HOST, "--save", "before.json"], { ...opts, resolver: resolver({ mx: [] }) });
  assert.equal(code, 1);
  assert.equal(got.files.size, 0);
});

test("given neither or both of --save and --before, the pre-flight refuses with exit 2 and reads nothing", async () => {
  const { opts } = io();
  const touched = { resolveMx: async () => assert.fail("read DNS"), resolveTxt: async () => assert.fail("read DNS") };
  assert.equal(await main(["--apex", APEX, "--host", HOST], { ...opts, resolver: touched }), 2);
  assert.equal(await main(["--apex", APEX, "--host", HOST, "--save", "a", "--before", "b"], { ...opts, resolver: touched }), 2);
});
