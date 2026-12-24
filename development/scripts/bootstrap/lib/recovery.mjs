// The bootstrap's recovery-key step (OPS-0005; D-397), run by runBootstrap
// once the environments exist. For staging, then production: makes the
// Owner's recovery key, shows it once and writes nothing until he has pasted
// it back; then the signing root as an environment secret, the public halves
// as variables, and GitHub's own key, last. The Owner's key is stored nowhere
// and is never in a log line or an error. An Owner's key in use is never replaced:
// that would strand the copies it opens (D-437).
import { RECIPIENTS, RECOVERY_ENVIRONMENTS, RECOVERY_KEY, SIGNERS, SIGNING_ROOT, VERIFYING_KEYS, isIdentity, newIdentity, parseRecipients, parseVerifyingKeys, publicHalves, recipientEntry, signingRootOf } from "../../backup/lib/recovery-keys.mjs";

const NAMES = [RECOVERY_KEY, SIGNING_ROOT, RECIPIENTS, VERIFYING_KEYS];
const TRIES = 3;
const RUNBOOK = "development/runbooks/bootstrap.md, The recovery keys";
/** The weekly drift job's copy of an environment's public halves. */
export const driftCopy = (env) => `${env.toUpperCase()}_${VERIFYING_KEYS}`;

/** What the config file and --rotate may not name: these values have one writer, and rotation is a later part of OPS-0005. */
export function recoveryFindings(config = {}, rotate = []) {
  const all = [...NAMES, ...RECOVERY_ENVIRONMENTS.map(driftCopy)];
  const problems = [];
  for (const kind of ["secrets", "variables"]) {
    for (const [env, values] of Object.entries(config[kind] ?? {})) for (const n of Object.keys(values ?? {})) if (all.includes(n.toUpperCase())) problems.push(`${env}: ${n} is in the config; the bootstrap makes it, and it never comes from a file (D-397); remove it`);
  }
  for (const r of rotate) if (/^recovery-/.test(r) || all.includes(r.toUpperCase())) problems.push(`--rotate ${r} is refused: replacing a recovery key isn't built yet (OPS-0005)`);
  return problems;
}

/** Asks for the saved key, without echo, until `accepts` takes it. */
async function askForKey({ ask, log, env, accepts, otherwise }) {
  for (let i = 1; i <= TRIES; i++) {
    const typed = String((await ask(`Paste ${env}'s recovery key from where you saved it (it won't show)`)) ?? "").trim();
    if (accepts(typed)) return typed;
    log(`${env} recovery key: that isn't it${i < TRIES ? "; try again" : ""}`);
  }
  throw new Error(`${env} recovery key: ${otherwise}`);
}

