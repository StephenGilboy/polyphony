// OPS-0009: the staging state rotation's pure core and its routing, against
// an in-memory state (the real-tofu scenarios are in
// development/scripts/tests/deploy/state-rotate.test.sh). Security scenarios
// first (D-35).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FORMS, OUTCOME, TARGET, derivedRows, hclString, planChanges, preconditions, readHcl, redact, rewriteHcl, rotate, route } from "../../../deploy/lib/state-rotate.mjs";

// Made at run time, never a real value (gitleaks: no token-like literals).
const CURRENT = ["current", "passphrase", "fixture", "0001"].join("-");
const NEXT = ["next", "passphrase", "fixture", "0002"].join("-");
const passes = { current: CURRENT, next: NEXT };

// An in-memory state in one of the four forms, read and rewritten the way
// tofu does: a form reads only itself, and a rewrite needs the state to read
// under `from` and the two forms' provider names to differ.
// Faults: noopRewrite (a rewrite that reports success but leaves the state
// where it was), alsoReads (forms that read too, from the start or only after
// a rewrite), planError (forms whose plan fails).
function fakeTofu(form, { cleanUnder = new Set(["A", "C"]), failRewriteAt = -1, noopRewrite = false, alsoReads = new Set(), alsoReadsAfterRewrite = new Set(), planError = new Set() } = {}) {
  const calls = [];
  let rewrites = 0;
  const t = {
    calls,
    get form() {
      return form;
    },
    reads: async (f) => (calls.push(`reads ${f}`), f === form || alsoReads.has(f) || (rewrites > 0 && alsoReadsAfterRewrite.has(f))),
    plan: async (f) => {
      calls.push(`plan ${f}`);
      if (f !== form || planError.has(f)) return "error";
      return cleanUnder.has(f) ? "clean" : "changes";
    },
    rewrite: async (from, to) => {
      calls.push(`rewrite ${from} ${to}`);
      if (rewrites++ === failRewriteAt) return false;
      if (noopRewrite) return true;
      if (from !== form || FORMS[from].name === FORMS[to].name) return false;
      form = to;
      return true;
    },
  };
  return t;
}
const run = (mode, t, extra = {}) => rotate({ mode, passes, derived: [], tofu: t, log: () => {}, ...extra });

test("security: given any rewrite, the HCL keeps enforced, never names unencrypted, and reads only from the form it rewrites", () => {
  for (const [from, to] of [["A", "B"], ["B", "C"], ["C", "D"], ["D", "A"], ["B", "A"], ["D", "C"]]) {
    const r = rewriteHcl(from, to, passes);
    assert.doesNotMatch(r.hcl, /unencrypted/, `${from}->${to}`);
    assert.equal((r.hcl.match(/enforced\s*=\s*true/g) ?? []).length, 2, `${from}->${to}: state and plan both enforced`);
    assert.match(r.hcl, new RegExp(`state \\{[^]*method\\s*=\\s*method\\.aes_gcm\\.${FORMS[to].name}[^]*fallback \\{\\s*method\\s*=\\s*method\\.aes_gcm\\.${FORMS[from].name}\\s*\\}`), `${from}->${to}`);
  }
});

test("security: given a passphrase with quotes, backslashes, newlines or template markers, the HCL string escapes them", () => {
  assert.equal(hclString('a"b\\c'), '"a\\"b\\\\c"');
  assert.equal(hclString("a\nb\rc\td"), '"a\\nb\\rc\\td"');
  assert.equal(hclString("x${y}%{z}"), '"x$${y}%%{z}"');
  const odd = 'p"${q}\\' + "-0123456789";
  const r = rewriteHcl("A", "B", { current: CURRENT, next: odd });
  assert.ok(r.hcl.includes(hclString(odd)));
  assert.ok(!r.hcl.includes(odd), "the raw value never appears unescaped");
});

test("security: given a rewrite between two forms with the same provider name, it is refused (pbkdf2's metadata is per name)", () => {
  assert.throws(() => rewriteHcl("A", "C", passes), /same provider name/);
  assert.throws(() => rewriteHcl("B", "D", passes), /same provider name/);
});

// FER-0012 acceptance (D-374): a staging state rotation leaves the Owner's TOTP secret alone.
test("given a staging state rotation, the Owner's staging TOTP secret is not among the rows it names: owner-totp is not derived, and the committed manifest has no derived row", () => {
  assert.deepEqual(derivedRows({ workers: { fermata: [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }] } }), []);
  const committed = JSON.parse(readFileSync(new URL("../../../deploy/secrets.json", import.meta.url), "utf8"));
  assert.deepEqual(derivedRows(committed), []);
});

