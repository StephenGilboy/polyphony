#!/usr/bin/env node
// Re-encrypts staging's OpenTofu state from its current passphrase to the
// next one, or back (OPS-0009, D-317). The bootstrap's `--rotate
// staging-state` writes TF_STATE_PASSPHRASE_NEXT to the staging environment,
// sets POLYPHONY_STATE_ROTATE_MODE and dispatches state-rotate.yml, whose
// state-rotate.sh runs this.
//
// pbkdf2's metadata in the state is keyed by the key provider's name, so a
// passphrase can't change under the same name in one step: the state moves
// through a provider named `next`. The state is in one of four forms:
//   A  provider state, the current passphrase   (where it starts)
//   B  provider next,  the next passphrase
//   C  provider state, the next passphrase      (forward's target)
//   D  provider next,  the current passphrase
// Each rewrite is `apply -refresh-only` reading one form (the fallback) and
// writing the other, whose provider name differs. OpenTofu's TF_ENCRYPTION
// can't declare variables, so the HCL carries the `next` provider's
// passphrase as a literal, and lives only in that one tofu process's
// environment: never exported, never in a file, never printed
// (tofu-env.sh strips it for every other entry point).
//
// Usage: state-rotate.mjs run --chdir <root dir> --workdir <dir> [--secrets <manifest>]
//   reads the state-rotate job's environment (lib/config.mjs); prints its
//   steps and, last, "state-rotate: <outcome>". Exit 0 rewritten or done.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rootEnv } from "./config.mjs";
import { tofuHostVars } from "../../infra/lib/deploy-config.mjs";
import { changedAttributes } from "../../infra/lib/plan-summary.mjs";

/** The four forms: the provider name the state is under, and which passphrase. */
export const FORMS = Object.freeze({
  A: { name: "state", pass: "current" },
  B: { name: "next", pass: "next" },
  C: { name: "state", pass: "next" },
  D: { name: "next", pass: "current" },
});
export const TARGET = Object.freeze({ forward: "C", back: "A" });
const ROUTES = {
  forward: { A: ["B", "C"], B: ["C"], C: [], D: ["C"] },
  back: { A: [], B: ["A"], C: ["D", "A"], D: ["A"] },
};
const OTHER = { current: "next", next: "current" };

export const OUTCOME = Object.freeze({
  done: "done, already rewritten",
  rewritten: "rewritten",
  rewrittenPlanChanges: "rewritten; the plan shows changes, the next deploy applies them",
  alreadyPromoted: "refused, already promoted",
});
const refused = (why) => ({ line: `refused, nothing changed: ${why}`, code: 1 });
const failed = (why) => ({ line: `failed: ${why}`, code: 1 });
const ok = (line) => ({ line, code: 0 });

/** The forms a state in `form` passes through to reach mode's target. */
export function route(form, mode) {
  const r = ROUTES[mode]?.[form];
  if (!r) throw new Error(`no route from ${form} in mode ${mode}`);
  return [...r];
}

/** A value as an HCL string literal: escapes, and no template interpolation. */
export function hclString(value) {
  const body = String(value)
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t")
    .replaceAll("${", () => "$${")
    .replaceAll("%{", () => "%%{");
  return `"${body}"`;
}

const nextProvider = (pass) => `key_provider "pbkdf2" "next" {
  passphrase = ${hclString(pass)}
}

method "aes_gcm" "next" {
  keys = key_provider.pbkdf2.next
}
`;

const targets = (write, read) => {
  const fallback = read ? `\n  fallback {\n    method = method.aes_gcm.${read}\n  }` : "";
  return `
state {
  method   = method.aes_gcm.${write}
  enforced = true${fallback}
}

plan {
  method   = method.aes_gcm.${write}
  enforced = true
}
`;
};

/**
 * How tofu reads a form alone: { hcl, statePassphrase }. The forms under
 * the name state need no override (hcl null): the root's own block reads
 * them with TF_VAR_state_passphrase.
 */
