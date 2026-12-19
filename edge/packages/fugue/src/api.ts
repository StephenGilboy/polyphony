// @polyphony/fugue (FUG-0002): Fugue's Publishing rules for Workers and the
// publish command. Every decision is made in WASM by fugue-core's own Rust
// (D-24, D-110); this file only checks what it copies in, calls, and wraps
// what comes back. The raw bindings are never exported: the package's
// `exports` lists only `.`, whose entries (src/worker.ts, src/node.ts) load
// the WASM and re-export this file.
//
// - Request text goes into Rust unchanged: never JSON.parse'd and
//   re-stringified (FU-075). Wire inputs the caller built from what it
//   counted or stored are stringified once.
// - Every string is checked before it is copied in: type, lone surrogates,
//   and its UTF-8 length against the cap Rust gives. Arrays are checked by
//   length before they are stringified. Over a cap, the answer is Rust's own
//   (`oversized`), except a model output or a cursor, which is passed as
//   missing, as the core treats one.
// - Handles (FugueConfig, IndexVerifyingKeys, PostIndex, FugueKeys, and the single-use
//   LatestQuery and ModerationGate) are frozen plain objects from
//   module-private factories; their state lives in module-private WeakMaps,
//   and the brand check is membership there. There is no class or
//   constructor to reach, and a copy, spread, Object.create or Proxy of one
//   isn't in the map. Values come back deep-frozen.
// - `now` is a parameter, in Unix seconds: read it once per request.
// - A signed Post index (FUG-0003) is split in Rust, its signature checked
//   by Web Crypto with a key imported from the bytes Rust accepted, and only
//   then accepted in Rust (D-25), as Counterpoint's verifyClaims does.
//
// src/ also runs under Node's type stripping (the `node` entry): erasable
// syntax only, `.ts` extensions on relative imports.
import * as raw from "../wasm/fugue_wasm.js";
import type { Acknowledgement as GeneratedAcknowledgement, AcknowledgementAnswer } from "./generated/acknowledgement.ts";
import type { AcceptedResponse } from "./generated/accepted_response.ts";
import type { AnswersWire } from "./generated/answers_wire.ts";
import type { AppendWire } from "./generated/append_items.ts";
import type { CursorKeysWire } from "./generated/cursor_keys_wire.ts";
import type { Decision } from "./generated/decision.ts";
import type { FactsWire } from "./generated/facts_wire.ts";
import type { FeaturedAnswer, FeaturedResponse } from "./generated/featured.ts";
import type { FeedEntries } from "./generated/feed_entries.ts";
import type { FloodStateWire } from "./generated/flood_state_wire.ts";
import type { FloodStep } from "./generated/flood_step.ts";
import type { IndexEntry } from "./generated/index_entry.ts";
import type { IndexedNoteWire } from "./generated/indexed_notes.ts";
import type { IndexKeysStatus } from "./generated/index_keys_status.ts";
import type { LatestAnswer } from "./generated/latest.ts";
import type { LimitAnswer } from "./generated/limit_answer.ts";
import type { Limits } from "./generated/limits.ts";
import type { LoggedWire } from "./generated/logged_pairs.ts";
import type { NotFoundAnswer } from "./generated/not_found.ts";
import type { Note } from "./generated/note.ts";
import type { NoteStateWire } from "./generated/note_states.ts";
import type { CheckedDraft } from "./generated/checked_draft.ts";
import type { CountsWire } from "./generated/counts_wire.ts";
import type { FeedEntryWire } from "./generated/page_wire.ts";
import type { PageQuery } from "./generated/page_query.ts";
import type { PollTallies } from "./generated/poll_tallies.ts";
import type { Post } from "./generated/post.ts";
import type { PostDiff } from "./generated/post_diff.ts";
import type { PostIndex as PostIndexJson } from "./generated/post_index.ts";
import type { PublicNoteAnswer } from "./generated/public_note.ts";
import type { PublicPostAnswer } from "./generated/public_post.ts";
import type { ReactionChange } from "./generated/reaction_change.ts";
import type { ReactionTallies } from "./generated/reaction_tallies.ts";
import type { Retention } from "./generated/retention.ts";
import type { RetentionFactsWire } from "./generated/retention_facts_wire.ts";
import type { SearchAnswer, SearchItem, SearchPage } from "./generated/search.ts";
import type { SearchHitWire } from "./generated/search_hits.ts";
import type { SearchSync } from "./generated/search_sync.ts";
import type { SenderWire } from "./generated/sender_wire.ts";
import type { SplitIndex } from "./generated/split_index.ts";
import type { StoredPostWire } from "./generated/stored_posts.ts";
import type { TailWire } from "./generated/tail_wire.ts";
import type { TallyCountsWire } from "./generated/tally_counts_wire.ts";
import type { TextMarkdowns } from "./generated/text_markdowns.ts";
import type { UnpublishedEntry } from "./generated/unpublished_entry.ts";
import type { VoteChange } from "./generated/vote_change.ts";
import { type BindingError, INTERNAL, type Live, MALFORMED, type Result, Runtime, fail, ok } from "./runtime.ts";

export type { AcceptedResponse, AnswersWire, AppendWire, CountsWire, CursorKeysWire, Decision, FactsWire, FeaturedAnswer, FeaturedResponse };
export type { FeedEntries, FeedEntryWire, FloodStateWire, FloodStep, IndexEntry, LatestAnswer, LimitAnswer, Limits, LoggedWire };
export type { Note, NotFoundAnswer, PageQuery, PollTallies, Post, PostIndexJson, PublicNoteAnswer, PublicPostAnswer, ReactionChange };
export type { ReactionTallies, Retention, RetentionFactsWire, SenderWire, TailWire, TallyCountsWire, TextMarkdowns, UnpublishedEntry };
export type { VoteChange, AcknowledgementAnswer, GeneratedAcknowledgement };
export type { IndexedNoteWire, NoteStateWire, SearchAnswer, SearchHitWire, SearchItem, SearchPage, SearchSync, StoredPostWire };
export type { CheckedDraft, PostDiff };
export type { BindingError, Result } from "./runtime.ts";

