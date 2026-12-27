// The Fugue Motif's argument check: each Tool's arguments, as its input
// schema in manifest.ts describes them. Not an access decision (D-24): the
// claims have already been checked when this runs. Caps come from Rust
// (`limits()`): words or a slug over their cap are invalid arguments, read
// nothing and never reach WASM. A cursor over its cap is passed on: the
// core reads one as missing and starts again.
import { type PageAddress, type PublicSlot, limits } from "@polyphony/fugue";
import { type ParsedArgs, argsObject, utf8Length } from "@polyphony/motif/domain";
import { TOOL_LATEST, TOOL_MY_RESPONSES, TOOL_PAGE, TOOL_REACT, TOOL_READ, TOOL_RESPOND, TOOL_SEARCH, TOOL_SHARED_DRAFT, TOOL_VOTE, TOOL_WITHDRAW } from "./manifest.ts";
import { type OwnerArgs, isOwnerTool, parseOwnerArgs } from "./owner.ts";

export type Args =
  | OwnerArgs
  | { readonly tool: typeof TOOL_LATEST; readonly cursor: string | undefined }
  | { readonly tool: typeof TOOL_SEARCH; readonly words: string }
  | { readonly tool: typeof TOOL_READ; readonly slug: string }
  /** `at`: exactly one of a slug and a Slot (FUG-0014). */
  | { readonly tool: typeof TOOL_PAGE; readonly at: PageAddress }
  /** `slug`: the Post it answers; `response`: the Response document for the core, `\r\n` already `\n` (FU-222). */
  | { readonly tool: typeof TOOL_RESPOND; readonly slug: string; readonly response: string }
  /** `text`: the Reaction document for the core, `{"reaction"}`. */
  | { readonly tool: typeof TOOL_REACT; readonly slug: string; readonly text: string }
  /** `poll`: the Poll, for the sender's earlier Vote; `text`: the Vote document for the core, `{"poll", "choice"}`. */
  | { readonly tool: typeof TOOL_VOTE; readonly slug: string; readonly poll: string; readonly text: string }
  /** `secret`: any text. One without a secret's form opens nothing, and is answered as a wrong one. */
  | { readonly tool: typeof TOOL_SHARED_DRAFT; readonly secret: string }
  | { readonly tool: typeof TOOL_MY_RESPONSES }
  /** `reference`: one of the sender's Responses, as fugue.my_responses gave it. */
  | { readonly tool: typeof TOOL_WITHDRAW; readonly reference: string };

/**
 * The Slots fugue.page takes: the core's closed list (fugue-core `Slot`,
 * the generated `Slot` type). A word outside it reads nothing; the core
 * refuses it again.
 */
const SLOTS: readonly string[] = ["home"] satisfies readonly PublicSlot[];

/**
 * A Page slug in fugue-core's form (`ids.rs` `is_slug`): 1 to 64 lower-case
 * ASCII letters and digits in parts joined by single `-`. fugue.page answers
 * any other slug `invalid_arguments` before it reads anything, so a wrong
 * form never reaches the binding (which would refuse it as a wire shape) and
 * the answer doesn't depend on whether a Page was ever published. The
 * length is the binding's byte cap, checked first (all ASCII, so bytes are
 * characters).
 */
const PAGE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A Response reference's most bytes: `crypto.randomUUID()`'s 36 characters, the binding's `my_responses` row cap. */
const REFERENCE_BYTES = 36;

/** A well-formed string of at most `max` UTF-8 bytes. */
function fits(v: unknown, max: number | undefined): v is string {
  return typeof v === "string" && v.isWellFormed() && max !== undefined && utf8Length(v) <= max;
}

/** Exactly the members `allowed`, every one in `required` among them. */
function members(args: Readonly<Record<string, unknown>>, allowed: readonly string[], required: readonly string[]): boolean {
  const keys = Object.keys(args);
  return keys.every((k) => allowed.includes(k)) && required.every((k) => Object.hasOwn(args, k));
}