export function readHcl(form, passes) {
  const f = FORMS[form];
  if (!f) throw new Error(`unknown form: ${form}`);
  const pass = passes[f.pass];
  if (f.name === "state") return { hcl: null, statePassphrase: pass };
  return { hcl: nextProvider(pass) + targets("next", null), statePassphrase: pass };
}

/**
 * How tofu rewrites the state from one form to another: write `to`, read
 * `from` as the fallback. The two must have different provider names.
 */
export function rewriteHcl(from, to, passes) {
  const a = FORMS[from];
  const b = FORMS[to];
  if (!a || !b) throw new Error(`unknown form: ${from} or ${to}`);
  if (a.name === b.name) throw new Error(`can't rewrite ${from} to ${to}: the same provider name (pbkdf2's metadata is per name)`);
  const stateForm = a.name === "state" ? a : b;
  const nextForm = a.name === "next" ? a : b;
  return { hcl: nextProvider(passes[nextForm.pass]) + targets(b.name, a.name), statePassphrase: passes[stateForm.pass] };
}

/**
 * The secrets manifest's rows derived from staging's passphrase, as
 * component.NAME: the derived-* kinds. A rotation names them: their source
 * fingerprint changes, so staging's next deploy puts them again (FU-605,
 * FER-0007 PR 6a/6b). owner-totp is not one: each environment's comes from
 * the bootstrap, so a rotation leaves the Owner's authenticator alone
 * (FER-0012, D-374).
 */
export function derivedRows(doc) {
  const out = [];
  for (const [component, rows] of Object.entries(doc?.workers ?? {})) {
    for (const r of Array.isArray(rows) ? rows : []) if (String(r?.kind).startsWith("derived-")) out.push(`${component}.${r.name}`);
  }
  return out;
}

const blank = (v) => typeof v !== "string" || v.trim() === "";

/** The refusal for the job's inputs, or null when it may run. */
export function preconditions({ mode, current, next, derived }) {
  if (mode !== "forward" && mode !== "back") return refused("POLYPHONY_STATE_ROTATE_MODE must be forward or back (the bootstrap sets it)");
  if (blank(next)) return refused("TF_STATE_PASSPHRASE_NEXT is not set (the bootstrap writes it)");
  if (blank(current)) return refused("TF_STATE_PASSPHRASE is not set");
  if (next === current) return { line: OUTCOME.alreadyPromoted, code: 1 };
  return null;
}

/**
 * The rotation. tofu: { reads(form), plan(form) -> "clean" | "changes" |
 * "error", rewrite(from, to) } -> booleans; log(line) gets the steps. Returns { line, code }; no line holds a passphrase.
 */
export async function rotate({ mode, passes, derived, tofu, log }) {
  const refusal = preconditions({ mode, current: passes.current, next: passes.next, derived });
  if (refusal) return refusal;

  const reading = [];
  for (const f of Object.keys(FORMS)) if (await tofu.reads(f)) reading.push(f);
  if (reading.length === 0) return failed("neither passphrase reads staging's state, under either provider name; nothing changed");
  if (reading.length > 1) return failed(`staging's state reads as forms ${reading.join(" and ")}; expected exactly one, so nothing changed`);
  const form = reading[0];
  const target = TARGET[mode];
  log(`state is in form ${form} (provider ${FORMS[form].name}, the ${FORMS[form].pass} passphrase); ${mode} targets ${target}`);

  if (form === target) {
    const v = await verify(tofu, mode, log);
    return v ?? ok(OUTCOME.done);
  }
  if (mode === "forward" && form === "A") {
    const p = await tofu.plan("A");
    if (p === "changes") return refused("staging's plan isn't clean under the current passphrase; let a staging deploy apply it first");
    if (p !== "clean") return refused("staging's plan failed under the current passphrase (see above)");
    log("plan under the current passphrase: clean");
  }
  let at = form;
  for (const next of route(form, mode)) {
    log(`rewriting ${at} to ${next}`);
    if (!(await tofu.rewrite(at, next))) return failed(`the rewrite from ${at} to ${next} failed (see above); the state reads as ${at} or ${next}, and a re-run continues`);
    at = next;
  }
  const result = (await verify(tofu, mode, log)) ?? (await planOutcome(tofu, mode, log));
  if (result.code === 0) namePutAgain(derived, log);
  return result;
}