const rt = new Runtime(raw);

/** The environments a Post index is signed for, by the core's names. */
export type Environment = "local" | "staging" | "production";
/** Whether a revised Post re-enters the Feed. */
export type PushToFeed = "push" | "dont_push" | "use_default";
/** How a Response's sending was confirmed, as the shell knows it. */
export type Confirmation = "person_confirmed" | "chat_send_card" | "unconfirmed";

declare const configBrand: unique symbol;
declare const indexKeysBrand: unique symbol;
declare const indexBrand: unique symbol;
declare const keysBrand: unique symbol;
declare const queryBrand: unique symbol;
declare const gateBrand: unique symbol;

/** A Fugue config the core checked (`loadConfig`). */
export type FugueConfig = { readonly [configBrand]: true };
/** The keys a signed Post index may be signed with (`createIndexVerifyingKeys`). */
export type IndexVerifyingKeys = { kids(): string[]; readonly [indexKeysBrand]: true };
/** A signed Post index verified and accepted (`verifyPostIndex`), with its JSON. */
export type PostIndex = { readonly index: PostIndexJson; readonly [indexBrand]: true };
/** Fugue's two keys (`createKeys`). Neither can be read back. */
export type FugueKeys = { readonly [keysBrand]: true };
/** `latestQuery`'s single-use handle for `latestPage`. */
export type LatestQuery = { readonly [queryBrand]: true };
/** `moderationGate`'s single-use handle for `moderate`. */
export type ModerationGate = { readonly [gateBrand]: true };

/** The brand: an object is ours only if a factory put it in `map`. */
function stateOf<S>(map: WeakMap<object, S>, o: unknown): S | undefined {
  return o !== null && typeof o === "object" ? map.get(o) : undefined;
}

/** A single-use handle's state, taken out of `map` so it can't be used again. */
function take<S>(map: WeakMap<object, S>, o: unknown): S | undefined {
  const s = stateOf(map, o);
  if (s !== undefined) map.delete(o as object);
  return s;
}

function firstProblem(...problems: (BindingError | undefined)[]): BindingError | undefined {
  return problems.find((p) => p !== undefined);
}

/** A whole, non-negative number JavaScript holds exactly. */
function isCount(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
}

/** JSON text of a plain value whose strings are all well-formed, or undefined. */
function json(value: unknown): string | undefined {
  let bad = false;
  let text: string | undefined;
  try {
    text = JSON.stringify(value, (_k, v: unknown) => {
      if (typeof v === "string" && !v.isWellFormed()) bad = true;
      return v;
    });
  } catch {
    return undefined;
  }
  return bad || typeof text !== "string" ? undefined : text;
}

/** A wire input as JSON text within its cap, or why not. */
function wire(value: unknown, entry: string, argument: string): Result<string> {
  if (value === null || typeof value !== "object") return fail(MALFORMED);
  const text = json(value);
  if (text === undefined) return fail(MALFORMED);
  const problem = rt.check(text, entry, argument);
  return problem ? fail(problem) : ok(text);
}

/**
 * A copy of the array `value`, if it is one of at most its ceiling's items;
 * checked by length before anything stringifies it.
 */
function list(value: unknown, entry: string, argument: string): Result<unknown[]> {
  if (!Array.isArray(value)) return fail(MALFORMED);
  const problem = rt.items(value.length, entry, argument);
  if (problem) return fail(problem);
  const copy = Array.prototype.slice.call(value) as unknown[];
  if (copy.length !== value.length) return fail(MALFORMED);
  return ok(copy);
}

// ------------------------------------------------------------- handles

const configs = new WeakMap<object, Live<raw.Config>>();
const indexes = new WeakMap<object, Live<raw.Index>>();
const keySets = new WeakMap<object, Live<raw.Keys>>();

/** Every cap, by raw entry point and argument (plain data). */
export function limits(): Limits {
  return rt.limits;
}

/** Checks a Fugue config with the core's `check_config`; once per isolate. */
export function loadConfig(text: string): Result<FugueConfig> {
  const problem = rt.check(text, "Config", "text");
  if (problem) return fail(problem);
  const live = rt.live(() => new raw.Config(text));
  const r = rt.call<null>(() => live.get().status());
  if (!r.ok) return r;
  const o = Object.freeze({}) as FugueConfig;
  configs.set(o, live);
  return ok(o);
}

// ----------------------------------------------------- the signed index

type IndexKeysState = { readonly live: Live<raw.IndexKeys>; readonly byKid: ReadonlyMap<string, CryptoKey> };
const indexKeySets = new WeakMap<object, IndexKeysState>();
const encoder = new TextEncoder();

/** Unpadded base64url of `bytes`. */
function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/**
 * The keys a signed Post index may be signed with, once per isolate: the
 * core's `IndexVerifyingKeys::from_pairs` judges them (an empty set, a
 * repeated kid or key, and a weak, small-order or non-canonical key are
 * refused, and then none is imported); each accepted key is imported into
 * Web Crypto from the same bytes, non-extractable, for verify only.
 */
