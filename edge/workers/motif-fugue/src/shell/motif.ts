// What the Fugue Motif gives the shared pipeline (@polyphony/motif,
// KIT-0002): its id, the environments it serves, its manifest, its bounds,
// its configuration and store, its own refusals, its argument check and its
// Tools (FUG-0003). The package checks every call before any of them runs.
// Every decision here is a domain function's or fugue-core's (D-24, D-30),
// and nothing before a Tool runs reads D1 or R2 or sends to the Queue.
import { type FugueConfig, type FugueKeys, type IndexVerifyingKeys, asksFirst, callSender, createIndexVerifyingKeys, createKeys, draftPageHost, isOwner, loadConfig } from "@polyphony/fugue";
import type { MotifDefinition, MotifEnv } from "@polyphony/motif";
import { parseKeyConfig } from "@polyphony/motif/domain";
import { type Args, parseArgs } from "../domain/args.ts";
import { parseCursorKeys, parseDuplicateKeySecret, parseFugueConfig, responsesOpen, withOwnerSubject } from "../domain/config.ts";
import { MOTIF, PAGE_CALL_TOOLS, RESPOND_TOOLS, fugueManifest } from "../domain/manifest.ts";
import { ARG_BYTES, isOwnerTool, ownCredentialOf, ownerRefusal } from "../domain/owner.ts";
import { closedRefusal, senderRefusal } from "../domain/respond.ts";
import { draftLinksOpen, pageCallRefusal } from "../domain/shared-draft.ts";
import { NO_COUNTS } from "../domain/tools.ts";
import type { ToolContext } from "./reading.ts";
import { type D1Database, FugueStore, type Queue, type R2Bucket } from "./storage.ts";
import { runTool } from "./tools.ts";

/** What Fugue reads from its environment. Every key and secret is deploy config (D-104), never committed. */
export interface Env extends MotifEnv {
  readonly FUGUE_CONFIG?: string;
  /** The Owner's SubjectId (FUG-0011): the plain var every Motif takes it from; put into the config's owner.subject. */
  readonly OWNER_SUBJECT_ID?: string;
  /** Readers' Responses: open only when exactly `open` (FUG-0011, D-389). */
  readonly FUGUE_RESPONSES?: string;
  readonly FUGUE_INDEX_VERIFYING_KEYS?: string;
  readonly FUGUE_DUPLICATE_KEY_SECRET?: string;
  readonly FUGUE_CURSOR_KEYS?: string;
  /** The index signing key, a private JWK (FUG-0004). Drafts read only its text; publishing imports it. */
  readonly FUGUE_INDEX_SIGNING_KEY?: string;
  /** The site's origin, such as `https://example.com`, from the deploy's own host (FUG-0019). */
  readonly SITE_ORIGIN?: string;
  /** Whether drafts can be read there: only when exactly `open`. No deploy sets it yet, so no answer has a link and no question names a page. */
  readonly DRAFT_LINKS?: string;
  readonly DB: D1Database;
  readonly POSTS: R2Bucket;
  /** The moderation Queue's producer (FUG-0005): each stored Response's reference, nothing else. */
  readonly MODERATION: Queue;
}

type State = {
  readonly config: FugueConfig;
  readonly fugueKeys: FugueKeys;
  readonly indexKeys: IndexVerifyingKeys;
  readonly store: FugueStore;
  /** Undefined while DRAFT_LINKS is closed. */
  readonly siteOrigin: string | undefined;
};

const lasting = (problem: string) => ({ ok: false, problem, mayPass: false }) as const;
/** The core's refusal of a value. Only a fault of the core's own may pass. */
const refusedBy = (what: string, { type }: { readonly type: string }) => ({ ok: false, problem: `${what}:${type}`, mayPass: type === "Internal" }) as const;