// FU-605: rows derived from the passphrase are put again by staging's next deploy, since their fingerprint changes.
function namePutAgain(derived, log) {
  if (derived.length > 0) log(`staging's next deploy puts these again, derived from the passphrase now in use: ${derived.join(", ")} (FU-605)`);
}

// The target reads alone, and the other passphrase reads nothing.
async function verify(tofu, mode, log) {
  const target = TARGET[mode];
  if (!(await tofu.reads(target))) return failed(`the state doesn't read as ${target} after the rewrite`);
  const other = OTHER[FORMS[target].pass];
  for (const f of Object.keys(FORMS).filter((k) => FORMS[k].pass === other)) {
    if (await tofu.reads(f)) return failed(`the ${other} passphrase still reads the state (form ${f})`);
  }
  log(`verified: only the ${FORMS[target].pass} passphrase reads the state, under the name state`);
  return null;
}

async function planOutcome(tofu, mode, log) {
  const target = TARGET[mode];
  const p = await tofu.plan(target);
  if (p === "error") return failed("rewritten, but staging's plan under the new passphrase failed (see above)");
  log(`plan under the ${FORMS[target].pass} passphrase: ${p}`);
  if (mode === "forward") return p === "clean" ? ok(OUTCOME.rewritten) : failed("rewritten, but staging's plan under the new passphrase isn't clean");
  return ok(p === "clean" ? OUTCOME.rewritten : OUTCOME.rewrittenPlanChanges);
}

// ------------------------------------------------------------------ shell

/**
 * Redacts each value from text, as written and as an HCL string's body
 * (tofu may echo the TF_ENCRYPTION text it was given). tofu's errors are
 * printed only redacted.
 */
export function redact(text, values) {
  let out = text;
  for (const [v, label] of values) {
    if (typeof v !== "string" || v.length === 0) continue;
    for (const form of [v, hclString(v).slice(1, -1)]) out = out.split(form).join(label);
  }
  return out;
}

/**
 * A plan's changes as "<actions> <address>" lines: managed resources'
 * addresses and actions only, never a value. Data sources are left out, so
 * one keyed by something private can't reach the log.
 */
export function planChanges(plan) {
  const out = [];
  for (const [kind, list] of [["", plan?.resource_changes], ["drift: ", plan?.resource_drift]]) {
    for (const c of Array.isArray(list) ? list : []) {
      if (c?.mode !== "managed") continue;
      const actions = c?.change?.actions ?? [];
      if (actions.length === 0 || (actions.length === 1 && actions[0] === "no-op")) continue;
      const attributes = actions.includes("update") ? changedAttributes(c.change) : [];
      out.push(`${kind}${actions.join("+")} ${c.address}${attributes.length ? ` (changes: ${attributes.join(", ")})` : ""}`);
    }
  }
  return out;
}