export async function createIndexVerifyingKeys(keys: readonly { kid: string; publicKey: Uint8Array }[]): Promise<Result<IndexVerifyingKeys>> {
  const copy = list(keys, "IndexKeys", "keys");
  if (!copy.ok) return copy;
  const pairs: { kid: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  for (const k of copy.value) {
    const { kid, publicKey } = (k ?? {}) as { kid?: unknown; publicKey?: unknown };
    if (typeof kid !== "string" || !kid.isWellFormed() || !(publicKey instanceof Uint8Array) || publicKey.length !== 32) return fail(MALFORMED);
    pairs.push({ kid, bytes: new Uint8Array(publicKey) });
  }
  const text = wire(
    pairs.map((p) => ({ kid: p.kid, key: base64url(p.bytes) })),
    "IndexKeys",
    "keys",
  );
  if (!text.ok) return text;
  const keysText = text.value;
  const live = rt.live(() => new raw.IndexKeys(keysText));
  const status = rt.call<IndexKeysStatus>(() => live.get().status());
  if (!status.ok) return status;
  const byKid = new Map<string, CryptoKey>();
  for (const kid of status.value.kids) {
    const pair = pairs.find((p) => p.kid === kid);
    if (pair === undefined) return fail(INTERNAL);
    try {
      byKid.set(kid, await crypto.subtle.importKey("raw", pair.bytes, "Ed25519", false, ["verify"]));
    } catch {
      return fail(INTERNAL);
    }
  }
  const state: IndexKeysState = Object.freeze({ live, byKid });
  const o = Object.freeze({ kids: (): string[] => [...byKid.keys()] }) as IndexVerifyingKeys;
  indexKeySets.set(o, state);
  return ok(o);
}

/** The core's refusal for a signature Web Crypto didn't accept. */
const BAD_SIGNATURE: BindingError = Object.freeze({
  type: "Refused",
  detail: { problems: [{ path: "$", rule: "bad_signature" }] },
}) as BindingError;

/** A generation floor as the core takes it: 0 for none yet. */
function isFloor(x: unknown): x is number {
  return isCount(x);
}

/**
 * The Post index signed in `signedText`, for `environment`, at generation
 * at least `floor` (the highest accepted anywhere; 0 for none yet). Rust
 * splits it, Web Crypto checks the signature with the key its kid names, and
 * only then Rust runs every other check. A handle comes back only when both
 * halves pass.
 */
export async function verifyPostIndex(signedText: string, keys: IndexVerifyingKeys, environment: Environment, floor: number): Promise<Result<PostIndex>> {
  const k = stateOf(indexKeySets, keys);
  if (k === undefined || !isFloor(floor)) return fail(MALFORMED);
  const problem = firstProblem(
    rt.check(signedText, "split_signed_index", "text"),
    rt.check(signedText, "accept_signed_index", "text"),
    rt.check(environment, "accept_signed_index", "environment"),
  );
  if (problem) return fail(problem);
  const parts = rt.call<SplitIndex>(() => raw.split_signed_index(signedText));
  if (!parts.ok) return parts;
  const accept = () => raw.accept_signed_index(k.live.get(), signedText, environment, floor);
  const cryptoKey = k.byKid.get(parts.value.kid);
  if (cryptoKey === undefined) {
    // The core names the refusal (unknown_key); were it ever to accept a
    // kid Web Crypto has no key for, the call fails closed.
    const r = rt.call<PostIndexJson>(() => accept().status());
    return r.ok ? fail(INTERNAL) : r;
  }
  let good: boolean;
  try {
    // The signed bytes are the text's ASCII prefix the split named.
    const input = encoder.encode(signedText.slice(0, parts.value.input_len));
    good = await crypto.subtle.verify("Ed25519", cryptoKey, Uint8Array.from(parts.value.signature), input);
  } catch {
    return fail(INTERNAL);
  }
  if (!good) return fail(BAD_SIGNATURE);
  const live = rt.live(accept);
  const r = rt.call<PostIndexJson>(() => live.get().status());
  if (!r.ok) return r;
  const o = Object.freeze({ index: r.value }) as PostIndex;
  indexes.set(o, live);
  return ok(o);
}

/**
 * Whether an index this isolate already holds is still at least `floor`,
 * the highest generation accepted anywhere (0 for none yet): `null`, or the
 * core's `index_went_back`. Run it on every call that serves a cached index.
 */
export function indexAtLeast(index: PostIndex, floor: number): Result<null> {
  const i = stateOf(indexes, index);
  if (i === undefined || !isFloor(floor)) return fail(MALFORMED);
  return rt.call(() => raw.index_at_least(i.get(), floor));
}

type CursorKey = { kid: string; secret: string };

/**
 * Fugue's keys, from two separate Worker secrets (FU-218): the
 * duplicate-key secret and the Feed cursor keys (the current one, which
 * signs, and earlier ones still accepted). Each secret is 32 bytes in
 * unpadded base64url. A set that reuses bytes is refused (SameKeyBytes).
 */
export function createKeys(duplicateKeySecret: string, cursorKeys: { current: CursorKey; accepted: CursorKey[] }): Result<FugueKeys> {
  const keysJson = wire(cursorKeys, "Keys", "cursor_keys");
  if (!keysJson.ok) return keysJson;
  const problem = rt.check(duplicateKeySecret, "Keys", "duplicate_key_secret");
  if (problem) return fail(problem);
  const text = keysJson.value;
  const live = rt.live(() => new raw.Keys(duplicateKeySecret, text));
  const r = rt.call<null>(() => live.get().status());
  if (!r.ok) return r;
  const o = Object.freeze({}) as FugueKeys;
  keySets.set(o, live);
  return ok(o);
}

// ------------------------------------------------------- the Owner's words

/** The Post the index lists under `slug`, if `verifiedText` is that version. */
export function acceptPost(index: PostIndex, slug: string, verifiedText: string): Result<Post> {
  const i = stateOf(indexes, index);
  if (i === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(slug, "accept_post", "slug"), rt.check(verifiedText, "accept_post", "text"));
  return problem ? fail(problem) : rt.call(() => raw.accept_post(i.get(), slug, verifiedText));
}

/** Checks a Post document (the publish command's own copy). */
export function checkPost(text: string): Result<Post> {
  const problem = rt.check(text, "check_post", "text");
  return problem ? fail(problem) : rt.call(() => raw.check_post(text));
}

/** Checks a Note. */
export function checkNote(text: string, config: FugueConfig): Result<Note> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = rt.check(text, "check_note", "text");
  return problem ? fail(problem) : rt.call(() => raw.check_note(text, c.get()));
}

