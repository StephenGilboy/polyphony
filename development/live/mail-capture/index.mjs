// Staging's mail capture store, replayed over the network (B21;
// INFRA-0007, D-280): Access refuses the store without credentials and with
// a made-up pair; through Access with CI's pair the Worker still refuses
// anything but a well-formed take; CI's take answers 200, no-store and
// nosniff, with an empty list when nobody asked for mail; and a forged
// assertion header next to CI's pair gets nothing more. Every scenario
// targets mail-capture only while it is deployed (it is held until its
// Email Routing rule exists), so the suite is green either side of that.
// Production is OPS-0003's reachability.production-routes, which covers
// held and staging-only Workers. No scenario prints a body.
import { refusedBy, workerReason, MADE_UP } from "../lib/http.mjs";
import { TAKE_PATH, takeOnce } from "./client.mjs";

const targets = (ctx) => (ctx.components.deployed.includes("mail-capture") ? ["mail-capture"] : []);
// JWT-shaped, signed by nobody: {"alg":"ES256","typ":"JWT"}.{"aud":"x"}.
const FORGED_ASSERTION = "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJhdWQiOiJ4In0.forged";
const JSON_TYPE = { "content-type": "application/json" };

const scenario = (name, title, needs, run) => ({ id: `mail-capture.${name}`, title, boundary: "B21", environments: ["staging"], needs, targets, run });
const shape = (res) => `${res.status}${refusedBy(res) === "worker" ? ` (${workerReason(res)})` : refusedBy(res) === "access" ? " from Access" : ""}`;

function expect(checks) {
  const bad = checks.filter((c) => !c.ok).map((c) => c.detail);
  return bad.length ? { ok: false, detail: bad.join("; ") } : { ok: true, detail: checks.map((c) => c.detail).join("; ") };
}

const post = (ctx, options) => ctx.http.request(ctx.url(TAKE_PATH), { method: "POST", headers: JSON_TYPE, body: JSON.stringify({ since: Date.now() }), ...options });

export const scenarios = [
  scenario("refuses-without-credentials", "Given staging's capture store, when a take has no credentials, then Access refuses it before the Worker", [], async (ctx) => {
    const res = await post(ctx, {});
    const ok = refusedBy(res) === "access";
    return { ok, detail: ok ? `${shape(res)}` : `answered ${shape(res)} (Access should refuse it)` };
  }),
  scenario("refuses-made-up-pair", "Given staging's capture store, when a take carries a made-up service-token pair, then Access refuses it", [], async (ctx) => {
    const res = await post(ctx, { withAccess: MADE_UP });
    const ok = refusedBy(res) === "access";
    return { ok, detail: ok ? `${shape(res)}` : `answered ${shape(res)} (Access should refuse it)` };
  }),
  scenario("refuses-bad-requests", "Given CI's pair, when a request is a GET, another path, not JSON or a malformed body, then the Worker refuses it with its fixed answer", ["access"], async (ctx) => {
    const cases = [
      ["GET", () => ctx.http.request(ctx.url(TAKE_PATH), { withAccess: true }), 405, "method_not_allowed"],
      ["another path", () => ctx.http.request(ctx.url("/_mail-capture/all"), { method: "POST", headers: JSON_TYPE, body: "{}", withAccess: true }), 404, "not_found"],
      ["a form", () => ctx.http.request(ctx.url(TAKE_PATH), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "since=1", withAccess: true }), 415, "unsupported_media_type"],
      ["a malformed body", () => ctx.http.request(ctx.url(TAKE_PATH), { method: "POST", headers: JSON_TYPE, body: JSON.stringify({ since: "now" }), withAccess: true }), 400, "bad_request"],
    ];
    const checks = [];
    for (const [what, send, status, reason] of cases) {
      const res = await send();
      checks.push({ ok: res.status === status && workerReason(res) === reason, detail: `${what}: ${shape(res)}` });
    }
    return expect(checks);
  }),
  scenario("ci-takes-once", "Given CI's pair, when it takes from now, then the store answers 200, no-store and nosniff, with nothing in it", ["access"], async (ctx) => {
    const { status, res, messages } = await takeOnce(ctx, Date.now());
    return expect([
      { ok: status === 200 && messages !== null, detail: `take: ${shape(res)}${messages === null ? ", not the store's answer" : ""}` },
      { ok: res.header("cache-control") === "no-store", detail: `cache-control ${res.header("cache-control") === "no-store" ? "no-store" : "missing or other"}` },
      { ok: res.header("x-content-type-options") === "nosniff", detail: `x-content-type-options ${res.header("x-content-type-options") === "nosniff" ? "nosniff" : "missing or other"}` },
      { ok: messages !== null && messages.length === 0, detail: messages === null ? "no message list" : `${messages.length} message(s) since now` },
    ]);
  }),
  scenario("forged-assertion-widens-nothing", "Given CI's pair, when the take also forges Cf-Access-Jwt-Assertion, then it gets no more than CI's own take", ["access"], async (ctx) => {
    const res = await post(ctx, { withAccess: true, headers: { ...JSON_TYPE, "Cf-Access-Jwt-Assertion": FORGED_ASSERTION } });
    let n = null;
    try {
      const v = JSON.parse(res.body);
      n = Array.isArray(v?.messages) ? v.messages.length : null;
    } catch {
      n = null;
    }
    const ok = res.status === 200 && n === 0;
    return { ok, detail: ok ? `${shape(res)}${n === null ? "" : `, ${n} message(s)`}` : `answered ${shape(res)} with ${n ?? "an unreadable"} message list` };
  }),
];
