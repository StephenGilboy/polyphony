// The Owner's draft Tools (FUG-0004 PR 2, D-376), pure: the arguments, the
// Owner check's answer, the run's credential from the signing key's text,
// and every answer. Following Tonic's Owner Tools (D-351): a refused draft
// is an ok answer naming paths and rules, never a value, since Cadence
// shows a client only a fixed text for a Tool error. Every check on a
// draft is fugue-core's (checkDraft, postDiff, isOwner); the shell only
// reads and writes D1 and R2.
import type { AnyToolResult } from "@polyphony/counterpoint";
import type { BindingError, CheckedDraft, PageDiff, PostDiff, PushToFeed, Result, SlotWord } from "@polyphony/fugue";
import { type ArgBytes, type CallAnswer, MAX_ARGS_BYTES, type ParsedArgs, refusedFor, utf8Length } from "@polyphony/motif/domain";
import type { DraftLink } from "./draft-link.ts";
import {
  OWNER_TOOLS,
  TOOL_DISCARD_DRAFT,
  TOOL_DISCARD_PAGE_DRAFT,
  TOOL_DRAFT_LINK,
  TOOL_DRAFT_PAGE,
  TOOL_PAGES,
  TOOL_PUBLISH_PAGE,
  TOOL_SHOW_PAGE_DRAFT,
  TOOL_UNPUBLISH_PAGE,
  TOOL_DRAFTS,
  TOOL_DRAFT_POST,
  TOOL_POSTS,
  TOOL_POST_VERSIONS,
  TOOL_PUBLISH_POST,
  TOOL_RESTORE_VERSION,
  TOOL_SHOW_DRAFT,
  TOOL_UNPUBLISH_POST,
  TOOL_WITHDRAW_VERSION,
} from "./manifest.ts";
import { INTERNAL, UNAVAILABLE, okAnswer, reasonOf } from "./tools.ts";

/**
 * 64 KiB of UTF-8, and 256 KiB for the two Tools that carry a whole document:
 * Cadence's own request cap, so nothing larger can reach Fugue.
 */
export const ARG_BYTES: ArgBytes = { every: MAX_ARGS_BYTES, tools: { [TOOL_DRAFT_POST]: 256 * 1024, [TOOL_DRAFT_PAGE]: 256 * 1024 } };

export function isOwnerTool(tool: unknown): boolean {
  return typeof tool === "string" && OWNER_TOOLS.includes(tool);
}

export type OwnerArgs =
  /** `text`: the Post document, serialised once for the core (never parsed here). */
  | { readonly tool: typeof TOOL_DRAFT_POST; readonly text: string }
  | { readonly tool: typeof TOOL_DRAFTS | typeof TOOL_POSTS | typeof TOOL_PAGES }
  | { readonly tool: typeof TOOL_SHOW_DRAFT | typeof TOOL_DISCARD_DRAFT | typeof TOOL_POST_VERSIONS; readonly slug: string }
  /** `kind`: a Post and a Page can have one slug, each with its own draft. */
  | { readonly tool: typeof TOOL_DRAFT_LINK; readonly slug: string; readonly kind: "post" | "page" }
  | { readonly tool: typeof TOOL_PUBLISH_POST; readonly slug: string; readonly version: string; readonly replaces: number; readonly push: PushToFeed }
  | { readonly tool: typeof TOOL_UNPUBLISH_POST; readonly slug: string; readonly replaces: number }
  | { readonly tool: typeof TOOL_RESTORE_VERSION | typeof TOOL_WITHDRAW_VERSION; readonly slug: string; readonly version: string }
  /** `text`: the Page document, serialised once for the core (never parsed here), as fugue.draft_post's. */
  | { readonly tool: typeof TOOL_DRAFT_PAGE; readonly text: string }
  | { readonly tool: typeof TOOL_DISCARD_PAGE_DRAFT; readonly slug: string }
  /** `slot`: undefined keeps the Page's Slot (no argument). */
  | { readonly tool: typeof TOOL_SHOW_PAGE_DRAFT; readonly slug: string; readonly slot: SlotWord | undefined }
  | { readonly tool: typeof TOOL_PUBLISH_PAGE; readonly slug: string; readonly version: string; readonly replaces: number; readonly slot: SlotWord | undefined }
  | { readonly tool: typeof TOOL_UNPUBLISH_PAGE; readonly slug: string; readonly replaces: number };