/**
 * The index entry for the Post `postText`, stored as `version` under
 * `slug`, given the last signed index (undefined for the first publish).
 */
export function indexEntry(
  previous: PostIndex | undefined,
  slug: string,
  version: string,
  postText: string,
  push: PushToFeed,
  config: FugueConfig,
): Result<IndexEntry> {
  const c = stateOf(configs, config);
  const p = previous === undefined ? undefined : stateOf(indexes, previous);
  if (c === undefined || (previous !== undefined && p === undefined)) return fail(MALFORMED);
  const entry = p === undefined ? "first_index_entry" : "index_entry";
  const problem = firstProblem(
    rt.check(slug, entry, "slug"),
    rt.check(version, entry, "version"),
    rt.check(postText, entry, "post_text"),
    rt.check(push, entry, "push"),
  );
  if (problem) return fail(problem);
  return p === undefined
    ? rt.call(() => raw.first_index_entry(slug, version, postText, push, c.get()))
    : rt.call(() => raw.index_entry(p.get(), slug, version, postText, push, c.get()));
}

/** The record kept when the Post listed under `slug` in `previous` is unpublished. */
export function unpublishEntry(previous: PostIndex, slug: string): Result<UnpublishedEntry> {
  const p = stateOf(indexes, previous);
  if (p === undefined) return fail(MALFORMED);
  const problem = rt.check(slug, "unpublish_entry", "slug");
  return problem ? fail(problem) : rt.call(() => raw.unpublish_entry(p.get(), slug));
}

/** The generation of the next index to sign (the first, with no previous index). */
export function nextIndexGeneration(previous?: PostIndex): Result<number> {
  if (previous === undefined) return rt.call(() => raw.first_index_generation());
  const p = stateOf(indexes, previous);
  return p === undefined ? fail(MALFORMED) : rt.call(() => raw.next_index_generation(p.get()));
}

/** Each Text Block of the Post listed under `slug`, as the core prints it in the Markdown subset (provisional, FU-352). */
export function textMarkdown(index: PostIndex, slug: string, postText: string): Result<TextMarkdowns> {
  const i = stateOf(indexes, index);
  if (i === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(slug, "text_markdown", "slug"), rt.check(postText, "text_markdown", "post_text"));
  return problem ? fail(problem) : rt.call(() => raw.text_markdown(i.get(), slug, postText));
}

/** A Note as the core prints it in the Markdown subset. */
export function noteMarkdown(text: string, config: FugueConfig): Result<string> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = rt.check(text, "note_markdown", "text");
  return problem ? fail(problem) : rt.call(() => raw.note_markdown(text, c.get()));
}

// -------------------------------------------------------- the Owner's drafts

/**
 * Checks the Post document `text` as the Owner's draft (FUG-0004): the
 * core's `check_draft` in `environment` at `now` (Unix seconds), with the
 * date skew from `config` and `ownCredential` (the index signing key's
 * private part, or "" for none) refused wherever it appears. The slug,
 * version and canonical text to store, or a refusal by path and rule with
 * no sample.
 */
export function checkDraft(text: string, environment: Environment, now: number, ownCredential: string, config: FugueConfig): Result<CheckedDraft> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(now)) return fail(MALFORMED);
  const problem = firstProblem(
    rt.check(text, "check_draft", "text"),
    rt.check(environment, "check_draft", "environment"),
    rt.check(ownCredential, "check_draft", "own_credential"),
  );
  return problem ? fail(problem) : rt.call(() => raw.check_draft(text, environment, now, ownCredential, c.get()));
}

/**
 * The draft `draftText` (checked again, as `checkDraft` does) against the
 * Post `index` lists under its slug, whose stored text is `servedText`.
 * Without an index, or for a slug the index doesn't list, it is new and
 * `servedText` isn't read.
 */
export function postDiff(
  index: PostIndex | undefined,
  servedText: string,
  draftText: string,
  environment: Environment,
  now: number,
  ownCredential: string,
  config: FugueConfig,
): Result<PostDiff> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(now)) return fail(MALFORMED);
  if (index === undefined) {
    const problem = firstProblem(
      rt.check(draftText, "post_diff_without_index", "draft_text"),
      rt.check(environment, "post_diff_without_index", "environment"),
      rt.check(ownCredential, "post_diff_without_index", "own_credential"),
    );
    return problem ? fail(problem) : rt.call(() => raw.post_diff_without_index(draftText, environment, now, ownCredential, c.get()));
  }
  const i = stateOf(indexes, index);
  if (i === undefined) return fail(MALFORMED);
  const problem = firstProblem(
    rt.check(servedText, "post_diff", "served_text"),
    rt.check(draftText, "post_diff", "draft_text"),
    rt.check(environment, "post_diff", "environment"),
    rt.check(ownCredential, "post_diff", "own_credential"),
  );
  return problem ? fail(problem) : rt.call(() => raw.post_diff(i.get(), servedText, draftText, environment, now, ownCredential, c.get()));
}

/** Whether `subject`, a verified claims' Subject, is the Owner `config` names. */
export function isOwner(subject: string, config: FugueConfig): Result<boolean> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = rt.check(subject, "is_owner", "subject");
  return problem ? fail(problem) : rt.call(() => raw.is_owner(subject, c.get()));
}

// --------------------------------------------------------- public answers

/**
 * The public answer for the Post listed under `slug`, with its tallies and
 * featured rows (each row's stored text, featured again by the core). Over
 * the featured-row ceiling it is TooLarge and there is no answer: no row is
 * ever dropped or picked here.
 */
