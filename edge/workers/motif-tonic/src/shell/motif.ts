// What the Tonic Motif gives the shared pipeline (@polyphony/motif,
// KIT-0002): its id, the environments it serves, its manifest, its bounds,
// its frame and ProfileStore, its argument check and its Tools (TON-0002).
// The package checks every call before any of them runs. Every decision here
// is a domain function's, Counterpoint's or @polyphony/tonic's (D-24, D-30).
//
// A reading Tool answers from the current signed Profile version, else
// Unavailable. The Owner's Tools (tonic:write, TON-0007) go to shell/owner.ts
// instead. Nothing before a Tool runs reads or writes KV.
import type { ReceivedCall } from "@polyphony/counterpoint";
import { type MotifDefinition, type MotifEnv, type Ran, type Refused, handleCall as answerCall } from "@polyphony/motif";
import { type CallAnswer, argsObject, maxArgsBytes, parseKeyConfig, toolAnswer } from "@polyphony/motif/domain";
import { type Args, MOTIF, type OwnerArgs, type ProfileVersion, type TonicFrame, isOwnerTool, parseArgs, parseOwnerArgs, answer as tonicAnswer, tonicManifest } from "@polyphony/tonic";
import { ARG_BYTES, unavailableFor } from "../domain/call.ts";
import { parseTonicFrame } from "../domain/config.ts";
import { type OwnerKv, ownerAnswer } from "./owner.ts";
import { ProfileStore, type StoreHooks } from "./profile-store.ts";

/** What Tonic reads from its environment. Every key and the frame are deploy config (D-104), never committed. */
export interface Env extends MotifEnv {
  /** Tonic's own pair, tonic-profile (D-351): the public set, a generated secret. */
  readonly PUBLISH_VERIFYING_KEYS?: string;
  /** The pair's private key, a generated secret: signs in the publishing Tools (TON-0007 PR 3); no draft may contain it. */
  readonly TONIC_SIGNING_KEY?: string;
  readonly TONIC_FRAME?: string;
  /** Read by every Tool; written only by the Owner's Tools (shell/owner.ts). */
  readonly PROFILE: OwnerKv;
}

// The store, its publish keys and its cache belong to the env object, never to the module.
type State = { readonly frame: TonicFrame; readonly store: ProfileStore };
type Call = { readonly owner: true; readonly args: OwnerArgs } | { readonly owner: false; readonly args: Args };
type TonicDefinition = MotifDefinition<Call, Env, State, never, ProfileVersion>;

/** Tonic's own key material a draft must never contain: the signing key's private part, when it reads as a JWK. */
function credentialsOf(env: Env): string[] {
  try {
    const d = (JSON.parse(env.TONIC_SIGNING_KEY ?? "null") as { d?: unknown } | null)?.d;
    return typeof d === "string" ? [d] : [];
  } catch {
    return [];
  }
}

/** An answer as the pipeline takes it. The outcome is the result's own, but for a refusal's. */
function ranOf({ result, outcome, reason, kid }: CallAnswer): Ran | Refused {
  return outcome === "refused" ? { refused: reason ?? "refused" } : { result, reason, kid };
}

function defineTonic(hooks: StoreHooks): TonicDefinition {
  return {
    motif: MOTIF,
    environments: ["local", "staging", "production"],
    manifest: tonicManifest,
    argBytes: ARG_BYTES,
    // A reason may hold a parser's path into the signed Profile, never a sample.
    paths: true,
    fields: { profile_version: null },
    async configure(env, environment) {
      const frame = parseTonicFrame(env.TONIC_FRAME);
      if (!frame.ok) return { ok: false, problem: frame.problem, mayPass: false };
      const publish = parseKeyConfig(env.PUBLISH_VERIFYING_KEYS);
      if (!publish.ok) return { ok: false, problem: `publish-keys:${publish.problem}`, mayPass: false };
      const built = await ProfileStore.create(env.PROFILE, environment, publish.value, hooks);
      return built.ok ? { ok: true, state: { frame: frame.value, store: built.store } } : built;
    },
    parseArgs(tool, argsJson) {
      const obj = argsObject(argsJson, maxArgsBytes(ARG_BYTES, tool));
      if (obj === undefined) return { ok: false };
      if (isOwnerTool(tool)) {
        const owner = parseOwnerArgs(tool, obj);
        return owner.ok ? { ok: true, value: { owner: true, args: owner.value } } : { ok: false };
      }
      const read = parseArgs(tool, obj);
      return read.ok ? { ok: true, value: { owner: false, args: read.value } } : { ok: false };
    },
    async runTool(call, { env, state, note }) {
      if (call.owner) {
        // Only reached with tonic:write granted: the Owner's Tools.
        const ctx = { kv: env.PROFILE, store: state.store, credentials: credentialsOf(env), signingKey: env.TONIC_SIGNING_KEY, now: new Date().toISOString() };
        const answer = await ownerAnswer(hooks.deadlineMs === undefined ? ctx : { ...ctx, deadlineMs: hooks.deadlineMs }, call.args, (version) => note({ profile_version: version }));
        return ranOf(answer);
      }
      const current = await state.store.current();
      note({ profile_version: current.version });
      if (!current.ok) return ranOf(unavailableFor(current.reason, current.kid));
      // The store's index for this version (TON-0004), built once per version.
      return ranOf(toolAnswer(tonicAnswer(call.args, current.document, current.version, state.frame, current.index)));
    },
  };
}

/** What the Worker runs: no hooks. */
export const definition: TonicDefinition = defineTonic({});

// One definition for each hooks object, since the pipeline keeps a
// configuration by its definition.
const hooked = new WeakMap<StoreHooks, TonicDefinition>();

/** The pipeline over Tonic, with the store's test hooks when given. */
export function handleCall(env: Env, signed: unknown, call: ReceivedCall, hooks?: StoreHooks): Promise<string> {
  let own = hooks === undefined ? definition : hooked.get(hooks);
  if (own === undefined) hooked.set(hooks as StoreHooks, (own = defineTonic(hooks as StoreHooks)));
  return answerCall(own, env, signed, call);
}
