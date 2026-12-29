// The Fugue Motif's Tool manifest (FUG-0003, FUG-0004, FUG-0005): three
// reading Tools, each needing only `fugue:read`; the readers' Tools, needing
// `fugue:respond`; and the Owner's draft Tools, needing `fugue:write` or
// `fugue:read_private` (Private Scopes, granted only on an Owner Grant); and
// the one a draft link's page calls, needing `fugue:preview`, which nobody
// can be granted (FUG-0019). Each input schema refuses any other member. The
// Contract version is a parameter, so the domain needs no WASM value.
import { type ToolAnnotations, type ToolManifest, pageScopes, publicScopes } from "@polyphony/counterpoint";

export const MOTIF = "fugue";

export const TOOL_LATEST = "fugue.latest";
export const TOOL_SEARCH = "fugue.search";
export const TOOL_READ = "fugue.read";
export const TOOL_PAGE = "fugue.page";
export const TOOL_DRAFT_POST = "fugue.draft_post";
export const TOOL_DRAFTS = "fugue.drafts";
export const TOOL_SHOW_DRAFT = "fugue.show_draft";
export const TOOL_DISCARD_DRAFT = "fugue.discard_draft";
export const TOOL_DRAFT_LINK = "fugue.draft_link";
export const TOOL_SHARED_DRAFT = "fugue.shared_draft";
export const TOOL_PUBLISH_POST = "fugue.publish_post";
export const TOOL_UNPUBLISH_POST = "fugue.unpublish_post";
export const TOOL_RESTORE_VERSION = "fugue.restore_version";
export const TOOL_POST_VERSIONS = "fugue.post_versions";
export const TOOL_POSTS = "fugue.posts";
export const TOOL_WITHDRAW_VERSION = "fugue.withdraw_version";
export const TOOL_DRAFT_PAGE = "fugue.draft_page";
export const TOOL_SHOW_PAGE_DRAFT = "fugue.show_page_draft";
export const TOOL_DISCARD_PAGE_DRAFT = "fugue.discard_page_draft";
export const TOOL_PUBLISH_PAGE = "fugue.publish_page";
export const TOOL_UNPUBLISH_PAGE = "fugue.unpublish_page";
export const TOOL_PAGES = "fugue.pages";
export const TOOL_RESPOND = "fugue.respond";
export const TOOL_REACT = "fugue.react";
export const TOOL_VOTE = "fugue.vote";
export const TOOL_MY_RESPONSES = "fugue.my_responses";
export const TOOL_WITHDRAW = "fugue.withdraw";


const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITES: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const SENDS: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const DESTROYS: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const SLUG = { type: "string", description: "The Post's slug." };
const VERSION = { type: "string", description: "A Post version: the SHA-256 of its text, as drafts, show_draft and post_versions give it." };
const REPLACES = {
  type: "integer",
  minimum: 0,
  description: "The generation of the index you read (from fugue.posts or the last publish's answer, or 0 if nothing was ever published). Refused as replaces_stale if anything was published since.",
};

const PAGE_SLUG = { type: "string", description: "The Page's slug." };
const PAGE_VERSION = { type: "string", description: "A Page version: the SHA-256 of its text, as draft_page, show_page_draft and pages give it." };
const PAGE_REPLACES = {
  type: "integer",
  minimum: 0,
  description: "The generation of the Page index you read (from fugue.pages or the last Page publish's answer, or 0 if no Page was ever published). Refused as replaces_stale if a Page was published since.",
};
const SLOT = {
  type: "string",
  enum: ["home", "none"],
  description: "home: this Page fills the home page, taking it from any Page that held it. none: it holds no Slot. Leave it out to keep the Slot it holds now.",
};

/** What each Tool that stores a draft tells the agent to do with its link (FUG-0019). "If": a site may have none yet. */
const GIVE_LINK = " If the answer holds a link, give it to the Owner to read the draft before you ask to publish. Never write one yourself.";
/** The same, where a draft is published. */
const LINK_FIRST = " If you have a link to the draft, give it to the Owner first, so they can read it before they answer.";
/** The same for a Page that is public now: an address in the app's question can't be clicked. "If": a site may have none. */
const PAGE_FIRST =
  " Before you call this, look the Page up in fugue.pages. If it has a url there, first write the Owner a message with that whole url in it, so they can click it and read the page before they answer. Saying that there is a link isn't enough: the address in the app's question can't be clicked. Never write one yourself.";
/** What a Post draft's answers say about the lists (FUG-0017). */
const SAYS_DISCOVERABLE = " discoverable says whether the blog's lists, feeds and search will show the Post once this draft is published; null: that can't be told now.";
/** Posts have no page of their own until FUG-0010 opens them (FU-1077). */
const NO_POST_PAGE = " Posts have no page on the site yet, so tell the Owner the Post's title, and never write an address for it.";