function plainObject(v: unknown): v is Readonly<Record<string, unknown>> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A version's shape: 64 lowercase hex characters (the core checks it is the right one). */
const VERSION_ARG = /^[0-9a-f]{64}$/;

/** Exactly the members `names`, with every one in `optional` allowed to be missing. */
function within(args: Readonly<Record<string, unknown>>, names: readonly string[], optional: readonly string[] = []): boolean {
  const keys = Object.keys(args);
  return keys.every((k) => names.includes(k)) && names.every((n) => optional.includes(n) || Object.hasOwn(args, n));
}

/** Exactly the members `names`. */
function only(args: Readonly<Record<string, unknown>>, names: readonly string[]): boolean {
  const keys = Object.keys(args);
  return keys.length === names.length && names.every((n) => Object.hasOwn(args, n));
}

/**
 * An Owner Tool's arguments, or not ok. `argsJson` is within the Tool's
 * bound already. A draft's `post` must be a JSON object; it reaches the core
 * as text, which checks everything else. A slug over `slugCap` bytes reads
 * nothing.
 */
export function parseOwnerArgs(tool: string, argsJson: string, slugCap: number | undefined): ParsedArgs<OwnerArgs> {
  if (!argsJson.isWellFormed()) return { ok: false };
  let args: unknown;
  try {
    args = JSON.parse(argsJson);
  } catch {
    return { ok: false };
  }
  if (!plainObject(args) || Object.hasOwn(args, "__proto__")) return { ok: false };
  switch (tool) {
    case TOOL_DRAFT_POST: {
      // Re-serialising collapses duplicate keys before the core's
      // duplicate_key rule could see them. Harmless: Cadence parsed the
      // arguments already, and the answer's diff shows what was stored.
      const post = args["post"];
      if (!only(args, ["post"]) || !plainObject(post)) return { ok: false };
      return { ok: true, value: { tool, text: JSON.stringify(post) } };
    }
    case TOOL_DRAFTS:
    case TOOL_POSTS:
    case TOOL_PAGES:
      return only(args, []) ? { ok: true, value: { tool } } : { ok: false };
    case TOOL_SHOW_DRAFT:
    case TOOL_DISCARD_DRAFT:
    case TOOL_POST_VERSIONS: {
      const slug = args["slug"];
      return only(args, ["slug"]) && slugFits(slug, slugCap) ? { ok: true, value: { tool, slug } } : { ok: false };
    }
    case TOOL_DRAFT_LINK: {
      const { slug, kind } = args;
      if (!only(args, ["slug", "kind"]) || !slugFits(slug, slugCap) || (kind !== "post" && kind !== "page")) return { ok: false };
      return { ok: true, value: { tool, slug, kind } };
    }
    case TOOL_PUBLISH_POST: {
      const { slug, version, replaces, push_to_feed: push } = args;
      if (!within(args, ["slug", "version", "replaces", "push_to_feed"], ["push_to_feed"])) return { ok: false };
      if (!slugFits(slug, slugCap) || !isVersion(version) || !isGeneration(replaces)) return { ok: false };
      if (push !== undefined && typeof push !== "boolean") return { ok: false };
      return { ok: true, value: { tool, slug, version, replaces, push: push === undefined ? "use_default" : push ? "push" : "dont_push" } };
    }
    case TOOL_UNPUBLISH_POST: {
      const { slug, replaces } = args;
      return only(args, ["slug", "replaces"]) && slugFits(slug, slugCap) && isGeneration(replaces) ? { ok: true, value: { tool, slug, replaces } } : { ok: false };
    }
    case TOOL_RESTORE_VERSION:
    case TOOL_WITHDRAW_VERSION: {
      const { slug, version } = args;
      return only(args, ["slug", "version"]) && slugFits(slug, slugCap) && isVersion(version) ? { ok: true, value: { tool, slug, version } } : { ok: false };
    }
    case TOOL_DRAFT_PAGE: {
      const page = args["page"];
      if (!only(args, ["page"]) || !plainObject(page)) return { ok: false };
      return { ok: true, value: { tool, text: JSON.stringify(page) } };
    }
    case TOOL_DISCARD_PAGE_DRAFT: {
      const slug = args["slug"];
      return only(args, ["slug"]) && slugFits(slug, slugCap) ? { ok: true, value: { tool, slug } } : { ok: false };
    }
    case TOOL_SHOW_PAGE_DRAFT: {
      const { slug, slot } = args;
      if (!within(args, ["slug", "slot"], ["slot"]) || !slugFits(slug, slugCap) || !isSlotWord(slot)) return { ok: false };
      return { ok: true, value: { tool, slug, slot } };
    }
    case TOOL_PUBLISH_PAGE: {
      const { slug, version, replaces, slot } = args;
      if (!within(args, ["slug", "version", "replaces", "slot"], ["slot"])) return { ok: false };
      if (!slugFits(slug, slugCap) || !isVersion(version) || !isGeneration(replaces) || !isSlotWord(slot)) return { ok: false };
      return { ok: true, value: { tool, slug, version, replaces, slot } };
    }
    case TOOL_UNPUBLISH_PAGE: {
      const { slug, replaces } = args;
      return only(args, ["slug", "replaces"]) && slugFits(slug, slugCap) && isGeneration(replaces) ? { ok: true, value: { tool, slug, replaces } } : { ok: false };
    }
    default:
      return { ok: false };
  }
}