export function publicPost(index: PostIndex, slug: string, postText: string, answers: AnswersWire, config: FugueConfig): Result<PublicPostAnswer> {
  const i = stateOf(indexes, index);
  const c = stateOf(configs, config);
  if (i === undefined || c === undefined || answers === null || typeof answers !== "object") return fail(MALFORMED);
  const featured = list(answers.featured, "public_post", "answers.featured");
  if (!featured.ok) return featured;
  const answersJson = wire({ polls: answers.polls, reactions: answers.reactions, featured: featured.value }, "public_post", "answers");
  if (!answersJson.ok) return answersJson;
  const problem = firstProblem(rt.check(slug, "public_post", "slug"), rt.check(postText, "public_post", "post_text"));
  if (problem) return fail(problem);
  const text = answersJson.value;
  return rt.call(() => raw.public_post(i.get(), slug, postText, text, c.get()));
}

/** The public answer for a Note. */
export function publicNote(text: string, config: FugueConfig): Result<PublicNoteAnswer> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = rt.check(text, "public_note", "text");
  return problem ? fail(problem) : rt.call(() => raw.public_note(text, c.get()));
}

/** The public answer for nothing published here. */
export function notFound(config: FugueConfig): Result<NotFoundAnswer> {
  const c = stateOf(configs, config);
  return c === undefined ? fail(MALFORMED) : rt.call(() => raw.not_found(c.get()));
}

/** The public answer for a Response received. */
export function acknowledgement(config: FugueConfig): Result<AcknowledgementAnswer> {
  const c = stateOf(configs, config);
  return c === undefined ? fail(MALFORMED) : rt.call(() => raw.acknowledgement(c.get()));
}

/** The public list of featured Responses, from their stored rows. Over the ceiling: TooLarge, no list. */
export function featuredList(rows: readonly string[], config: FugueConfig): Result<FeaturedAnswer> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const copy = list(rows, "featured_list", "rows");
  if (!copy.ok) return copy;
  if (!copy.value.every((r) => typeof r === "string")) return fail(MALFORMED);
  const rowsJson = wire(copy.value, "featured_list", "rows");
  if (!rowsJson.ok) return rowsJson;
  const text = rowsJson.value;
  return rt.call(() => raw.featured_list(text, c.get()));
}

/** A stored Response row's featured form, or why it can't be featured. */
export function feature(row: string, config: FugueConfig): Result<FeaturedResponse> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = rt.check(row, "feature", "row");
  return problem ? fail(problem) : rt.call(() => raw.feature(row, c.get()));
}

// ---------------------------------------------------------------- the Feed

type QueryState = {
  readonly cursor: string | undefined;
  readonly now: number;
  readonly environment: string;
  readonly keys: Live<raw.Keys>;
  readonly config: Live<raw.Config>;
  readonly expected: PageQuery;
};
const queries = new WeakMap<object, QueryState>();

/**
 * Phase one of `latest`: what to fetch (`range`, newest first, at most
 * `limit + 1` entries) and a single-use `query` handle for `latestPage`.
 * A cursor over its cap restarts, as the core does with one.
 */
export function latestQuery(
  cursor: string | undefined,
  now: number,
  environment: Environment,
  keys: FugueKeys,
  config: FugueConfig,
): Result<PageQuery & { readonly query: LatestQuery }> {
  const k = stateOf(keySets, keys);
  const c = stateOf(configs, config);
  if (k === undefined || c === undefined || !isCount(now)) return fail(MALFORMED);
  const cur = rt.orMissing(cursor, "latest_query", "cursor");
  if (!cur.ok) return cur;
  const problem = rt.check(environment, "latest_query", "environment");
  if (problem) return fail(problem);
  const r = rt.call<PageQuery>(() => raw.latest_query(cur.value, now, environment, k.get(), c.get()));
  if (!r.ok) return r;
  const query = Object.freeze({}) as LatestQuery;
  queries.set(query, Object.freeze({ cursor: cur.value, now, environment, keys: k, config: c, expected: r.value }));
  return ok(Object.freeze({ range: r.value.range, limit: r.value.limit, restarted: r.value.restarted, query }));
}

/** A Post's stored text, for the Post the index lists under `slug`. */
export type PostText = { readonly slug: string; readonly text: string };
/** A `notes` row as stored: its id, its body (the Note's JSON text), the SHA-256 stored with it, and whether it is published. */
export type NoteRow = { readonly id: string; readonly body: string; readonly body_sha256: string; readonly published: boolean };

/**
 * The texts one page needs, in a handle used only inside this module: each
 * Post re-accepted against the index (a version it doesn't list is the
 * core's refusal, and nothing is made), each Note row kept for the core to
 * check against its hash. Freed by the caller.
 */
function pageTexts(index: Live<raw.Index> | undefined, posts: unknown, notes: unknown): Result<raw.PageTexts> {
  if (!Array.isArray(posts) || !Array.isArray(notes)) return fail(MALFORMED);
  const p = Array.prototype.slice.call(posts) as unknown[];
  const n = Array.prototype.slice.call(notes) as unknown[];
  if (p.length !== posts.length || n.length !== notes.length) return fail(MALFORMED);
  if (index === undefined && p.length > 0) return fail(MALFORMED);
  for (const x of p) {
    const { slug, text } = (x ?? {}) as { slug?: unknown; text?: unknown };
    const problem = firstProblem(rt.check(slug, "page_texts_add_post", "slug"), rt.check(text, "page_texts_add_post", "text"));
    if (problem) return fail(problem);
  }
  for (const x of n) {
    const { id, body, body_sha256, published } = (x ?? {}) as { id?: unknown; body?: unknown; body_sha256?: unknown; published?: unknown };
    if (typeof published !== "boolean") return fail(MALFORMED);
    const problem = firstProblem(
      rt.check(id, "page_texts_add_note", "id"),
      rt.check(body, "page_texts_add_note", "body"),
      rt.check(body_sha256, "page_texts_add_note", "body_sha256"),
    );
    if (problem) return fail(problem);
  }
  // Made inside rt.call, so a trap resets the module as any call's does.
  let texts: raw.PageTexts | undefined;
  const made = rt.call<null>(() => {
    texts = index === undefined ? raw.page_texts_without_index() : raw.page_texts(index.get());
    return '{"ok":true,"value":null}';
  });
  if (!made.ok || texts === undefined) return made.ok ? fail(INTERNAL) : made;
  const t = texts;
  for (const x of p as PostText[]) {
    const r = rt.call<null>(() => raw.page_texts_add_post(t, x.slug, x.text));
    if (!r.ok) {
      free(t);
      return r;
    }
  }
  for (const x of n as NoteRow[]) {
    const r = rt.call<null>(() => raw.page_texts_add_note(t, x.id, x.body, x.body_sha256, x.published));
    if (!r.ok) {
      free(t);
      return r;
    }
  }
  return ok(t);
}

