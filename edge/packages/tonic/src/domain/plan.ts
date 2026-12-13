// The publish decisions (TON-0003; Tonic's Owner Tools since TON-0007), pure: a snapshot of the target
// goes in (what the shell read and verified), a refusal or an ordered list
// of writes comes out. Idempotence and every refusal are decided here; the
// shells (the publish command, Tonic's shell/owner.ts) only read, verify,
// sign and write.
import type { ProfileVersion } from "./profile.ts";

export type PublishEnvironment = "staging" | "production";

/** A current pointer as the shell found it. */
export type PointerState =
  | { readonly kind: "none" }
  /** Parsed, for this environment, signed by a key the run trusts, and the signature verified. */
  | { readonly kind: "valid"; readonly version: ProfileVersion; readonly kid: string }
  /** Present but not trusted: the rule says why; the version it names, if it named one. */
  | { readonly kind: "unverified"; readonly rule: string; readonly version: ProfileVersion | null };

/** A stored version as the shell found it. */
export type StoredState =
  | { readonly kind: "missing" }
  /** Its hash is its key, its signature verifies under a trusted key, and today's parser accepts it. */
  | { readonly kind: "valid"; readonly kid: string }
  | { readonly kind: "unverified"; readonly rule: string };

export type Step =
  | { readonly op: "put-version"; readonly version: ProfileVersion }
  | { readonly op: "put-pointer"; readonly version: ProfileVersion }
  | { readonly op: "delete-version"; readonly version: ProfileVersion };

export type Refusal = "not-staging-current" | "not-stored" | "target-unverified" | "retired-key" | "is-current" | "no-current" | "current-unverified";

export type Planned =
  | { readonly ok: true; readonly steps: readonly Step[]; readonly notes: readonly string[] }
  | { readonly ok: false; readonly refusal: Refusal; readonly detail: string };

const refuse = (refusal: Refusal, detail: string): Planned => ({ ok: false, refusal, detail });

function pointerNote(environment: PublishEnvironment | undefined, current: PointerState): string[] {
  return current.kind === "unverified" ? [`replacing current pointer: it doesn't verify under ${environment === undefined ? "this environment" : `${environment}'s`} keys (${current.rule})`] : [];
}

/**
 * Publish `version` (already parsed, checked and hashed). When the caller
 * names the environment production (the publish command), it takes only
 * staging's current version, as staging's own signed pointer names it;
 * Tonic names none, since each environment has its own Profile (TON-0007).
 * The version is written unless it is stored and signed with the run's key;
 * the pointer moves unless it already names it under the run's key.
 */
export function planPublish(input: {
  environment?: PublishEnvironment;
  version: ProfileVersion;
  kid: string;
  current: PointerState;
  stored: StoredState;
  staging?: PointerState;
}): Planned {
  const { environment, version, kid, current, stored, staging } = input;
  if (environment === "production") {
    if (staging === undefined || staging.kind === "none") return refuse("not-staging-current", "staging has no current version");
    if (staging.kind === "unverified") return refuse("not-staging-current", `staging's pointer doesn't verify (${staging.rule})`);
    if (staging.version !== version) return refuse("not-staging-current", `staging serves ${staging.version}`);
  }
  const steps: Step[] = [];
  const notes = pointerNote(environment, current);
  if (stored.kind === "unverified") notes.push(`replacing stored version ${version}: it doesn't verify (${stored.rule})`);
  if (!(stored.kind === "valid" && stored.kid === kid)) steps.push({ op: "put-version", version });
  if (!(current.kind === "valid" && current.version === version && current.kid === kid)) steps.push({ op: "put-pointer", version });
  return { ok: true, steps, notes };
}

/**
 * Point back at `version`, which must be stored, verify under the run's own
 * key (a retired key's version is published again instead), and pass
 * today's parser. Only the pointer moves.
 */
export function planRollback(input: { environment?: PublishEnvironment; version: ProfileVersion; kid: string; current: PointerState; stored: StoredState }): Planned {
  const { environment, version, kid, current, stored } = input;
  if (stored.kind === "missing") return refuse("not-stored", `${version} is not stored`);
  if (stored.kind === "unverified") return refuse("target-unverified", `${version} fails today's checks (${stored.rule})`);
  if (stored.kid !== kid) return refuse("retired-key", `${version} is signed with ${stored.kid}, not the current key ${kid}: publish the document again`);
  if (current.kind === "valid" && current.version === version && current.kid === kid) return { ok: true, steps: [], notes: [] };
  return { ok: true, steps: [{ op: "put-pointer", version }], notes: pointerNote(environment, current) };
}

/** Delete a stored version that no pointer names, verified or not. */
export function planWithdraw(input: { version: ProfileVersion; current: PointerState; stored: boolean }): Planned {
  const { version, current, stored } = input;
  if (current.kind !== "none" && current.version === version) return refuse("is-current", `${version} is current: publish or roll back to another version first`);
  if (!stored) return refuse("not-stored", `${version} is not stored`);
  return { ok: true, steps: [{ op: "delete-version", version }], notes: [] };
}

/**
 * Re-sign the current version and pointer with the run's key, after both
 * verify under a key the run trusts. Nothing it can't verify is re-signed.
 */
export function planRotateKey(input: { kid: string; current: PointerState; stored: StoredState }): Planned {
  const { kid, current, stored } = input;
  if (current.kind === "none") return refuse("no-current", "there is no current version to re-sign");
  if (current.kind === "unverified") return refuse("current-unverified", `the current pointer doesn't verify (${current.rule}): publish the intended document instead`);
  if (stored.kind !== "valid") return refuse("current-unverified", `the current version ${current.version} ${stored.kind === "missing" ? "is not stored" : `doesn't verify (${stored.rule})`}: publish the intended document instead`);
  const steps: Step[] = [];
  if (stored.kid !== kid) steps.push({ op: "put-version", version: current.version });
  if (current.kid !== kid) steps.push({ op: "put-pointer", version: current.version });
  return { ok: true, steps, notes: [] };
}
