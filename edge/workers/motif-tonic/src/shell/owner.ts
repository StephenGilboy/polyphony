// The Owner's Tools' IO (TON-0007): the one place Tonic writes its KV. It
// reads and writes; every decision is @polyphony/tonic's (owner.ts). Only
// reached after Counterpoint has verified the claims and granted tonic:write
// (motif.ts), so a Visitor's call never gets here.
//
// tonic.draft_profile: check (parser, then both nets), then put the
//   canonical bytes under `profile/draft`. A refusal writes nothing.
// tonic.show_draft: read the draft and check it again, both nets included,
//   so a draft planted in KV is Unavailable, never echoed.
// tonic.profile_versions: list the stored versions' keys and metadata (no
//   bytes), read the pointer through the store and the unsigned history.
// Every KV call has the store's deadline; a failure is Unavailable.
import {
  type CurrentRef,
  type OwnerArgs,
  type ProfileVersion,
  type StoredVersion,
  VERSION_PREFIX,
  checkDraft,
  draftAnswer,
  draftKey,
  historyKey,
  isProfileVersion,
  parseHistory,
  parseVersionMeta,
  profileVersionFromDigest,
  refusedDraftAnswer,
  showDraftAnswer,
  versionsAnswer,
} from "@polyphony/tonic";
import { type CallAnswer, toolAnswer, unavailableFor } from "../domain/call.ts";
import { KV_DEADLINE_MS, type ProfileKv, type ProfileStore, Timeout, within } from "./profile-store.ts";

/** The KV the Owner's Tools use: the store's reads, and a byte read, a put and a list. */
export interface OwnerKv extends ProfileKv {
  get(key: string, type: "text"): Promise<string | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(key: string, value: Uint8Array<ArrayBuffer>): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{ keys: { name: string; metadata?: unknown }[]; list_complete: boolean; cursor?: string }>;
}

/** At most this many pages of 1,000 keys are listed; pruning keeps the real count far below it. */
const MAX_LIST_PAGES = 10;

export type OwnerContext = {
  readonly kv: OwnerKv;
  readonly store: ProfileStore;
  /** Tonic's own key material, which no draft may contain. */
  readonly credentials: readonly string[];
  readonly deadlineMs?: number;
};

class StorageFailure extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

async function io<T>(ctx: OwnerContext, p: Promise<T>): Promise<T> {
  try {
    return await within(p, ctx.deadlineMs ?? KV_DEADLINE_MS);
  } catch (e) {
    throw new StorageFailure(e instanceof Timeout ? "storage:timeout" : "storage");
  }
}

async function versionOf(bytes: Uint8Array<ArrayBuffer>): Promise<ProfileVersion | null> {
  return profileVersionFromDigest(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

async function currentRef(store: ProfileStore): Promise<CurrentRef> {
  const c = await store.current();
  if (c.ok) return { version: c.version, document: c.document, unavailable: false };
  return { version: null, document: null, unavailable: c.reason !== "no-pointer" };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

async function draft(ctx: OwnerContext, text: string, who: { profile_version: ProfileVersion | null }): Promise<CallAnswer> {
  const checked = checkDraft(text, ctx.credentials);
  if (!checked.ok) return { ...toolAnswer(refusedDraftAnswer(checked.findings)), reason: "draft:refused" };
  const version = await versionOf(checked.canonical);
  if (version === null) return unavailableFor("draft:hash", null);
  await io(ctx, ctx.kv.put(draftKey(), checked.canonical));
  who.profile_version = version;
  return toolAnswer(draftAnswer(version, checked.document, await currentRef(ctx.store)));
}

async function showDraft(ctx: OwnerContext, who: { profile_version: ProfileVersion | null }): Promise<CallAnswer> {
  const stored = await io(ctx, ctx.kv.get(draftKey(), "arrayBuffer"));
  if (stored === null) return toolAnswer(showDraftAnswer(null, await currentRef(ctx.store)));
  const bytes = new Uint8Array(stored);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return unavailableFor("draft:encoding", null);
  }
  const checked = checkDraft(text, ctx.credentials);
  if (!checked.ok) return unavailableFor("draft:refused", null);
  if (!sameBytes(checked.canonical, bytes)) return unavailableFor("draft:not_canonical", null);
  const version = await versionOf(checked.canonical);
  if (version === null) return unavailableFor("draft:hash", null);
  who.profile_version = version;
  return toolAnswer(showDraftAnswer({ version, document: checked.document }, await currentRef(ctx.store)));
}

async function versions(ctx: OwnerContext): Promise<CallAnswer> {
  const stored: StoredVersion[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const listed = await io(ctx, ctx.kv.list(cursor === undefined ? { prefix: VERSION_PREFIX } : { prefix: VERSION_PREFIX, cursor }));
    for (const k of listed.keys) {
      const version = k.name.slice(VERSION_PREFIX.length);
      if (!isProfileVersion(version)) continue;
      const meta = parseVersionMeta(k.metadata);
      stored.push({ version, kid: meta.ok ? meta.value.kid : null });
    }
    if (listed.list_complete || listed.cursor === undefined) break;
    cursor = listed.cursor;
  }
  const c = await ctx.store.current();
  const history = parseHistory(await io(ctx, ctx.kv.get(historyKey(), "text"))).rows;
  return toolAnswer(versionsAnswer({ stored, current: c.version, knownKid: (kid) => ctx.store.knowsKid(kid), history }));
}

/** One Owner Tool's answer; a KV failure or timeout is the fixed Unavailable. */
export async function ownerAnswer(ctx: OwnerContext, args: OwnerArgs, who: { profile_version: ProfileVersion | null }): Promise<CallAnswer> {
  try {
    switch (args.tool) {
      case "tonic.draft_profile":
        return await draft(ctx, args.text, who);
      case "tonic.show_draft":
        return await showDraft(ctx, who);
      case "tonic.profile_versions":
        return await versions(ctx);
    }
  } catch (e) {
    if (e instanceof StorageFailure) return unavailableFor(e.reason, null);
    throw e;
  }
}