export function fugueManifest(contract: string): ToolManifest {
  return {
    motif: MOTIF,
    contract,
    tools: [
      {
        name: TOOL_LATEST,
        description:
          "The newest published Posts and Notes, newest first, with a cursor. Pass the cursor next time to get only what is new since; without one, the newest page.",
        input_schema: {
          type: "object",
          properties: { cursor: { type: "string", description: "The cursor from the last answer, to get only newer items." } },
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
      {
        name: TOOL_SEARCH,
        description: "Published Posts and Notes that contain the given words, best match first. Each word is matched as written; nothing in it is an operator.",
        input_schema: {
          type: "object",
          properties: { words: { type: "string", description: "The words to look for." } },
          required: ["words"],
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
      {
        name: TOOL_READ,
        description: "One published Post, by its slug: its Blocks, its Poll and Reaction tallies, its featured Responses, and how to answer it.",
        input_schema: {
          type: "object",
          properties: { slug: { type: "string", description: "The Post's slug, as fugue.latest or fugue.search gave it." } },
          required: ["slug"],
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
      {
        name: TOOL_PAGE,
        description:
          "One of the site's published Pages: by its slug, or by the Slot it fills (home is the home page). Give exactly one of slug and slot. Its title, Blocks and Panels, in order.",
        input_schema: {
          type: "object",
          properties: {
            slug: { type: "string", description: "The Page's slug, as its address /pages/<slug> shows it." },
            slot: { type: "string", enum: ["home"], description: "The Slot whose Page you want: home." },
          },
          additionalProperties: false,
        },
        required_scope: "fugue:read",
      },
      {
        name: TOOL_RESPOND,
        description:
          "Sends your Response to a Post: a thought, a question, a correction or your own experience, in plain words. It is private: only the Owner reads it, after moderation. It is featured on the Post only if you consent and the Owner picks it. The answer is the same fixed acknowledgement however it is judged; fugue.my_responses lists what you sent.",
        input_schema: {
          type: "object",
          properties: {
            post: { type: "string", description: "The Post's slug, as fugue.read gave it." },
            kind: { type: "string", enum: ["thought", "question", "correction", "experience"], description: "What the Response is." },
            text: { type: "string", description: "The Response, in plain words." },
            prompt: { type: "string", description: "The id of the Post's Prompt this answers, if any." },
            display_name: { type: "string", description: "A name to show if the Response is featured. Leave it out to stay anonymous." },
            feature_consent: { type: "boolean", description: "Whether the Owner may feature this Response on the Post." },
          },
          required: ["post", "kind", "text", "feature_consent"],
          additionalProperties: false,
        },
        required_scope: "fugue:respond",
        annotations: SENDS,
      },
      {
        name: TOOL_REACT,
        description:
          "Sets your one Reaction to a Post: useful, more_please or disagree. Sending another replaces it. Answers the Post's Reaction counts, verified readers and web visitors apart.",
        input_schema: {
          type: "object",
          properties: {
            post: { type: "string", description: "The Post's slug, as fugue.read gave it." },
            reaction: { type: "string", enum: ["useful", "more_please", "disagree"], description: "Your Reaction." },
          },
          required: ["post", "reaction"],
          additionalProperties: false,
        },
        required_scope: "fugue:respond",
        annotations: WRITES,
      },
      {
        name: TOOL_VOTE,
        description:
          "Sets your one Vote in one of a Post's Polls. Voting again in the same Poll replaces it. Answers that Poll's counts, verified readers and web visitors apart.",
        input_schema: {
          type: "object",
          properties: {
            post: { type: "string", description: "The Post's slug, as fugue.read gave it." },
            poll: { type: "string", description: "The Poll's id, as fugue.read gave it." },
            choice: { type: "string", description: "The choice's id, as fugue.read gave it." },
          },
          required: ["post", "poll", "choice"],
          additionalProperties: false,
        },
        required_scope: "fugue:respond",
        annotations: WRITES,
      },
      {
        name: TOOL_MY_RESPONSES,
        description:
          "Lists the Responses you sent recently, newest first: each one's reference, Post, sent time and whether it is received or seen by the Owner. Nothing about how a Response was judged is shown. An empty list if there is nothing to show.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "fugue:respond",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_WITHDRAW,
        description:
          "Withdraws one of your Responses by its reference, as fugue.my_responses gave it: it is unfeatured if featured and deleted. The answer is the same fixed text whatever the reference named. Withdrawing does not give back a send toward your limits.",
        input_schema: {
          type: "object",
          properties: { reference: { type: "string", description: "The Response's reference, as fugue.my_responses gave it." } },
          required: ["reference"],
          additionalProperties: false,
        },
        required_scope: "fugue:respond",
        annotations: DESTROYS,
      },
      {
        name: TOOL_DRAFT_POST,
        description:
          "Owner only. Stores a Post document as its slug's draft (replacing any earlier draft) once every check passes, and answers its version, whether it is new, a revision or the same as published, and what it changes. A refused draft lists each finding by path and rule and stores nothing. Nothing is published." + SAYS_DISCOVERABLE + GIVE_LINK,
        input_schema: {
          type: "object",
          properties: {
            post: {
              type: "object",
              description: "The Post document: slug, title, summary, tags, published, updated, revision and blocks.",
            },
          },
          required: ["post"],
          additionalProperties: false,
        },
        required_scope: "fugue:write",
        annotations: WRITES,
      },
      {
        name: TOOL_DRAFTS,
        description: "Owner only. The stored drafts: each slug, version and when it was stored.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "fugue:read_private",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_SHOW_DRAFT,
        description: "Owner only. One draft, checked again: its version and what it changes against the published Post." + SAYS_DISCOVERABLE,
        input_schema: { type: "object", properties: { slug: SLUG }, required: ["slug"], additionalProperties: false },
        required_scope: "fugue:read_private",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_DISCARD_DRAFT,
        description: "Owner only. Deletes a slug's draft. The published Post is untouched.",
        input_schema: { type: "object", properties: { slug: SLUG }, required: ["slug"], additionalProperties: false },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_DRAFT_LINK,
        description:
          "Owner only. Makes a new link that opens one stored draft, for the Owner to read it in a browser before you ask to publish. It works for a day and only while the draft stays as it is. A draft has five links at most, and a new one ends the oldest. Anyone who has the link can read the draft, so give it only to the Owner, exactly as answered, and never write one yourself. draft_links_off: this site has no draft links yet, so tell the Owner that there is none.",
        input_schema: {
          type: "object",
          properties: {
            slug: { type: "string", description: "The draft's slug." },
            kind: { type: "string", enum: ["post", "page"], description: "Whether it is a Post's draft or a Page's." },
          },
          required: ["slug", "kind"],
          additionalProperties: false,
        },
        required_scope: "fugue:write",
        annotations: SENDS,
      },
      {
        name: TOOL_SHARED_DRAFT,
        description:
          "For the site's own draft page. The stored draft that a draft link opens, by the link's secret: its document, whether it is a Post's or a Page's, whether it is new, and its draft code. changed: the draft is no longer the one the link was made for. not_found: anything else.",
        input_schema: {
          type: "object",
          properties: { secret: { type: "string", description: "The secret at the end of the link." } },
          required: ["secret"],
          additionalProperties: false,
        },
        required_scope: "fugue:preview",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_PUBLISH_POST,
        description:
          "Owner only. Publishes the slug's draft: the version you name must be that draft's (from draft_post or show_draft, after reading its diff). Every check runs again on the stored text, then the app asks the Owner to confirm, and only on a yes Fugue signs the new index. Publishing the listed version again changes nothing." + LINK_FIRST,
        input_schema: {
          type: "object",
          properties: {
            slug: SLUG,
            version: VERSION,
            replaces: REPLACES,
            push_to_feed: { type: "boolean", description: "Whether a revision re-enters the Feed; without it, the Owner config's default." },
          },
          required: ["slug", "version", "replaces"],
          additionalProperties: false,
        },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_UNPUBLISH_POST,
        description: "Owner only. Takes a Post off the list; it keeps its place in the Feed's history, and its versions stay stored. The app asks the Owner to confirm first." + NO_POST_PAGE,
        input_schema: { type: "object", properties: { slug: SLUG, replaces: REPLACES }, required: ["slug", "replaces"], additionalProperties: false },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_RESTORE_VERSION,
        description:
          "Owner only. Makes a new draft from a stored earlier version, at the next revision with updated set to now, and answers it like draft_post. Nothing is published until you publish that draft." + GIVE_LINK,
        input_schema: { type: "object", properties: { slug: SLUG, version: VERSION }, required: ["slug", "version"], additionalProperties: false },
        required_scope: "fugue:write",
        annotations: WRITES,
      },
      {
        name: TOOL_POST_VERSIONS,
        description: "Owner only. A Post's stored versions, newest first, the one listed now marked from the signed index. The rest is unsigned history.",
        input_schema: { type: "object", properties: { slug: SLUG }, required: ["slug"], additionalProperties: false },
        required_scope: "fugue:read_private",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_POSTS,
        description:
          "Owner only. The published Posts (slug, version, revision, and discoverable: whether the blog's lists, feeds and search show it) from the signed Post index with its generation: first those that are off the lists, which anyone who has their address or slug can still read, then the newest. unpublished_off: the slugs of unpublished Posts that would be off the lists if published again. At most 100 of each; more and more_unpublished say that there are others.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "fugue:read_private",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_WITHDRAW_VERSION,
        description: "Owner only. Deletes a stored version that isn't listed (unpublish or publish another version first), once the Owner confirms in the app.",
        input_schema: { type: "object", properties: { slug: SLUG, version: VERSION }, required: ["slug", "version"], additionalProperties: false },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_DRAFT_PAGE,
        description:
          "Owner only. Stores a Page document as its slug's Page draft (replacing any earlier one) once every check passes, and answers its version, whether it is new, a revision or the same as published, and what it changes. A refused draft lists each finding by path and rule and stores nothing. Nothing is published." + GIVE_LINK,
        input_schema: {
          type: "object",
          properties: {
            page: {
              type: "object",
              description: "The Page document: slug, title, published, updated, revision and blocks (text, code and quote Blocks, and Panel Blocks).",
            },
          },
          required: ["page"],
          additionalProperties: false,
        },
        required_scope: "fugue:write",
        annotations: WRITES,
      },
      {
        name: TOOL_SHOW_PAGE_DRAFT,
        description: "Owner only. One Page draft, checked again: its version, what it changes against the published Page, and which Slots publishing it with slot would move.",
        input_schema: { type: "object", properties: { slug: PAGE_SLUG, slot: SLOT }, required: ["slug"], additionalProperties: false },
        required_scope: "fugue:read_private",
        annotations: READ_ONLY,
      },
      {
        name: TOOL_DISCARD_PAGE_DRAFT,
        description: "Owner only. Deletes a slug's Page draft. The published Page is untouched.",
        input_schema: { type: "object", properties: { slug: PAGE_SLUG }, required: ["slug"], additionalProperties: false },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_PUBLISH_PAGE,
        description:
          "Owner only. Publishes the slug's Page draft, or changes only the Slot of the version already published: the version you name must be that draft's or the published one (after reading show_page_draft). Every check runs again on the stored text, then the app asks the Owner to confirm, and only on a yes Fugue signs the new Page index. The answer names every Slot it moved." + LINK_FIRST + PAGE_FIRST,
        input_schema: {
          type: "object",
          properties: { slug: PAGE_SLUG, version: PAGE_VERSION, replaces: PAGE_REPLACES, slot: SLOT },
          required: ["slug", "version", "replaces"],
          additionalProperties: false,
        },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_UNPUBLISH_PAGE,
        description: "Owner only. Takes a Page off the list and frees its Slot; its versions stay stored. The app asks the Owner to confirm first." + PAGE_FIRST,
        input_schema: { type: "object", properties: { slug: PAGE_SLUG, replaces: PAGE_REPLACES }, required: ["slug", "replaces"], additionalProperties: false },
        required_scope: "fugue:write",
        annotations: DESTROYS,
      },
      {
        name: TOOL_PAGES,
        description: "Owner only. The published Pages (slug, version, revision, Slot, and the url where the site shows it, if it has one) from the signed Page index with its generation, which Page fills each Slot, and the stored Page drafts.",
        input_schema: { type: "object", properties: {}, additionalProperties: false },
        required_scope: "fugue:read_private",
        annotations: READ_ONLY,
      },
    ],
  };
}

/** Counterpoint's Public Scopes and its page calls' (D-24: the policy is Rust's); if they can't be read, none, so every Tool is an Owner Tool (fails closed). */
const PUBLIC_SCOPES: readonly string[] = ((r) => (r.ok ? r.value : []))(publicScopes());
const PAGE_SCOPES: readonly string[] = ((r) => (r.ok ? r.value : []))(pageScopes());

/** The Tools of a page's call (FUG-0019, D-463): each refuses every Subject but the chat's, on the page Grant. */
export const PAGE_CALL_TOOLS: readonly string[] = fugueManifest("0.0.0")
  .tools.filter((t) => PAGE_SCOPES.includes(t.required_scope))
  .map((t) => t.name);

/**
 * The Owner's Tools: every Tool whose Scope is neither Public in Counterpoint's
 * policy nor a page call's. Each one also refuses claims whose Subject isn't the configured
 * Owner. Derived from the manifest and the policy, so a new Private Tool or
 * Scope can't miss the Owner check.
 */
export const OWNER_TOOLS: readonly string[] = fugueManifest("0.0.0")
  .tools.filter((t) => !PUBLIC_SCOPES.includes(t.required_scope) && !PAGE_SCOPES.includes(t.required_scope))
  .map((t) => t.name);

/** The readers' write Tools (FUG-0005): every Tool needing `fugue:respond`. Each one keys its rows by the call's sender, never an argument. */
export const RESPOND_TOOLS: readonly string[] = fugueManifest("0.0.0")
  .tools.filter((t) => t.required_scope === "fugue:respond")
  .map((t) => t.name);
