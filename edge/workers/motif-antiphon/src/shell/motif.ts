// What the Antiphon Motif gives the shared pipeline (@polyphony/motif,
// KIT-0002): its id, the environments it serves, its manifest, its store and
// send limits, its Owner check, its argument check and its Tools (ANT-0003).
// The package checks every call before any of them runs. Every decision here
// is a domain function's, Counterpoint's or antiphon-core's (D-24, D-30), and
// nothing before a Tool runs reads D1 or the Queue.
import { isOwner } from "@polyphony/counterpoint";
import type { MotifDefinition, MotifEnv } from "@polyphony/motif";
import { type Args, parseArgs } from "../domain/args.ts";
import { type SendLimits, parseSendLimits } from "../domain/limits.ts";
import { MOTIF, antiphonManifest } from "../domain/manifest.ts";
import { isPublicTool, ownerRefusal } from "../domain/owner.ts";
import { callerOf } from "../domain/tools.ts";
import { SPAM_MINUTES, cutoffsAt } from "./retention.ts";
import { AntiphonStore, type D1Database, type Queue } from "./storage.ts";
import { runTool } from "./tools.ts";

/** What Antiphon reads from its environment. The issuer and keys are deploy config (D-104), never committed. */
export interface Env extends MotifEnv {
  /** The Owner's SubjectId, a plain deploy variable (D-445) ANT-0008 adds. Unset, every Owner Tool is refused. */
  readonly OWNER_SUBJECT_ID?: string;
  readonly DB: D1Database;
  readonly TRIAGE: Queue;
  /** The send limits (D-97), filled at deploy by ANT-0008; until then only the tests supply it, and every send is refused. */
  readonly ANTIPHON_SEND_LIMITS?: string;
  /** The burst guard (a Rate Limiting binding), added at every level by ANT-0008; the tests fake it. */
  readonly SEND_BURST_LIMIT?: BurstLimiter;
}

/** The part of a Rate Limiting binding Antiphon uses: the port the tests fake. */
export interface BurstLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

type State = {
  readonly store: AntiphonStore;
  /** Null when not configured or invalid: every send is refused (limits_unset). */
  readonly limits: SendLimits | null;
};

// refused_chat (drift 2): the chat Subject turned away by send or
// my_messages, logged apart so it shows up. send_not_queued: a stored Message
// whose Queue step failed after the answer.
type OwnOutcome = "refused_chat" | "send_not_queued";

export const definition: MotifDefinition<Args, Env, State, OwnOutcome> = {
  motif: MOTIF,
  // Not production yet (ANT-0008).
  environments: ["local", "staging"],
  manifest: antiphonManifest,
  configure: (env) => ({ ok: true, state: { store: new AntiphonStore(env.DB), limits: parseSendLimits(env.ANTIPHON_SEND_LIMITS, SPAM_MINUTES) } }),
  // Unless the Tool is public, Counterpoint says whether the Subject is the Owner's (D-96, D-445).
  admit(tool, { caller, env }) {
    const refused = isPublicTool(tool) ? null : ownerRefusal(isOwner(caller.subject, env.OWNER_SUBJECT_ID));
    return refused === null ? { ok: true } : { ok: false, ...refused };
  },
  parseArgs,
  outcomes: ["refused_chat", "send_not_queued"],
  async runTool(args, { now, caller, env, state, note }) {
    const ran = await runTool(args, {
      now,
      caller: callerOf(caller.subject),
      grant: caller.grant,
      store: state.store,
      cutoffs: cutoffsAt(now),
      limits: state.limits,
      burst: env.SEND_BURST_LIMIT ?? null,
      queue: env.TRIAGE,
    });
    // For intake and send, how many keys the caller sent; for a read, how many it answered.
    if (ran.count !== undefined) note({ count: ran.count });
    return {
      result: ran.result,
      reason: ran.reason,
      ...(ran.refusedChat === true ? { outcome: "refused_chat" as const } : {}),
      ...(ran.later === undefined ? {} : { later: { work: ran.later, failed: "send_not_queued" as const } }),
    };
  },
};