function free(texts: raw.PageTexts): void {
  try {
    texts.free();
  } catch {
    // A reset module has already dropped it.
  }
}

/**
 * Phase two of `latest`: the page from the entries fetched for phase one's
 * range, checked against `index`, with the next cursor. `posts` holds the
 * stored text of each Post the fetched entries name (a version the index
 * doesn't list is refused; a listed Post left out fails the page,
 * `missing_version`), and `notes` the `notes` rows of the Notes they name
 * (a row that doesn't hash to its `body_sha256`, fails the core's checks or
 * isn't published is passed over). Takes phase one's handle (once), never a
 * cursor or `now` of its own.
 */
export function latestPage(
  query: LatestQuery,
  fetched: readonly FeedEntryWire[],
  index: PostIndex,
  posts: readonly PostText[],
  notes: readonly NoteRow[],
): Result<LatestAnswer> {
  const q = take(queries, query);
  const i = stateOf(indexes, index);
  if (q === undefined || i === undefined) return fail(MALFORMED);
  const copy = list(fetched, "latest_page", "page.fetched");
  if (!copy.ok) return copy;
  const page = wire({ expected: q.expected, fetched: copy.value }, "latest_page", "page");
  if (!page.ok) return page;
  const text = page.value;
  const texts = pageTexts(i, posts, notes);
  if (!texts.ok) return texts;
  const t = texts.value;
  const r = rt.call<LatestAnswer>(() => raw.latest_page(q.cursor, q.now, q.environment, q.keys.get(), q.config.get(), text, t));
  free(t);
  return r;
}

/**
 * The entries to append to the feed log after `tail`: the index's Posts
 * whose `(slug, feed_revision)` isn't in `logged` (the pairs the log already
 * holds for this index's own Posts), and the Notes and featured Responses
 * given. Without an index, `logged` must be empty. See the README for the
 * batch order.
 */
export function feedAppend(
  index: PostIndex | undefined,
  logged: readonly LoggedWire[],
  notes: readonly AppendWire[],
  featured: readonly AppendWire[],
  tail: TailWire | undefined,
  now: number,
): Result<FeedEntries> {
  const i = index === undefined ? undefined : stateOf(indexes, index);
  if ((index !== undefined && i === undefined) || !isCount(now)) return fail(MALFORMED);
  const entry = i === undefined ? "feed_append_without_index" : "feed_append";
  const loggedCopy = list(logged, "feed_append", "logged");
  if (!loggedCopy.ok) return loggedCopy;
  if (i === undefined && loggedCopy.value.length > 0) return fail(MALFORMED);
  const notesCopy = list(notes, entry, "notes");
  if (!notesCopy.ok) return notesCopy;
  const featuredCopy = list(featured, entry, "featured");
  if (!featuredCopy.ok) return featuredCopy;
  const loggedJson = wire(loggedCopy.value, "feed_append", "logged");
  const notesJson = wire(notesCopy.value, entry, "notes");
  const featuredJson = wire(featuredCopy.value, entry, "featured");
  const tailJson = tail === undefined ? ok(undefined) : wire(tail, entry, "tail");
  if (!loggedJson.ok) return loggedJson;
  if (!notesJson.ok) return notesJson;
  if (!featuredJson.ok) return featuredJson;
  if (!tailJson.ok) return tailJson;
  const [l, n, f, t] = [loggedJson.value, notesJson.value, featuredJson.value, tailJson.value];
  return i === undefined
    ? rt.call(() => raw.feed_append_without_index(n, f, t, now))
    : rt.call(() => raw.feed_append(i.get(), l, n, f, t, now));
}

// ------------------------------------------------------------------ search

/**
 * The reader's words as one FTS5 MATCH string, to bind as one parameter:
 * each word quoted, `"` doubled. Empty, over-long, control characters and
 * too many words are refused.
 */
export function searchWords(words: string): Result<string> {
  const problem = rt.check(words, "search_words", "words");
  return problem ? fail(problem) : rt.call(() => raw.search_words(words));
}

/** How many rows one sync window reads and adds, and how many hits a page shows: the config's page size. */
export function searchBatch(config: FugueConfig): Result<number> {
  const c = stateOf(configs, config);
  return c === undefined ? fail(MALFORMED) : rt.call(() => raw.search_batch(c.get()));
}

/**
 * One window of the Post sync: `stored` is `search_posts`' rows after
 * `after` (undefined: from the start), in slug order, `LIMIT searchBatch`.
 * Gives the slugs to remove and to add (at most a batch), and where the
 * next window starts.
 */
export function searchSync(index: PostIndex, after: string | undefined, stored: readonly StoredPostWire[], config: FugueConfig): Result<SearchSync> {
  const i = stateOf(indexes, index);
  const c = stateOf(configs, config);
  if (i === undefined || c === undefined) return fail(MALFORMED);
  const problem = after === undefined ? undefined : rt.check(after, "search_sync", "after");
  if (problem) return fail(problem);
  const copy = list(stored, "search_sync", "stored");
  if (!copy.ok) return copy;
  const s = wire(copy.value, "search_sync", "stored");
  if (!s.ok) return s;
  const text = s.value;
  return rt.call(() => raw.search_sync(i.get(), after, text, c.get()));
}