export const definition: MotifDefinition<Args, Env, State, never, never, ToolContext["sender"]> = {
  motif: MOTIF,
  environments: ["local", "staging", "production"],
  manifest: fugueManifest,
  argBytes: ARG_BYTES,
  // It asks the Owner before a public change (FUG-0018).
  forms: true,
  // What each call read and wrote, on every line.
  fields: { counts: NO_COUNTS },
  // The config that fugue-core checks, with the Owner's SubjectId from
  // OWNER_SUBJECT_ID, the index verifying keys and the two secrets.
  async configure(env) {
    const text = parseFugueConfig(env.FUGUE_CONFIG);
    if (!text.ok) return lasting(text.problem);
    const owned = withOwnerSubject(text.value, env.OWNER_SUBJECT_ID);
    if (!owned.ok) return lasting(owned.problem);
    const config = loadConfig(owned.value);
    if (!config.ok) return refusedBy("fugue-config", config.error);
    // One that can't be named in a question stops Fugue: without it a question would lose its line in silence.
    // While the links are closed it is used nowhere, so it can't take the blog down. The deploy's own check refuses such a value first (environments/lib/fugue.mjs).
    const siteOrigin = draftLinksOpen(env.DRAFT_LINKS) ? env.SITE_ORIGIN : undefined;
    if (siteOrigin !== undefined && !draftPageHost(siteOrigin).ok) return lasting("malformed-site-origin");
    const entries = parseKeyConfig(env.FUGUE_INDEX_VERIFYING_KEYS);
    if (!entries.ok) return lasting(`index-keys:${entries.problem}`);
    const indexKeys = await createIndexVerifyingKeys(entries.value);
    if (!indexKeys.ok) return refusedBy("index-keys", indexKeys.error);
    const duplicate = parseDuplicateKeySecret(env.FUGUE_DUPLICATE_KEY_SECRET);
    if (!duplicate.ok) return lasting(duplicate.problem);
    const cursorKeys = parseCursorKeys(env.FUGUE_CURSOR_KEYS);
    if (!cursorKeys.ok) return lasting(cursorKeys.problem);
    const fugueKeys = createKeys(duplicate.value, { current: cursorKeys.value.current, accepted: [...cursorKeys.value.accepted] });
    if (!fugueKeys.ok) return refusedBy("fugue-keys", fugueKeys.error);
    return { ok: true, state: { config: config.value, fugueKeys: fugueKeys.value, indexKeys: indexKeys.value, store: new FugueStore(env.DB, env.POSTS), siteOrigin } };
  },
  admit(tool, { caller, env, state }) {
    const readers = RESPOND_TOOLS.includes(tool);
    // While readers' Responses are closed (FUG-0011): before any sender is
    // parsed, and with nobody named in the log.
    if (readers && !responsesOpen(env.FUGUE_RESPONSES)) return { ok: false, ...closedRefusal(), unnamed: true };
    if (isOwnerTool(tool)) {
      // The core says whether the claims' Subject is the configured Owner (FUG-0004).
      const refused = ownerRefusal(isOwner(caller.subject, state.config));
      return refused === null ? { ok: true } : { ok: false, ...refused };
    }
    if (PAGE_CALL_TOOLS.includes(tool)) {
      const refused = pageCallRefusal(caller);
      return refused === null ? { ok: true } : { ok: false, ...refused };
    }
    if (!readers) return { ok: true };
    // The sender comes from the verified claims only, never an argument (FUG-0005).
    const wire = { subject: caller.subject };
    const called = callSender(wire, state.config);
    return called.ok ? { ok: true, value: { wire, called: called.value } } : { ok: false, ...senderRefusal(called.error) };
  },
  parseArgs,
  async runTool(args, { now, environment, env, state, caller, input, admitted, note }) {
    // The signing key is for the Owner's Tools alone (FUG-0004).
    const signingKeyText = isOwnerTool(args.tool) ? env.FUGUE_INDEX_SIGNING_KEY : undefined;
    const asks = asksFirst(args.tool);
    const { result, reason, counts } = await runTool(args, {
      now,
      environment,
      config: state.config,
      keys: state.fugueKeys,
      indexKeys: state.indexKeys,
      store: state.store,
      ownCredential: ownCredentialOf(signingKeyText),
      signingKeyText,
      sender: admitted,
      asker: asks.ok && asks.value === true ? { subject: caller.subject, grant: caller.grant, input } : undefined,
      siteOrigin: state.siteOrigin,
      queue: env.MODERATION,
    });
    note({ counts });
    return { result, reason };
  },
};