/** The real tofu adapter for a root dir, with the job's base environment. */
function realTofu({ bin, dir, base, passes, workdir, say }) {
  const secrets = [[passes.current, "<passphrase>"], [passes.next, "<next passphrase>"], [base.TF_VAR_account_id, "<account id>"]];
  // init reads the state too, so each command inits under its own
  // encryption first: a form that doesn't read fails there.
  const run = (args, { hcl, statePassphrase }, { quiet = false, capture = null } = {}) => {
    const env = { ...base, TF_DATA_DIR: join(workdir, ".terraform"), TF_VAR_state_passphrase: statePassphrase };
    delete env.TF_ENCRYPTION;
    if (hcl !== null) env.TF_ENCRYPTION = hcl;
    for (const a of [["init", "-input=false", "-lockfile=readonly", "-reconfigure", "-no-color"], args]) {
      const keep = capture !== null && a === args;
      const r = spawnSync(bin, [`-chdir=${dir}`, ...a], { env, stdio: ["ignore", keep ? "pipe" : "ignore", "pipe"], maxBuffer: 64 * 1024 * 1024 });
      if (r.error) {
        say(`could not run tofu: ${r.error.code ?? r.error.message}`);
        return 1;
      }
      if (r.status !== 0) {
        const err = redact(r.stderr.toString("utf8"), secrets).trim();
        if (!quiet && err) say(err);
        return a === args ? (r.status ?? 1) : 1;
      }
      if (keep) capture.out = r.stdout.toString("utf8");
    }
    return 0;
  };
  return {
    // A form that doesn't read is expected while classifying: no error text.
    reads: async (form) => run(["state", "pull"], readHcl(form, passes), { quiet: true }) === 0,
    // An unclean plan names what would change: addresses and actions only.
    plan: async (form) => {
      const file = join(workdir, "rotate.tfplan");
      const enc = readHcl(form, passes);
      const rc = run(["plan", "-input=false", "-detailed-exitcode", "-no-color", `-out=${file}`], enc);
      if (rc === 2) {
        const shown = { out: "" };
        if (run(["show", "-json", "-no-color", file], enc, { capture: shown }) === 0) {
          try {
            for (const l of planChanges(JSON.parse(shown.out))) say(`  plan: ${l}`);
          } catch {
            say("  plan: its changes couldn't be read");
          }
        }
      }
      return rc === 0 ? "clean" : rc === 2 ? "changes" : "error";
    },
    rewrite: async (from, to) => run(["apply", "-refresh-only", "-auto-approve", "-input=false", "-no-color"], rewriteHcl(from, to, passes)) === 0,
  };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    if (!["--chdir", "--workdir", "--secrets"].includes(k) || argv[i + 1] === undefined) throw new Error(`unknown or incomplete argument: ${k}`);
    out[k.slice(2)] = argv[i + 1];
  }
  if (!out.chdir || !out.workdir) throw new Error("--chdir and --workdir are required");
  return out;
}

async function main(argv) {
  const say = (l) => console.log(`state-rotate: ${l}`);
  const [cmd, ...rest] = argv;
  if (cmd !== "run") {
    console.error("usage: state-rotate.mjs run --chdir <root dir> --workdir <dir> [--secrets <manifest>]");
    return 2;
  }
  let result;
  try {
    const a = args(rest);
    const repo = resolve(fileURLToPath(import.meta.url), "../../../../..");
    const env = process.env;
    const passes = { current: env.TF_STATE_PASSPHRASE, next: env.TF_STATE_PASSPHRASE_NEXT };
    const derived = derivedRows(JSON.parse(readFileSync(a.secrets ?? join(repo, "development/scripts/deploy/secrets.json"), "utf8")));
    result = preconditions({ mode: env.POLYPHONY_STATE_ROTATE_MODE, current: passes.current, next: passes.next, derived });
    if (!result) {
      const root = rootEnv("state-rotate", "staging", env);
      const hosts = root.ok ? tofuHostVars("staging", root.env) : null;
      if (!root.ok) result = refused(root.reason);
      else if (!hosts.ok) result = refused(hosts.reason);
      else if (!env.INFRA_TOFU) result = refused("INFRA_TOFU is not set (infra_tofu_env sets it)");
      else {
        const base = { ...root.env, ...hosts.vars };
        const tofu = realTofu({ bin: env.INFRA_TOFU, dir: a.chdir, base, passes, workdir: a.workdir, say });
        result = await rotate({ mode: env.POLYPHONY_STATE_ROTATE_MODE, passes, derived, tofu, log: say });
      }
    }
  } catch (e) {
    result = failed(e.message);
  }
  say(result.line);
  return result.code;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(await main(process.argv.slice(2)));