/** The full-text text of the Post the index lists under `slug`, if `postText` is that version. */
export function postSearchText(index: PostIndex, slug: string, postText: string): Result<string> {
  const i = stateOf(indexes, index);
  if (i === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(slug, "post_search_text", "slug"), rt.check(postText, "post_search_text", "text"));
  return problem ? fail(problem) : rt.call(() => raw.post_search_text(i.get(), slug, postText));
}

/**
 * One window of the Note sync: `notes` is the `notes` rows' states and
 * `indexed` `search_notes`' rows, each read after `after` in id order,
 * `LIMIT searchBatch`. A Note is indexed only while published, at the hash
 * it was indexed at.
 */
export function noteSearchSync(
  after: string | undefined,
  notes: readonly NoteStateWire[],
  indexed: readonly IndexedNoteWire[],
  config: FugueConfig,
): Result<SearchSync> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = after === undefined ? undefined : rt.check(after, "note_search_sync", "after");
  if (problem) return fail(problem);
  const n = list(notes, "note_search_sync", "notes");
  if (!n.ok) return n;
  const x = list(indexed, "note_search_sync", "indexed");
  if (!x.ok) return x;
  const nJson = wire(n.value, "note_search_sync", "notes");
  if (!nJson.ok) return nJson;
  const xJson = wire(x.value, "note_search_sync", "indexed");
  if (!xJson.ok) return xJson;
  const [a, b] = [nJson.value, xJson.value];
  return rt.call(() => raw.note_search_sync(after, a, b, c.get()));
}

/** The full-text text of a Note, if its body hashes to `bodySha256` and the core accepts it; otherwise the refusal, and it isn't indexed. */
export function noteSearchRow(body: string, bodySha256: string, config: FugueConfig): Result<string> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(body, "note_search_row", "body"), rt.check(bodySha256, "note_search_row", "body_sha256"));
  return problem ? fail(problem) : rt.call(() => raw.note_search_row(body, bodySha256, c.get()));
}

/**
 * The search page from the matched rows, in rank order: a Post hit is kept
 * only if `index` lists it at that version and its text is in `posts`, a
 * Note hit only if its row in `notes` is published, hashes to its stored
 * `body_sha256` (the one it was indexed at) and passes the core's checks.
 * Without an index (undefined), only Note hits can come back and `posts`
 * must be empty. A Post text the index doesn't list is refused.
 */
export function searchPage(
  hits: readonly SearchHitWire[],
  index: PostIndex | undefined,
  posts: readonly PostText[],
  notes: readonly NoteRow[],
  config: FugueConfig,
): Result<SearchAnswer> {
  const c = stateOf(configs, config);
  const i = index === undefined ? undefined : stateOf(indexes, index);
  if (c === undefined || (index !== undefined && i === undefined)) return fail(MALFORMED);
  const h = list(hits, "search_page", "hits");
  if (!h.ok) return h;
  const hJson = wire(h.value, "search_page", "hits");
  if (!hJson.ok) return hJson;
  const text = hJson.value;
  const texts = pageTexts(i, posts, notes);
  if (!texts.ok) return texts;
  const t = texts.value;
  const r = rt.call<SearchAnswer>(() => raw.search_page(text, t, c.get()));
  free(t);
  return r;
}

// ------------------------------------------------------- readers' words

/**
 * Checks the Response `text` to the Post listed under `slug`, from the
 * sender the call names, confirmed as `confirmation` says, and gives the
 * keys its rows are stored under.
 */
export function acceptResponse(
  index: PostIndex,
  slug: string,
  postText: string,
  text: string,
  senderWire: SenderWire,
  confirmation: Confirmation,
  keys: FugueKeys,
  config: FugueConfig,
): Result<AcceptedResponse> {
  const i = stateOf(indexes, index);
  const k = stateOf(keySets, keys);
  const c = stateOf(configs, config);
  if (i === undefined || k === undefined || c === undefined || senderWire === null || typeof senderWire !== "object") return fail(MALFORMED);
  const call = wire({ sender: senderWire, confirmation }, "accept_response", "call");
  if (!call.ok) return call;
  const problem = firstProblem(
    rt.check(slug, "accept_response", "slug"),
    rt.check(postText, "accept_response", "post_text"),
    rt.check(text, "accept_response", "text"),
  );
  if (problem) return fail(problem);
  const callText = call.value;
  return rt.call(() => raw.accept_response(i.get(), slug, postText, text, callText, k.get(), c.get()));
}

/** Whether the sender may send another Response, from the counts. */
export function responseLimits(senderWire: SenderWire, counts: CountsWire, storedToday: number, config: FugueConfig): Result<LimitAnswer> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(storedToday)) return fail(MALFORMED);
  const s = wire(senderWire, "response_limits", "sender_wire");
  if (!s.ok) return s;
  const n = wire(counts, "response_limits", "counts");
  if (!n.ok) return n;
  return rt.call(() => raw.response_limits(s.value, n.value, storedToday, c.get()));
}

/** Whether the sender may react or vote again, from the counts. */
export function tallyLimits(senderWire: SenderWire, hourCount: number, ipHour: number | undefined, config: FugueConfig): Result<LimitAnswer> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(hourCount) || (ipHour !== undefined && !isCount(ipHour))) return fail(MALFORMED);
  const s = wire(senderWire, "tally_limits", "sender_wire");
  if (!s.ok) return s;
  return rt.call(() => raw.tally_limits(s.value, hourCount, ipHour, c.get()));
}

