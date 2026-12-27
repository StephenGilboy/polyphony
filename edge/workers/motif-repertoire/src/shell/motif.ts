// What the Repertoire Motif gives the shared pipeline (@polyphony/motif,
// KIT-0002): its id, the environments it serves, its manifest, its Library
// config and D1 store, its argument check and its Tools (REP-0003). The
// package checks every call before any of them runs. Every decision here is a
// domain function's or repertoire-core's (D-24, D-30), and nothing before a
// Tool runs reads D1.
//
// The Owner SubjectId is read from the Worker's own OWNER_SUBJECT_ID only,
// and judged by the core when a Tool needs it: an unset, unfilled or
// malformed value answers unavailable.
import type { MotifDefinition, MotifEnv } from "@polyphony/motif";
import { REFUSAL } from "@polyphony/motif/domain";
import { checkConfig } from "@polyphony/repertoire";
import type { Args } from "../domain/args.ts";
import { ownerValue, parseRepertoireConfig } from "../domain/config.ts";
import { repertoireManifest } from "../domain/manifest.ts";
import { NO_COUNTS } from "../domain/tools.ts";
import { repertoireDomain } from "./domain.ts";
import { type D1Database, RepertoireStore } from "./storage.ts";

/** What Repertoire reads from its environment. The issuer, keys and Library config are deploy config (D-104), never committed. */
export interface Env extends MotifEnv {
  /** The Owner's Library config (Themes, Source labels, licence): repertoire-core checks it. */
  readonly REPERTOIRE_CONFIG?: string;
  /** The Owner's SubjectId, the plain deploy variable `{{owner-subject-id}}` (as Fermata reads it). */
  readonly OWNER_SUBJECT_ID?: string;
  /** Whether the Owner's agents can hand Lessons in here (D-465): read once, when the Worker starts (index.ts). */
  readonly REPERTOIRE_PROPOSE?: string;
  readonly DB: D1Database;
}

type State = { readonly config: string; readonly store: RepertoireStore };

const closed: MotifDefinition<Args, Env, State> = {
  ...repertoireDomain,
  environments: ["local", "staging", "production"],
  // approve and a widening audience_set ask the Owner on a form.
  forms: true,
  // Lessons answered and Records given to the core, on every line.
  fields: { counts: NO_COUNTS },
  // The core checks the Library config for this environment (a synthetic one
  // is refused in production).
  configure(env, environment) {
    const config = parseRepertoireConfig(env.REPERTOIRE_CONFIG);
    if (!config.ok) return { ok: false, problem: config.problem, mayPass: false };
    const checked = checkConfig(config.value, environment);
    if (!checked.ok) return { ok: false, problem: `repertoire-config:${checked.error.type}`, mayPass: checked.error.type === "Internal" };
    return { ok: true, state: { config: config.value, store: new RepertoireStore(env.DB) } };
  },
  async runTool(args, { now, environment, env, caller, input, state, note }) {
    const { result, reason, counts } = await repertoireDomain.runTool(args, {
      now,
      environment,
      config: state.config,
      // The verified Subject, the Worker's own Owner value, and no Groups
      // until REP-0011. Never anything from the arguments.
      caller: { subject: caller.subject, owner: ownerValue(env.OWNER_SUBJECT_ID), groups: [] },
      // For Repertoire's Audit log and the client label (REP-0005).
      who: caller,
      store: state.store,
      input,
    });
    note({ counts });
    // A curation call from anyone but the Owner is refused as a missing Scope is, and logged as refused.
    return result === REFUSAL ? { refused: reason ?? "refused" } : { result, reason };
  },
};

/** The same Motif, which also lists and answers what agents hand Lessons in with. */
const open: MotifDefinition<Args, Env, State> = { ...closed, manifest: (contract) => repertoireManifest(contract, true) };

/**
 * The Motif for this value of REPERTOIRE_PROPOSE: only the exact word `open`
 * opens handing in (D-465). Any other value, or none, gives the Motif without
 * it: not in the manifest, and refused by name as a Tool that doesn't exist.
 * Two fixed definitions, never one that is changed, so that the pipeline's
 * cache, which goes by definition, can't mix their manifests.
 */
export function definitionFor(setting: unknown): MotifDefinition<Args, Env, State> {
  return setting === "open" ? open : closed;
}