/** A Slot argument: absent, or exactly one of the words fugue-core reads (`home`, `none`); anything else reads nothing. */
function isSlotWord(slot: unknown): slot is SlotWord | undefined {
  return slot === undefined || slot === "home" || slot === "none";
}

function slugFits(slug: unknown, slugCap: number | undefined): slug is string {
  return typeof slug === "string" && slug.isWellFormed() && slugCap !== undefined && utf8Length(slug) <= slugCap;
}

function isVersion(v: unknown): v is string {
  return typeof v === "string" && VERSION_ARG.test(v);
}

/** The generation the Owner read: a whole number from 0 (none) that JavaScript holds exactly. */
function isGeneration(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

/**
 * The Owner check's answer as a refusal, or null to go on: claims for any
 * Subject but the configured Owner are refused with the same fixed
 * "refused" as every other refusal, whatever Scopes they carry.
 */
export function ownerRefusal(isOwner: Result<boolean>): CallAnswer | null {
  if (isOwner.ok && isOwner.value) return null;
  return refusedFor(isOwner.ok ? "not-owner" : `owner-check:${reasonOf(isOwner.error)}`);
}

/**
 * The run's own credential for the draft check: the `d` member of the
 * index signing key's private JWK, as text, never imported. Missing,
 * unparseable or without a string `d`: "" (none), so the other nets still
 * run. Publishing (PR 3) imports and checks the key itself.
 */
export function ownCredentialOf(signingKeyText: string | undefined): string {
  if (signingKeyText === undefined) return "";
  try {
    const jwk: unknown = JSON.parse(signingKeyText);
    const d = plainObject(jwk) ? jwk["d"] : undefined;
    return typeof d === "string" && /^[A-Za-z0-9_-]{43}$/.test(d) ? d : "";
  } catch {
    return "";
  }
}

export type Finding = { readonly path: string; readonly rule: string };

/** The findings of the core's refusal: path and rule, nothing else. */
export function findingsOf(error: BindingError): Finding[] | undefined {
  return error.type === "Refused" ? error.detail.problems.map((p) => ({ path: p.path, rule: p.rule })) : undefined;
}

/** What a draft Tool answered, with a fixed reason for the log. */
export type OwnerAnswer = { readonly result: AnyToolResult; readonly reason: string | null };

const NOT_FOUND_ANSWER = okAnswer({ done: false, refusal: "not_found" });

/**
 * A draft held against what is published: its diff, or null with the reason,
 * for the log. For a Post also whether the lists will show it once this
 * draft is published, null when the index can't be read (FUG-0017); a Page
 * has no such member.
 */
export type Against = { readonly diff: PostDiff | PageDiff | null; readonly reason: string | null; readonly discoverable?: boolean | null };

/** `against` as an answer holds it: `served_unavailable` when the published version couldn't be read to diff against. */
function shown({ diff, discoverable }: Against): Record<string, unknown> {
  return { diff, ...(diff === null && { served_unavailable: true }), ...(discoverable !== undefined && { discoverable }) };
}

/** fugue.draft_post: stored, with what `shown` gives and a link to read it, where drafts can be read (FUG-0019). */
export function draftAnswer(draft: CheckedDraft, against: Against, link: DraftLink | undefined): OwnerAnswer {
  return { result: okAnswer({ stored: true, slug: draft.slug, version: draft.version, ...shown(against), ...(link && { link }) }), reason: against.reason };
}

/** fugue.draft_link: the new link, and the version it opens. */
export function linkAnswer(slug: string, version: string, link: DraftLink): OwnerAnswer {
  return { result: okAnswer({ done: true, slug, version, link }), reason: null };
}

/** fugue.draft_link on a site where drafts can't be read: said plainly, whatever the slug, so no agent makes a link up. */
export function linksOffAnswer(): OwnerAnswer {
  return { result: okAnswer({ done: false, refusal: "draft_links_off" }), reason: "draft_links_off" };
}

/** fugue.draft_post refused by the core: its findings when it refused the draft, else internal. Nothing is stored either way. */
export function refusedDraftAnswer(error: BindingError): OwnerAnswer {
  const findings = findingsOf(error);
  if (findings === undefined) return { result: INTERNAL, reason: reasonOf(error) };
  return { result: okAnswer({ stored: false, findings }), reason: reasonOf(error) };
}

/** What a listed draft's slug and version may look like; the core checks the text itself on show and publish. */
const SLUG_SHAPE = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_SHAPE = /^[0-9a-f]{64}$/;

export type DraftRow = { readonly slug: string; readonly version: string; readonly updated_at: number };

/**
 * Draft rows as they may be listed. A row planted in D1 could put any text
 * in front of the Owner's agent: only a slug's shape and a version's shape
 * are ever listed.
 */
export function listedDrafts(rows: readonly DraftRow[]): DraftRow[] {
  return rows
    .filter((r) => SLUG_SHAPE.test(r.slug) && VERSION_SHAPE.test(r.version) && Number.isSafeInteger(r.updated_at))
    .map((r) => ({ slug: r.slug, version: r.version, updated_at: r.updated_at }));
}

/**
 * fugue.drafts: the stored drafts' slugs, versions and times, by slug;
 * `more` when there are more than listed. Versions are as stored:
 * fugue.show_draft and publishing check the text again.
 */
export function draftsAnswer(rows: readonly DraftRow[], more: boolean): OwnerAnswer {
  const drafts = listedDrafts(rows);
  return { result: okAnswer(more ? { drafts, more: true } : { drafts }), reason: null };
}

/** fugue.show_draft: the draft checked again, with what `shown` gives. */
export function showDraftAnswer(draft: CheckedDraft, against: Against): OwnerAnswer {
  return { result: okAnswer({ slug: draft.slug, version: draft.version, ...shown(against) }), reason: against.reason };
}

/** A slug with no draft. */
export function notFoundAnswer(): OwnerAnswer {
  return { result: NOT_FOUND_ANSWER, reason: "no-draft" };
}

/** fugue.discard_draft: deleted. */
export function discardedAnswer(): OwnerAnswer {
  return { result: okAnswer({ done: true }), reason: null };
}

/**
 * A stored draft the core no longer accepts (planted in D1, changed, or
 * the rules moved), or a published Post that can't be read for the diff:
 * unavailable, never echoed.
 */
export function unavailableAnswer(reason: string): OwnerAnswer {
  return { result: UNAVAILABLE, reason };
}