/** The change a Reaction makes, given the sender's stored one. */
export function reactionChange(previous: string | undefined, text: string): Result<ReactionChange> {
  const problem = firstProblem(
    previous === undefined ? undefined : rt.check(previous, "reaction_change", "previous"),
    rt.check(text, "reaction_change", "text"),
  );
  return problem ? fail(problem) : rt.call(() => raw.reaction_change(previous, text));
}

/** The change a Vote on the Post listed under `slug` makes, given the sender's stored one. */
export function voteChange(index: PostIndex, slug: string, postText: string, previous: string | undefined, text: string): Result<VoteChange> {
  const i = stateOf(indexes, index);
  if (i === undefined) return fail(MALFORMED);
  const problem = firstProblem(
    rt.check(slug, "vote_change", "slug"),
    rt.check(postText, "vote_change", "post_text"),
    previous === undefined ? undefined : rt.check(previous, "vote_change", "previous"),
    rt.check(text, "vote_change", "text"),
  );
  return problem ? fail(problem) : rt.call(() => raw.vote_change(i.get(), slug, postText, previous, text));
}

/** The Reaction tallies from the shell's counts. */
export function reactionTallies(counts: TallyCountsWire): Result<ReactionTallies> {
  const n = wire(counts, "reaction_tallies", "counts");
  return n.ok ? rt.call(() => raw.reaction_tallies(n.value)) : n;
}

/** A Poll's tallies, for the Post listed under `slug`, from the shell's counts. */
export function pollTallies(index: PostIndex, slug: string, postText: string, poll: string, counts: TallyCountsWire): Result<PollTallies> {
  const i = stateOf(indexes, index);
  if (i === undefined) return fail(MALFORMED);
  const n = wire(counts, "poll_tallies", "counts");
  if (!n.ok) return n;
  const problem = firstProblem(
    rt.check(slug, "poll_tallies", "slug"),
    rt.check(postText, "poll_tallies", "post_text"),
    rt.check(poll, "poll_tallies", "poll"),
  );
  return problem ? fail(problem) : rt.call(() => raw.poll_tallies(i.get(), slug, postText, poll, n.value));
}

// -------------------------------------------------------------- moderation

type GateState = { readonly facts: string; readonly senderKey: string; readonly config: Live<raw.Config> };
const gates = new WeakMap<object, GateState>();

/**
 * Whether to run the models for the Response whose sender key is
 * `senderKey` (from acceptResponse), from the shell's `facts`, and a
 * single-use `gate` for `moderate` holding the facts it saw.
 */
export function moderationGate(facts: FactsWire, senderKey: string, config: FugueConfig): Result<{ readonly run_models: boolean; readonly gate: ModerationGate }> {
  const c = stateOf(configs, config);
  if (c === undefined) return fail(MALFORMED);
  const f = wire(facts, "moderation_gate", "facts");
  if (!f.ok) return f;
  const problem = rt.check(senderKey, "moderation_gate", "sender_key");
  if (problem) return fail(problem);
  const factsText = f.value;
  const r = rt.call<{ run_models: boolean }>(() => raw.moderation_gate(factsText, senderKey, c.get()));
  if (!r.ok) return r;
  const gate = Object.freeze({}) as ModerationGate;
  gates.set(gate, Object.freeze({ facts: factsText, senderKey, config: c }));
  return ok(Object.freeze({ run_models: r.value.run_models, gate }));
}

/**
 * The one call that gives a Disposition: on the gate's facts, for the
 * Response whose sender key is `senderKey` (the gate's, or GateMismatch),
 * with the models' outputs if they ran. Takes the gate once. An output over
 * its cap is passed as missing, which the core Holds.
 */
export function moderate(gate: ModerationGate, senderKey: string, safety?: string, sorter?: string): Result<Decision> {
  const g = take(gates, gate);
  if (g === undefined) return fail(MALFORMED);
  const problem = rt.check(senderKey, "moderate", "sender_key");
  if (problem) return fail(problem);
  const s = rt.orMissing(safety, "moderate", "safety");
  if (!s.ok) return s;
  const o = rt.orMissing(sorter, "moderate", "sorter");
  if (!o.ok) return o;
  return rt.call(() => raw.moderate(g.facts, g.senderKey, senderKey, s.value, o.value, g.config.get()));
}

/** One flood step from the shell's state and the arrivals in the last hour. */
export function floodStep(state: FloodStateWire, arrivalsInHour: number, config: FugueConfig): Result<FloodStep> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(arrivalsInHour)) return fail(MALFORMED);
  const s = wire(state, "flood_step", "state");
  return s.ok ? rt.call(() => raw.flood_step(s.value, arrivalsInHour, c.get())) : s;
}

/** The sorter's output schema, from Rust, for Workers AI's JSON mode (provisional, FU-223). */
export function sorterSchema(): Result<unknown> {
  return rt.call(() => raw.sorter_schema());
}

// --------------------------------------------------------------- retention

/** Keep or purge one stored Response, on `today` (days since 1970-01-01). */
export function retention(facts: RetentionFactsWire, today: number, config: FugueConfig): Result<Retention> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(today)) return fail(MALFORMED);
  const f = wire(facts, "retention", "facts");
  return f.ok ? rt.call(() => raw.retention(f.value, today, c.get())) : f;
}

/** Whether a duplicate key stored at `storedAt` is past its window at `now`. */
export function duplicateKeyExpired(storedAt: number, now: number, config: FugueConfig): Result<boolean> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(storedAt) || !isCount(now)) return fail(MALFORMED);
  return rt.call(() => raw.duplicate_key_expired(storedAt, now, c.get()));
}

/** Whether a drop counted on `day` is past the drop-count window on `today`. */
export function dropCountExpired(day: number, today: number, config: FugueConfig): Result<boolean> {
  const c = stateOf(configs, config);
  if (c === undefined || !isCount(day) || !isCount(today)) return fail(MALFORMED);
  return rt.call(() => raw.drop_count_expired(day, today, c.get()));
}