/** Runs the step; have[env] is runBootstrap's view of the secrets there. Returns the number of changes. */
export async function runRecoveryKeys({ gh, have, show, ask, log, makeIdentity = newIdentity }) {
  let changed = 0;
  const setSecret = async (env, name, value) => {
    await gh.setSecret(env, name, value);
    have[env].add(name);
    changed++;
  };
  const setVariable = async (env, name, value) => {
    const names = (await gh.variableNames(env)).map((n) => n.toUpperCase());
    if (names.includes(name) && (await gh.variableGet(env, name)) === value) return;
    await gh.setVariable(env, name, value);
    changed++;
  };
  for (const env of RECOVERY_ENVIRONMENTS) {
    const names = new Set((await gh.variableNames(env)).map((n) => n.toUpperCase()));
    const read = async (name, parse) => {
      if (!names.has(name)) return null;
      const v = parse(await gh.variableGet(env, name));
      if (v === null) throw new Error(`${env}: ${name} doesn't read; nothing about its recovery keys was changed (${RUNBOOK})`);
      return v;
    };
    // drift's copy of the public halves: the only other thing a saved key can be checked against.
    const inDrift = (await gh.variableNames("drift")).some((n) => n.toUpperCase() === driftCopy(env));
    const readDrift = async () => (inDrift ? parseVerifyingKeys(await gh.variableGet("drift", driftCopy(env))) : null);
    const recipients = await read(RECIPIENTS, parseRecipients);
    const verifying = await read(VERIFYING_KEYS, parseVerifyingKeys);
    const secrets = [RECOVERY_KEY, SIGNING_ROOT].filter((n) => have[env].has(n));
    const covered = SIGNERS.every((c) => verifying?.current.some((k) => k.component === c));

    if (secrets.length === 2 && recipients && covered) {
      log(`${env} recovery keys: kept`);
      await setVariable("drift", driftCopy(env), JSON.stringify(verifying));
      continue;
    }
    let owner;
    let accepted = [];
    if (secrets.length === 0 && !recipients && !verifying) {
      // drift's copy follows the environment's own public halves, so this environment had keys once and its backups may still need them.
      if (inDrift) throw new Error(`${env}: its four recovery values are gone, but drift still holds ${driftCopy(env)}, so it had keys before; no new key was made (${RUNBOOK})`);
      owner = makeIdentity();
      show(`${env}'s recovery key. Save it now in your password store as "Polyphony recovery key, ${env}". It opens every backup of ${env}, it is shown once, and it is stored nowhere else:\n  ${owner}`);
      await askForKey({ ask, log, env, accepts: (t) => t === owner, otherwise: `not pasted back, so it isn't in use and nothing about it was stored; delete what you saved for ${env} and run the bootstrap again for a new one` });
    } else {
      // An earlier run stopped part-way, or a new Worker signs copies now. Everything follows from the saved key.
      log(`${env} recovery keys: incomplete; your saved key finishes them`);
      const halvesNow = verifying ?? (await readDrift());
      // Without a recipient or a known signer's public half, any key would pass, and a wrong one would replace the root.
      const known = halvesNow?.current.filter((k) => SIGNERS.includes(k.component)) ?? [];
      if (!recipients && known.length === 0) throw new Error(`${env} recovery key: ${RECIPIENTS} and ${VERIFYING_KEYS} are gone, so a saved key can't be checked; nothing about it was changed (${RUNBOOK})`);
      const isSaved = (t) => {
        if (!isIdentity(t)) return false;
        if (recipients) return recipients.some((r) => r.recipient === recipientEntry("owner", t).recipient);
        const own = publicHalves(env, signingRootOf(env, t));
        return known.every((k) => own.some((o) => o.component === k.component && o.x === k.x));
      };
      owner = await askForKey({ ask, log, env, accepts: isSaved, otherwise: `no key given matches what is stored; nothing about it was changed (${RUNBOOK})` });
      accepted = halvesNow?.accepted ?? [];
    }
    const root = signingRootOf(env, owner);
    // The variable goes first, so a run that stops after it can still tell the saved key from another.
    // GitHub's key can't be read back: without both its halves, a new one is made.
    const kept = have[env].has(RECOVERY_KEY) ? recipients?.find((r) => r.id.startsWith("github-")) : undefined;
    const identity = kept ? undefined : makeIdentity();
    const github = kept ?? recipientEntry("github", identity);
    // GitHub's key is the first thing to go and the last to come back, so an environment cut off in between
    // never looks complete.
    if (identity && have[env].has(RECOVERY_KEY)) {
      await gh.deleteSecret(env, RECOVERY_KEY);
      changed++;
    }
    await setVariable(env, RECIPIENTS, JSON.stringify([recipientEntry("owner", owner), github]));
    await setSecret(env, SIGNING_ROOT, root);
    const halves = JSON.stringify({ current: publicHalves(env, root), accepted });
    await setVariable(env, VERIFYING_KEYS, halves);
    await setVariable("drift", driftCopy(env), halves);
    if (identity) await setSecret(env, RECOVERY_KEY, JSON.stringify({ current: { id: github.id, identity }, accepted: [] }));
    log(`${env} recovery keys: yours checked, GitHub's stored (never shown); the next ${env} deploy gives each Worker its signing key (D-397)`);
  }
  return changed;
}