/** The arguments of `tool`, or invalid_arguments: unknown keys, wrong types and over-cap values are refused. */
export function parseArgs(tool: string, argsJson: string): ParsedArgs<Args> {
  if (isOwnerTool(tool)) return parseOwnerArgs(tool, argsJson, limits().bytes.public_post?.slug);
  const args = argsObject(argsJson);
  if (args === undefined) return { ok: false };
  const caps = limits().bytes;
  switch (tool) {
    case TOOL_LATEST: {
      if (!members(args, ["cursor"], [])) return { ok: false };
      const cursor = args["cursor"];
      if (cursor === undefined) return { ok: true, value: { tool, cursor: undefined } };
      return typeof cursor === "string" && cursor.isWellFormed() ? { ok: true, value: { tool, cursor } } : { ok: false };
    }
    case TOOL_SEARCH: {
      const words = args["words"];
      return members(args, ["words"], ["words"]) && fits(words, caps.search_words?.words) ? { ok: true, value: { tool, words } } : { ok: false };
    }
    case TOOL_READ: {
      const slug = args["slug"];
      return members(args, ["slug"], ["slug"]) && fits(slug, caps.public_post?.slug) ? { ok: true, value: { tool, slug } } : { ok: false };
    }
    case TOOL_PAGE: {
      if (!members(args, ["slug", "slot"], [])) return { ok: false };
      const { slug, slot } = args;
      if (slug !== undefined && slot === undefined) return fits(slug, caps.public_page?.slug) && PAGE_SLUG_RE.test(slug) ? { ok: true, value: { tool, at: { slug } } } : { ok: false };
      if (slot !== undefined && slug === undefined) return typeof slot === "string" && SLOTS.includes(slot) ? { ok: true, value: { tool, at: { slot } } } : { ok: false };
      return { ok: false };
    }
    case TOOL_SHARED_DRAFT: {
      const secret = args["secret"];
      return members(args, ["secret"], ["secret"]) && typeof secret === "string" ? { ok: true, value: { tool, secret } } : { ok: false };
    }
    case TOOL_RESPOND:
      return respondArgs(args, caps.accept_response?.slug, caps.accept_response?.text);
    case TOOL_REACT: {
      // reaction_change takes no Post, so the slug's cap is vote_change's (the same Post slug cap).
      const { post, reaction } = args;
      if (!members(args, ["post", "reaction"], ["post", "reaction"]) || !fits(post, caps.vote_change?.slug)) return { ok: false };
      const text = typeof reaction === "string" ? JSON.stringify({ reaction }) : undefined;
      return fits(text, caps.reaction_change?.text) ? { ok: true, value: { tool, slug: post, text } } : { ok: false };
    }
    case TOOL_VOTE: {
      const { post, poll, choice } = args;
      if (!members(args, ["post", "poll", "choice"], ["post", "poll", "choice"]) || !fits(post, caps.vote_change?.slug)) return { ok: false };
      if (!fits(poll, caps.poll_tallies?.poll) || typeof choice !== "string") return { ok: false };
      const text = JSON.stringify({ poll, choice });
      return fits(text, caps.vote_change?.text) ? { ok: true, value: { tool, slug: post, poll, text } } : { ok: false };
    }
    case TOOL_MY_RESPONSES:
      return members(args, [], []) ? { ok: true, value: { tool } } : { ok: false };
    case TOOL_WITHDRAW: {
      const reference = args["reference"];
      return members(args, ["reference"], ["reference"]) && fits(reference, REFERENCE_BYTES) ? { ok: true, value: { tool, reference } } : { ok: false };
    }
    default:
      return { ok: false };
  }
}

const RESPOND_MEMBERS = ["post", "kind", "text", "prompt", "display_name", "feature_consent"];

/**
 * fugue.respond's arguments: exactly the Response's own members, so no
 * Subject, sender or reference can be named. The core checks every value;
 * this only refuses wrong types and anything over the core's caps, and
 * turns each `\r\n` in the text into `\n` (FU-222), since the core refuses `\r`.
 */
function respondArgs(args: Readonly<Record<string, unknown>>, slugCap: number | undefined, responseCap: number | undefined): ParsedArgs<Args> {
  if (!members(args, RESPOND_MEMBERS, ["post", "kind", "text", "feature_consent"])) return { ok: false };
  const { post, kind, text, prompt, display_name: name, feature_consent: consent } = args;
  if (!fits(post, slugCap) || !fits(kind, responseCap) || !fits(text, responseCap) || typeof consent !== "boolean") return { ok: false };
  if ((prompt !== undefined && !fits(prompt, responseCap)) || (name !== undefined && !fits(name, responseCap))) return { ok: false };
  const response = JSON.stringify({ post, kind, text: text.replaceAll("\r\n", "\n"), prompt, display_name: name, feature_consent: consent });
  return fits(response, responseCap) ? { ok: true, value: { tool: TOOL_RESPOND, slug: post, response } } : { ok: false };
}