test("given a row derived from the passphrase in the secrets manifest, the rotation goes ahead, and the job names it for the next deploy (FU-605, FER-0007 PR 6b)", async () => {
  assert.deepEqual(derivedRows({ workers: { fermata: [{ name: "SOME_KEY", kind: "derived-other" }, { name: "SIGN_IN_LINK_KEY", kind: "random32" }] } }), ["fermata.SOME_KEY"]);
  assert.deepEqual(derivedRows({ workers: { fermata: [{ name: "SIGN_IN_LINK_KEY", kind: "random32" }] } }), []);
  assert.equal(preconditions({ mode: "forward", current: CURRENT, next: NEXT, derived: ["fermata.SOME_KEY"] }), null);
  const seen = [];
  const r = await run("forward", fakeTofu("A"), { derived: ["fermata.SOME_KEY"], log: (l) => seen.push(l) });
  assert.equal(r.line, OUTCOME.rewritten);
  assert.equal(r.code, 0);
  assert.match(seen.join("\n"), /staging's next deploy puts these again.*fermata\.SOME_KEY.*FU-605/);
  const back = [];
  await run("back", fakeTofu("C"), { derived: ["fermata.SOME_KEY"], log: (l) => back.push(l) });
  assert.match(back.join("\n"), /staging's next deploy puts these again/, "back changes the passphrase too");
  const none = [];
  await run("forward", fakeTofu("A"), { log: (l) => none.push(l) });
  assert.doesNotMatch(none.join("\n"), /puts these again/);
});

test("security: given a mode other than exactly forward or back, a missing NEXT, or NEXT equal to CURRENT, it refuses before tofu runs", async () => {
  for (const mode of ["", "Forward", "forward ", "backward", undefined]) {
    const t = fakeTofu("A");
    const r = await run(mode, t);
    assert.match(r.line, /^refused, nothing changed: POLYPHONY_STATE_ROTATE_MODE must be forward or back/, String(mode));
    assert.deepEqual(t.calls, []);
  }
  for (const next of ["", undefined, "  "]) {
    const t = fakeTofu("A");
    const r = await rotate({ mode: "forward", passes: { current: CURRENT, next }, derived: [], tofu: t, log: () => {} });
    assert.match(r.line, /^refused, nothing changed: TF_STATE_PASSPHRASE_NEXT is not set/);
    assert.deepEqual(t.calls, []);
  }
  const t = fakeTofu("C");
  const r = await rotate({ mode: "back", passes: { current: NEXT, next: NEXT }, derived: [], tofu: t, log: () => {} });
  assert.equal(r.line, OUTCOME.alreadyPromoted);
  assert.equal(r.code, 1);
  assert.deepEqual(t.calls, []);
});

test("security: given any outcome, no line the rotation logs or returns holds either passphrase", async () => {
  const seen = [];
  for (const [mode, form, opts] of [["forward", "A", {}], ["back", "C", {}], ["forward", "A", { cleanUnder: new Set() }], ["forward", "A", { failRewriteAt: 1 }], ["back", "B", {}]]) {
    const r = await rotate({ mode, passes, derived: [], tofu: fakeTofu(form, opts), log: (l) => seen.push(l) });
    seen.push(r.line);
  }
  for (const l of seen) assert.ok(!l.includes(CURRENT) && !l.includes(NEXT), l);
  assert.ok(seen.length > 10);
});

test("given each form and mode, the route reaches the target through forms whose names differ at each step", () => {
  assert.deepEqual(TARGET, { forward: "C", back: "A" });
  const want = { forward: { A: ["B", "C"], B: ["C"], C: [], D: ["C"] }, back: { A: [], B: ["A"], C: ["D", "A"], D: ["A"] } };
  for (const mode of ["forward", "back"]) {
    for (const form of ["A", "B", "C", "D"]) {
      const steps = route(form, mode);
      assert.deepEqual(steps, want[mode][form], `${mode} from ${form}`);
      let at = form;
      for (const s of steps) {
        assert.notEqual(FORMS[at].name, FORMS[s].name, `${mode} ${at}->${s}`);
        at = s;
      }
      assert.equal(at, TARGET[mode]);
    }
  }
});

test("given a form, readHcl reads it alone: the native forms need no override, the next-named ones carry no fallback", () => {
  assert.deepEqual(readHcl("A", passes), { hcl: null, statePassphrase: CURRENT });
  assert.deepEqual(readHcl("C", passes), { hcl: null, statePassphrase: NEXT });
  for (const [f, pass] of [["B", NEXT], ["D", CURRENT]]) {
    const r = readHcl(f, passes);
    assert.ok(r.hcl.includes(hclString(pass)), f);
    assert.doesNotMatch(r.hcl, /fallback/);
    assert.match(r.hcl, /state \{[^}]*method\s*=\s*method\.aes_gcm\.next/);
    assert.doesNotMatch(r.hcl, /unencrypted/);
  }
});

test("given a rewrite, the state provider takes the passphrase of the state-named form and the next provider the other's", () => {
  assert.equal(rewriteHcl("A", "B", passes).statePassphrase, CURRENT);
  assert.ok(rewriteHcl("A", "B", passes).hcl.includes(hclString(NEXT)));
  assert.equal(rewriteHcl("B", "C", passes).statePassphrase, NEXT);
  assert.ok(rewriteHcl("B", "C", passes).hcl.includes(hclString(NEXT)));
  assert.equal(rewriteHcl("C", "D", passes).statePassphrase, NEXT);
  assert.ok(rewriteHcl("C", "D", passes).hcl.includes(hclString(CURRENT)));
  assert.equal(rewriteHcl("D", "A", passes).statePassphrase, CURRENT);
});

test("given state under the current passphrase and a clean plan, forward rewrites it to the next passphrase and verifies", async () => {
  const t = fakeTofu("A");
  const r = await run("forward", t);
  assert.equal(r.line, OUTCOME.rewritten);
  assert.equal(r.code, 0);
  assert.equal(t.form, "C");
  assert.ok(t.calls.includes("plan A"), "the clean-plan check ran first");
  assert.ok(t.calls.indexOf("plan A") < t.calls.indexOf("rewrite A B"));
  assert.ok(t.calls.includes("plan C"), "forward checks the plan under the new passphrase");
});

test("given staging's plan isn't clean under the old passphrase, when forward runs, then it refuses and nothing changes", async () => {
  const t = fakeTofu("A", { cleanUnder: new Set() });
  const r = await run("forward", t);
  assert.match(r.line, /^refused, nothing changed: staging's plan isn't clean/);
  assert.equal(r.code, 1);
  assert.equal(t.form, "A");
  assert.ok(!t.calls.some((c) => c.startsWith("rewrite")));
});

test("given the state already at the target, a re-run says done and rewrites nothing", async () => {
  for (const [mode, form] of [["forward", "C"], ["back", "A"]]) {
    const t = fakeTofu(form);
    const r = await run(mode, t);
    assert.equal(r.line, OUTCOME.done, mode);
    assert.equal(r.code, 0);
    assert.ok(!t.calls.some((c) => c.startsWith("rewrite")), mode);
  }
});

test("given forward cut after its first rewrite, a re-run finishes; given back cut after its first, a forward run finishes too", async () => {
  const t = fakeTofu("A", { failRewriteAt: 1 });
  const cut = await run("forward", t);
  assert.match(cut.line, /^failed: /);
  assert.equal(cut.code, 1);
  assert.equal(t.form, "B");
  const again = await run("forward", fakeTofu("B"));
  assert.equal(again.line, OUTCOME.rewritten);
  const back = fakeTofu("C", { failRewriteAt: 1 });
  await run("back", back);
  assert.equal(back.form, "D");
  const fwd = fakeTofu("D");
  assert.equal((await run("forward", fwd)).line, OUTCOME.rewritten);
  assert.equal(fwd.form, "C");
});

test("given forward cut after its first rewrite, back returns the state to the current passphrase", async () => {
  const t = fakeTofu("B");
  const r = await run("back", t);
  assert.equal(r.line, OUTCOME.rewritten);
  assert.equal(t.form, "A");
});

test("given back from the next passphrase with an unclean plan, it rewrites and reports the plan instead of refusing", async () => {
  const t = fakeTofu("C", { cleanUnder: new Set() });
  const r = await run("back", t);
  assert.equal(r.line, OUTCOME.rewrittenPlanChanges);
  assert.equal(r.code, 0);
  assert.equal(t.form, "A");
});

test("given forward rewritten but the plan under the new passphrase isn't clean, it fails naming that, with the state rewritten", async () => {
  const t = fakeTofu("B", { cleanUnder: new Set(["A"]) });
  const r = await run("forward", t);
  assert.match(r.line, /^failed: rewritten, but staging's plan under the new passphrase isn't clean/);
  assert.equal(r.code, 1);
  assert.equal(t.form, "C");
});

test("given no form reads the state, it fails saying so and rewrites nothing", async () => {
  const none = fakeTofu("Z");
  const r = await run("forward", none);
  assert.match(r.line, /^failed: neither passphrase reads staging's state/);
  assert.ok(!none.calls.some((c) => c.startsWith("rewrite") || c.startsWith("plan")));
});

test("given every outcome line, preconditions and outcomes share the one result shape", () => {
  assert.equal(preconditions({ mode: "forward", current: CURRENT, next: NEXT, derived: [] }), null);
  for (const k of ["done", "rewritten", "rewrittenPlanChanges", "alreadyPromoted"]) assert.equal(typeof OUTCOME[k], "string", k);
  assert.equal(OUTCOME.alreadyPromoted, "refused, already promoted");
  assert.equal(OUTCOME.done, "done, already rewritten");
  assert.equal(OUTCOME.rewritten, "rewritten");
  assert.equal(OUTCOME.rewrittenPlanChanges, "rewritten; the plan shows changes, the next deploy applies them");
});

// Round 1 (PR 1): the checks after classification each fail the run.
const noRewriteAfter = (calls, i) => !calls.slice(i + 1).some((c) => c.startsWith("rewrite"));

test("security: given the state reads as two forms, it fails and rewrites nothing", async () => {
  const t = fakeTofu("A", { alsoReads: new Set(["B"]) });
  const r = await run("forward", t);
  assert.equal(r.line, "failed: staging's state reads as forms A and B; expected exactly one, so nothing changed");
  assert.ok(!t.calls.some((c) => c.startsWith("rewrite") || c.startsWith("plan")));
});

test("security: given forward from the current passphrase whose plan fails, it refuses and rewrites nothing", async () => {
  const t = fakeTofu("A", { planError: new Set(["A"]) });
  const r = await run("forward", t);
  assert.equal(r.line, "refused, nothing changed: staging's plan failed under the current passphrase (see above)");
  assert.equal(r.code, 1);
  assert.ok(!t.calls.some((c) => c.startsWith("rewrite")));
});

test("security: given a rewrite that leaves the state where it was, verification fails naming the target", async () => {
  for (const [mode, form, target] of [["forward", "B", "C"], ["back", "D", "A"]]) {
    const t = fakeTofu(form, { noopRewrite: true });
    const r = await run(mode, t);
    assert.equal(r.line, `failed: the state doesn't read as ${target} after the rewrite`, mode);
    assert.equal(r.code, 1);
    assert.ok(!t.calls.some((c) => c.startsWith("plan")), `${mode}: no plan after a failed verification`);
  }
});

test("security: given the other passphrase still reads after the rewrite, verification fails naming that form", async () => {
  for (const [mode, form, still, which] of [["forward", "A", "D", "current"], ["back", "C", "B", "next"]]) {
    const t = fakeTofu(form, { alsoReadsAfterRewrite: new Set([still]) });
    const r = await run(mode, t);
    assert.equal(r.line, `failed: the ${which} passphrase still reads the state (form ${still})`, mode);
    assert.ok(!t.calls.some((c) => c.startsWith("plan ") && c !== "plan A"), `${mode}: no plan under the target after a failed verification`);
  }
});

test("given the state already at the target, done still verifies the target and both forms of the other passphrase", async () => {
  for (const [mode, form, others] of [["forward", "C", ["A", "D"]], ["back", "A", ["B", "C"]]]) {
    const t = fakeTofu(form);
    await run(mode, t);
    const after = t.calls.slice(4);
    assert.deepEqual(after.slice(0, 3), [`reads ${form}`, ...others.map((f) => `reads ${f}`)], mode);
    assert.ok(noRewriteAfter(t.calls, -1));
  }
});

test("security: given tofu's error text echoing either passphrase, raw or as an HCL string, redact hides it", () => {
  const odd = 'a"b\\c' + "-0123456789abcdef";
  const text = `bad ${CURRENT} and ${NEXT} in ${rewriteHcl("A", "B", { current: CURRENT, next: odd }).hcl} and ${odd}`;
  const out = redact(text, [[CURRENT, "<passphrase>"], [odd, "<next passphrase>"]]);
  assert.ok(!out.includes(CURRENT) && !out.includes(odd) && !out.includes(hclString(odd).slice(1, -1)), out);
  assert.match(out, /<next passphrase>/);
});

test("given a plan's JSON, planChanges lists only addresses and actions, never a value", () => {
  const m = (address, actions, after) => ({ address, mode: "managed", change: { actions, before: after && Object.fromEntries(Object.keys(after).map((k) => [k, "v0"])), after } });
  const plan = { resource_changes: [m("a.b", ["update"], { secret: "v1" }), m("c.d", ["no-op"]), m("e.f", ["delete", "create"]), { address: 'data.x.private["owner@example.net"]', mode: "data", change: { actions: ["read"] } }], resource_drift: [m("g.h", ["update"], { x: "v2" })] };
  assert.deepEqual(planChanges(plan), ["update a.b (changes: secret)", "delete+create e.f", "drift: update g.h (changes: x)"], "data sources are left out; an update names its changed attributes, never their values");
  assert.ok(!planChanges(plan).join("\n").includes("v1"));
  assert.deepEqual(planChanges({}), []);
});
