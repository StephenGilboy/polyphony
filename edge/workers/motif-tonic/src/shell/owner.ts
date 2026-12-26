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
// tonic.publish_profile, tonic.rollback_profile, tonic.withdraw_version
//   (PR 3): read the pointer and verify it, refuse unless `replaces` is the
//   version it names, check the bytes to be signed again (SHA-256, parser,
//   both nets; a stored copy also verifies under a key in the set), then
//   plan.ts decides the writes. The pointer is read again just before it
//   moves. History is reconciled, moved and pruned (D-48, 90 days).
// Every KV call has the store's deadline; a failure is Unavailable.
import { type CallAnswer, refusedFor, toolAnswer } from "@polyphony/motif/domain";
import {
  type CurrentRef,
  type HistoryRow,
  type Planned,
  type PointerState,
  type StoredState,
  type WriteAction,
  currentKey,
  historyText,
  moveHistory,
  parsePointer,
  planPrune,
  planPublish,
  planRollback,
  planWithdraw,
  pointerSigningInput,
  pointerText,
  reconcileHistory,
  refusedWriteAnswer,
  secretFindings,
  versionKey,
  versionMeta,
  versionSigningInput,
  writeAnswer,
  MAX_DOCUMENT_BYTES,
  parseProfileDocument,
  type OwnerArgs,
  type ProfileVersion,
  type StoredVersion,
  type SyntheticRule,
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
import { unavailableFor } from "../domain/call.ts";
import { KV_DEADLINE_MS, type ProfileKv, type ProfileStore, Timeout, within } from "./profile-store.ts";

/** The KV the Owner's Tools use: the store's reads, and a byte read, a put and a list. */
export interface OwnerKv extends ProfileKv {
  get(key: string, type: "text"): Promise<string | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  put(key: string, value: Uint8Array<ArrayBuffer> | string, options?: { metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
  getWithMetadata(key: string, type: "arrayBuffer"): Promise<{ value: ArrayBuffer | null; metadata: unknown }>;
  list(options: { prefix: string; cursor?: string }): Promise<{ keys: { name: string; metadata?: unknown }[]; list_complete: boolean; cursor?: string }>;
}

/** At most this many pages of 1,000 keys are listed; pruning keeps the real count far below it. */
const MAX_LIST_PAGES = 10;

export type OwnerContext = {
  readonly kv: OwnerKv;
  readonly store: ProfileStore;
  /** Tonic's own key material, which no draft may contain. */
  readonly credentials: readonly string[];
  /** TONIC_SIGNING_KEY's text: imported only by publish and rollback. */
  readonly signingKey: string | undefined;
  /** The time history rows are stamped with, ISO 8601. */
  readonly now: string;
  readonly deadlineMs?: number;
};

/** Told the Profile version an answer is about, for the log line. */
type Served = (version: ProfileVersion) => void;

/** A document marked synthetic is stored only where Tonic runs locally (TON-0003's rule). */
function syntheticRule(ctx: OwnerContext): SyntheticRule {
  return ctx.store.environment === "local" ? "allow" : "refuse";
}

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

async function draft(ctx: OwnerContext, text: string, served: Served): Promise<CallAnswer> {
  const checked = checkDraft(text, ctx.credentials, syntheticRule(ctx));
  if (!checked.ok) return { ...toolAnswer(refusedDraftAnswer(checked.findings)), reason: "draft:refused" };
  const version = await versionOf(checked.canonical);
  if (version === null) return unavailableFor("draft:hash", null);
  await io(ctx, ctx.kv.put(draftKey(), checked.canonical));
  served(version);
  return toolAnswer(draftAnswer(version, checked.document, await currentRef(ctx.store)));
}

async function showDraft(ctx: OwnerContext, served: Served): Promise<CallAnswer> {
  const stored = await io(ctx, ctx.kv.get(draftKey(), "arrayBuffer"));
  if (stored === null) return toolAnswer(showDraftAnswer(null, await currentRef(ctx.store)));
  const bytes = new Uint8Array(stored);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return unavailableFor("draft:encoding", null);
  }
  const checked = checkDraft(text, ctx.credentials, syntheticRule(ctx));
  if (!checked.ok) return unavailableFor("draft:refused", null);
  if (!sameBytes(checked.canonical, bytes)) return unavailableFor("draft:not_canonical", null);
  const version = await versionOf(checked.canonical);
  if (version === null) return unavailableFor("draft:hash", null);
  served(version);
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

class Refusal extends Error {
  constructor(
    readonly refusal: string,
    readonly detail: string,
  ) {
    super(refusal);
  }
}

type Signer = { readonly kid: string; readonly key: CryptoKey };

/**
 * Tonic's signing key, imported for sign only, if its kid names a key in the
 * publish set and that key verifies what it signs (so the private and public
 * halves are one pair). Anything else is a misconfiguration: refused.
 */
async function signerOf(ctx: OwnerContext): Promise<Signer | null> {
  let jwk: { kty?: unknown; crv?: unknown; d?: unknown; x?: unknown; kid?: unknown };
  try {
    jwk = JSON.parse(ctx.signingKey ?? "null") as typeof jwk;
  } catch {
    return null;
  }
  if (jwk === null || typeof jwk !== "object" || typeof jwk.kid !== "string" || typeof jwk.d !== "string" || typeof jwk.x !== "string") return null;
  const verify = ctx.store.verifyKey(jwk.kid);
  if (verify === undefined) return null;
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("jwk", { kty: "OKP", crv: "Ed25519", d: jwk.d, x: jwk.x }, "Ed25519", false, ["sign"]);
  } catch {
    return null;
  }
  const probe = new TextEncoder().encode("polyphony/tonic/signing-key-check/v1");
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", key, probe));
  if (!(await crypto.subtle.verify("Ed25519", verify, sig, probe))) return null;
  return { kid: jwk.kid, key };
}

const decoder = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function readPointer(ctx: OwnerContext): Promise<{ state: PointerState; text: string | null }> {
  const text = await io(ctx, ctx.kv.get(currentKey(), "text"));
  if (text === null) return { state: { kind: "none" }, text };
  const p = parsePointer(text);
  if (!p.ok) return { state: { kind: "unverified", rule: `pointer:${p.rule}`, version: null }, text };
  const { version, kid, signature } = p.value;
  const bad = (rule: string) => ({ state: { kind: "unverified", rule, version } as PointerState, text });
  if (p.value.environment !== ctx.store.environment) return bad("pointer:environment");
  const key = ctx.store.verifyKey(kid);
  if (key === undefined) return bad("pointer:unknown-kid");
  if (!(await crypto.subtle.verify("Ed25519", key, signature, pointerSigningInput(ctx.store.environment, version)))) return bad("pointer:signature");
  return { state: { kind: "valid", version, kid }, text };
}

/** A stored version, checked as Tonic serves it and as a draft is checked (both nets). */
async function readStored(ctx: OwnerContext, version: ProfileVersion): Promise<{ state: StoredState; bytes?: Uint8Array<ArrayBuffer> }> {
  const r = await io(ctx, ctx.kv.getWithMetadata(versionKey(version) as string, "arrayBuffer"));
  if (r.value === null) return { state: { kind: "missing" } };
  const bad = (rule: string) => ({ state: { kind: "unverified", rule } as StoredState });
  if (r.value.byteLength > MAX_DOCUMENT_BYTES) return bad("version:too_large");
  const bytes = new Uint8Array(r.value);
  const meta = parseVersionMeta(r.metadata);
  if (!meta.ok) return bad(`version:${meta.rule}`);
  const key = ctx.store.verifyKey(meta.value.kid);
  if (key === undefined) return bad("version:unknown-kid");
  if (!(await crypto.subtle.verify("Ed25519", key, meta.value.signature, versionSigningInput(ctx.store.environment, bytes)))) return bad("version:signature");
  if ((await versionOf(bytes)) !== version) return bad("version:hash");
  let text: string;
  try {
    text = decoder().decode(bytes);
  } catch {
    return bad("parse::encoding");
  }
  const parsed = parseProfileDocument(text);
  if (!parsed.ok) return bad(`parse:${parsed.error.path}:${parsed.error.rule}`);
  if (!sameBytes(parsed.canonical, bytes)) return bad("parse::not_canonical");
  if (parsed.document.synthetic && syntheticRule(ctx) === "refuse") return bad("synthetic:synthetic-document");
  const net = secretFindings(parsed.document, ctx.credentials)[0];
  if (net !== undefined) return bad(`net:${net.path}:${net.rule}`);
  return { state: { kind: "valid", kid: meta.value.kid }, bytes };
}

/** The draft's bytes if their SHA-256 is `version` and they pass the parser and both nets again; a refusal otherwise; null when there's no draft of that version. */
async function draftOf(ctx: OwnerContext, version: ProfileVersion): Promise<Uint8Array<ArrayBuffer> | null> {
  const stored = await io(ctx, ctx.kv.get(draftKey(), "arrayBuffer"));
  if (stored === null) return null;
  const bytes = new Uint8Array(stored);
  if ((await versionOf(bytes)) !== version) return null;
  let text: string;
  try {
    text = decoder().decode(bytes);
  } catch {
    throw new Refusal("draft-refused", "the draft is not UTF-8");
  }
  const checked = checkDraft(text, ctx.credentials, syntheticRule(ctx));
  if (!checked.ok) throw new Refusal("draft-refused", `the draft fails today's checks: ${checked.findings.map((f) => `${f.path || "(document)"}: ${f.rule}`).join("; ")}`);
  if (!sameBytes(checked.canonical, bytes)) throw new Refusal("draft-refused", "the draft is not in canonical form");
  return bytes;
}

function expectCurrent(pointer: PointerState, replaces: ProfileVersion | null): void {
  const now = pointer.kind === "none" ? null : pointer.version;
  if (now !== replaces) throw new Refusal("current-moved", `${now ?? "nothing"} is current, not ${replaces ?? "nothing"}; nothing was written`);
}

function planned(p: Planned): Extract<Planned, { ok: true }> {
  if (!p.ok) throw new Refusal(p.refusal, p.detail);
  return p;
}

async function storedVersions(ctx: OwnerContext): Promise<ProfileVersion[]> {
  const out: ProfileVersion[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const listed = await io(ctx, ctx.kv.list(cursor === undefined ? { prefix: VERSION_PREFIX } : { prefix: VERSION_PREFIX, cursor }));
    for (const k of listed.keys) {
      const v = k.name.slice(VERSION_PREFIX.length);
      if (isProfileVersion(v)) out.push(v);
    }
    if (listed.list_complete || listed.cursor === undefined) break;
    cursor = listed.cursor;
  }
  return out;
}

/** Writes the planned steps, signing with Tonic's key; the pointer must still be as first read when it moves. */
async function apply(ctx: OwnerContext, signer: Signer | null, p: Extract<Planned, { ok: true }>, snapshot: string | null, bytes: Uint8Array<ArrayBuffer> | undefined): Promise<void> {
  const env = ctx.store.environment;
  for (const step of p.steps) {
    if (step.op === "delete-version") {
      await io(ctx, ctx.kv.delete(versionKey(step.version) as string));
      continue;
    }
    if (signer === null || bytes === undefined) throw new Error("a signing step without a signer or bytes");
    if (step.op === "put-version") {
      const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", signer.key, versionSigningInput(env, bytes)));
      await io(ctx, ctx.kv.put(versionKey(step.version) as string, bytes, { metadata: versionMeta(signer.kid, sig) }));
    } else {
      if ((await io(ctx, ctx.kv.get(currentKey(), "text"))) !== snapshot) throw new Refusal("current-moved", "the current pointer changed during this call; nothing more was written");
      const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", signer.key, pointerSigningInput(env, step.version)));
      await io(ctx, ctx.kv.put(currentKey(), pointerText({ environment: env, version: step.version, kid: signer.kid, signature: sig })));
    }
  }
}

/**
 * History made to agree with the pointer as it was (`previous`) and with
 * storage, then moved to `next` when the pointer moved, without `drop` (a
 * withdrawn version), and pruned (D-48: 90 days after a version stopped
 * being current, never the current one). Gives what was pruned.
 */
async function settleHistory(ctx: OwnerContext, h: { previous: ProfileVersion | null; next: ProfileVersion | null; moved: boolean; drop?: ProfileVersion }): Promise<ProfileVersion[]> {
  const stored = await storedVersions(ctx);
  const read = parseHistory(await io(ctx, ctx.kv.get(historyKey(), "text")));
  const before = h.moved ? stored.filter((v) => v !== h.next) : stored;
  let rows: HistoryRow[] = reconcileHistory(read.rows, h.previous, before, ctx.now).rows;
  if (h.moved && h.next !== null) rows = moveHistory(rows, h.next, ctx.now);
  if (h.drop !== undefined) rows = rows.filter((r) => r.version !== h.drop);
  const current = h.moved ? h.next : h.previous;
  const due = current === null ? [] : (planPrune(rows, current, stored, ctx.now) as ProfileVersion[]);
  for (const v of due) await io(ctx, ctx.kv.delete(versionKey(v) as string));
  rows = rows.filter((r) => !due.includes(r.version as ProfileVersion));
  const text = historyText(rows);
  if (text !== historyText(read.rows) || !read.readable) await io(ctx, ctx.kv.put(historyKey(), text));
  return due;
}

async function publishOrRollback(ctx: OwnerContext, args: { tool: "tonic.publish_profile" | "tonic.rollback_profile"; version: ProfileVersion; replaces: ProfileVersion | null }): Promise<CallAnswer> {
  const signer = await signerOf(ctx);
  if (signer === null) return refusedFor("config:signing-key");
  const cur = await readPointer(ctx);
  expectCurrent(cur.state, args.replaces);
  const stored = await readStored(ctx, args.version);
  let bytes = stored.bytes;
  let p: Extract<Planned, { ok: true }>;
  if (args.tool === "tonic.publish_profile") {
    const fromDraft = stored.state.kind === "missing" ? await draftOf(ctx, args.version) : null;
    if (stored.state.kind === "missing" && fromDraft === null) throw new Refusal("not-stored", `${args.version} is neither the draft nor a stored version`);
    bytes = fromDraft ?? bytes;
    if (stored.state.kind === "unverified") throw new Refusal("target-unverified", `${args.version} is stored but fails today's checks (${stored.state.rule}): withdraw it first, then publish the draft`);
    p = planned(planPublish({ version: args.version, kid: signer.kid, current: cur.state, stored: stored.state }));
  } else {
    p = planned(planRollback({ version: args.version, kid: signer.kid, current: cur.state, stored: stored.state }));
  }
  if (p.steps.length === 0) return toolAnswer(writeAnswer({ action: "unchanged", version: args.version, replaces: args.replaces, pruned: [] }));
  await apply(ctx, signer, p, cur.text, bytes);
  const moved = p.steps.some((s) => s.op === "put-pointer");
  if (args.tool === "tonic.publish_profile") {
    const draft = await io(ctx, ctx.kv.get(draftKey(), "arrayBuffer"));
    if (draft !== null && (await versionOf(new Uint8Array(draft))) === args.version) await io(ctx, ctx.kv.delete(draftKey()));
  }
  const previous = cur.state.kind === "valid" ? cur.state.version : null;
  const pruned = await settleHistory(ctx, { previous, next: args.version, moved });
  const action: WriteAction = args.tool === "tonic.publish_profile" ? "published" : "rolled_back";
  return toolAnswer(writeAnswer({ action, version: args.version, replaces: args.replaces, pruned }));
}

async function withdraw(ctx: OwnerContext, version: ProfileVersion): Promise<CallAnswer> {
  const cur = await readPointer(ctx);
  const present = (await io(ctx, ctx.kv.get(versionKey(version) as string, "arrayBuffer"))) !== null;
  const p = planned(planWithdraw({ version, current: cur.state, stored: present }));
  await apply(ctx, null, p, cur.text, undefined);
  const current = cur.state.kind === "none" ? null : cur.state.version;
  const pruned = await settleHistory(ctx, { previous: cur.state.kind === "valid" ? cur.state.version : null, next: null, moved: false, drop: version });
  return toolAnswer(writeAnswer({ action: "withdrawn", version, replaces: current, pruned }));
}

/** One Owner Tool's answer; a KV failure or timeout is the fixed Unavailable. */
export async function ownerAnswer(ctx: OwnerContext, args: OwnerArgs, served: Served): Promise<CallAnswer> {
  try {
    switch (args.tool) {
      case "tonic.draft_profile":
        return await draft(ctx, args.text, served);
      case "tonic.show_draft":
        return await showDraft(ctx, served);
      case "tonic.profile_versions":
        return await versions(ctx);
      case "tonic.publish_profile":
      case "tonic.rollback_profile":
        return await publishOrRollback(ctx, args);
      case "tonic.withdraw_version":
        return await withdraw(ctx, args.version);
    }
  } catch (e) {
    if (e instanceof StorageFailure) return unavailableFor(e.reason, null);
    if (e instanceof Refusal) return { ...toolAnswer(refusedWriteAnswer(e.refusal, e.detail)), reason: `write:${e.refusal}` };
    throw e;
  }
}
