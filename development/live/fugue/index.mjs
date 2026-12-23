// Fugue behind Cadence on staging (FUG-0011 PR 4), replayed through Access
// with CI's pair (B2, B15). One check needs no token and runs after every
// staging deploy: fugue:read and fugue:respond are advertised by Cadence's
// protected resource metadata and by Fermata's metadata. The token checks
// run only on a run that may send a Sign-in mail (the nightly), reusing that
// run's one sign-in (signInOnce):
//   tools-listed        Fugue's nine Public Tools are listed, no Owner Tool
//   owner-tools-hidden  an Owner Tool (fugue.drafts) gets the unknown-Tool
//                       error, as for a Tool Fugue doesn't have (D-196)
//   latest              fugue.latest answers no items (and no cursor before
//                       the first publish; with a cursor once an index
//                       exists and its newest page holds only unpublished
//                       entries), or a page of items (Post, Note or
//                       featured), which always comes with a cursor
//   responses           staging's Responses are open: with no Post
//                       published, fugue.respond to an unlisted slug gets
//                       Fugue's not-found answer (a closed Fugue would answer
//                       Cadence's one tool error first); with a Post, a
//                       Response is sent, listed by fugue.my_responses,
//                       withdrawn, and no longer listed; the Post gets a
//                       Reaction, and a Vote when it has a Poll
//   page                fugue.page by the Slot home answers Fugue's not-found
//                       answer (no staging home Page) or a Page read at home:
//                       a slug, a title, Blocks and its Page Blocks placed
//                       home (FUG-0014); both slug and slot are refused
// The Public Grant can't publish, so the respond round trip runs only once
// the Owner has published a staging Post; until then the check says so.
// Answer bodies are registered as secrets before any line is written; the
// report prints counts and fixed words only, never answer text.
import { signedCall } from "../tonic/index.mjs";

/** Fugue's Public Tools (edge/workers/motif-fugue/src/domain/manifest.ts; the unit test pins them). */
export { FUGUE_PUBLIC_TOOLS } from "../tonic/index.mjs";
import { FUGUE_PUBLIC_TOOLS } from "../tonic/index.mjs";
/** An Owner Tool (fugue:read_private) that only reads: safe to call on every nightly run. */
export const OWNER_TOOL = "fugue.drafts";
/** Fugue's Owner Tools' names all start so; none may be listed for a Public Grant. */
const FUGUE_PREFIX = "fugue.";
const SCOPES = Object.freeze(["fugue:read", "fugue:respond"]);
const CADENCE_METADATA = "/.well-known/oauth-protected-resource/mcp";
const FERMATA_METADATA = "/.well-known/oauth-authorization-server/oauth";
/** A slug no Post has: slugs are lower-case words and hyphens, and the Owner never publishes this one. */
export const UNLISTED_SLUG = "live-check-no-such-post";
const ITEM_KINDS = new Set(["post", "note", "featured"]);

const pass = (detail) => ({ ok: true, detail });
const fail = (detail) => ({ ok: false, detail });
const guarded = (body) => async (ctx) => {
  try {
    return await body(ctx);
  } catch {
    return fail("a request failed");
  }
};
const jsonOf = (text) => {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === "object" ? v : undefined;
  } catch {
    return undefined;
  }
};

/** A Tool call through Cadence: { ok, status, result } where result is the MCP call result, or a fixed-words failure. */
async function call(ctx, name, args) {
  const r = await signedCall(ctx, "tools/call", { name, arguments: args }, name);
  if (!r.ok) return r;
  const result = r.rpc?.result;
  if (r.status !== 200 || result === undefined) return { ok: false, detail: `${name} answered ${r.status} without a result` };
  return { ok: true, result };
}
/** The JSON body of a Fugue public answer ({ about, body, licence, source }), or undefined for an error or another shape. */
const bodyOf = (result) => {
  if (result.isError === true) return undefined;
  const a = jsonOf(result.content?.[0]?.text ?? "");
  return a !== undefined && typeof a.about === "string" && typeof a.source === "string" && a.licence !== null && typeof a.licence === "object" && a.body !== null && typeof a.body === "object" ? a.body : undefined;
};
const errorText = (result) => (result.isError === true ? result.content?.[0]?.text : undefined);
const messageOf = (body) => typeof body?.message === "string" && body.message.length > 0;

const scenario = (name, title, boundary, run, targets) => ({ id: `fugue.${name}`, title, boundary, environments: ["staging"], needs: ["access"], targets, run: guarded(run) });

// Fugue deployed, and for the token checks a run that may send a Sign-in mail with Fermata and the capture store up.
const deployed = (ctx) => (ctx.components?.deployed?.includes("motif-fugue") ? ["cadence", "motif-fugue"] : []);
const withSignIn = (ctx) => (ctx.signInMail === true && ["motif-fugue", "fermata", "mail-capture"].every((c) => ctx.components?.deployed?.includes(c)) ? ["cadence", "fermata", "motif-fugue"] : []);

/** fugue.latest's body, checked: { items, cursor } or a failure in fixed words. */
async function latest(ctx) {
  const r = await call(ctx, "fugue.latest", {});
  if (!r.ok) return r;
  const body = bodyOf(r.result);
  if (body === undefined) return { ok: false, detail: r.result.isError === true ? "fugue.latest answered a tool error" : "fugue.latest answered without a public answer" };
  if (!Array.isArray(body.items)) return { ok: false, detail: "fugue.latest answered without an item list" };
  const extra = Object.keys(body).filter((k) => k !== "items" && k !== "cursor");
  if (extra.length) return { ok: false, detail: `fugue.latest's body holds ${extra.length} member(s) besides items and cursor` };
  const cursor = body.cursor ?? null;
  // No items may come with or without a cursor: fugue-core sets one whenever a Post index exists and passes over unpublished entries.
  if (cursor !== null && (typeof cursor !== "string" || cursor.length === 0)) return { ok: false, detail: "fugue.latest answered a cursor that isn't a string" };
  if (body.items.length > 0 && cursor === null) return { ok: false, detail: "fugue.latest answered items without a cursor" };
  if (body.items.some((i) => !ITEM_KINDS.has(i?.kind) || typeof i?.feed_at !== "string")) return { ok: false, detail: "fugue.latest answered an item of an unknown shape" };
  if (body.items.some((i) => i.kind === "post" && (typeof i.slug !== "string" || i.slug.length === 0))) return { ok: false, detail: "fugue.latest answered a Post without a slug" };
  return { ok: true, items: body.items, cursor };
}

/** fugue.my_responses' references, or a failure in fixed words. */
async function myResponses(ctx) {
  const r = await call(ctx, "fugue.my_responses", {});
  if (!r.ok) return r;
  const list = bodyOf(r.result)?.responses;
  if (!Array.isArray(list) || list.some((x) => typeof x?.reference !== "string")) return { ok: false, detail: "fugue.my_responses answered without a list of Responses" };
  return { ok: true, references: list.map((x) => x.reference) };
}

/** With no Post published: an unlisted slug gets Fugue's not-found answer, so the call reached Fugue's Post lookup past the closed check. */
async function respondUnlisted(ctx, mine) {
  const r = await call(ctx, "fugue.respond", { post: UNLISTED_SLUG, kind: "thought", text: "A live check's Response to a Post that doesn't exist.", feature_consent: false });
  if (!r.ok) return fail(r.detail);
  if (errorText(r.result) === "The tool failed.") return fail("fugue.respond answered Cadence's one tool error (Responses closed or Fugue failing)");
  if (!messageOf(bodyOf(r.result))) return fail("fugue.respond to an unlisted Post answered without Fugue's not-found answer");
  const after = await myResponses(ctx);
  if (!after.ok) return fail(after.detail);
  if (after.references.length !== mine.length) return fail("a Response to an unlisted Post was listed");
  return pass(`WARNING: no staging Post published, so sending, listing and withdrawing a Response, a Reaction and a Vote weren't checked: fugue.respond reached Fugue and got its not-found answer; fugue.my_responses listed ${mine.length}`);
}

/** With a Post: send, list, withdraw, gone; then a Reaction, and a Vote if the Post has a Poll. */
async function roundTrip(ctx, slug, before) {
  // A unique text each run: a duplicate gets the acknowledgement with nothing stored.
  const text = `A live check's Response, withdrawn at once (${new Date().toISOString()}).`;
  const sent = await call(ctx, "fugue.respond", { post: slug, kind: "thought", text, feature_consent: false });
  if (!sent.ok) return fail(sent.detail);
  if (!messageOf(bodyOf(sent.result))) return fail(`fugue.respond answered ${sent.result.isError === true ? "a tool error" : "without the acknowledgement"}`);
  const listed = await myResponses(ctx);
  if (!listed.ok) return fail(listed.detail);
  const added = listed.references.filter((ref) => !before.includes(ref));
  if (added.length !== 1) return fail(`fugue.my_responses listed ${added.length} new Response(s) after one was sent`);
  ctx.addSecret(added[0]);
  const withdrawn = await call(ctx, "fugue.withdraw", { reference: added[0] });
  if (!withdrawn.ok) return fail(withdrawn.detail);
  if (!messageOf(bodyOf(withdrawn.result))) return fail("fugue.withdraw answered without its fixed text");
  const after = await myResponses(ctx);
  if (!after.ok) return fail(after.detail);
  if (after.references.includes(added[0])) return fail("the withdrawn Response is still listed");
  const reacted = await call(ctx, "fugue.react", { post: slug, reaction: "useful" });
  if (!reacted.ok) return fail(reacted.detail);
  if (bodyOf(reacted.result) === undefined) return fail("fugue.react answered without the Reaction counts");
  const read = await call(ctx, "fugue.read", { slug });
  if (!read.ok) return fail(read.detail);
  const post = bodyOf(read.result);
  if (post === undefined || post.polls === null || typeof post.polls !== "object") return fail("fugue.read answered without the Post");
  const poll = (post.blocks ?? []).find((b) => b?.kind === "poll" && typeof b.id === "string" && Array.isArray(b.choices) && typeof b.choices[0]?.id === "string");
  let voted = "the Post has no Poll";
  if (poll !== undefined) {
    const vote = await call(ctx, "fugue.vote", { post: slug, poll: poll.id, choice: poll.choices[0].id });
    if (!vote.ok) return fail(vote.detail);
    if (bodyOf(vote.result) === undefined) return fail("fugue.vote answered without the Poll counts");
    voted = "a Vote counted";
  }
  return pass(`a Response sent, listed, withdrawn and gone; a Reaction counted; ${voted}`);
}

/** fugue.page by the Slot home: the not-found answer, or a Page read at home; both slug and slot refused. */
async function homePage(ctx) {
  const both = await call(ctx, "fugue.page", { slug: UNLISTED_SLUG, slot: "home" });
  if (!both.ok) return fail(both.detail);
  if (both.result.isError !== true) return fail("fugue.page with both a slug and a slot answered without an error");
  const r = await call(ctx, "fugue.page", { slot: "home" });
  if (!r.ok) return fail(r.detail);
  const body = bodyOf(r.result);
  if (body === undefined) return fail(r.result.isError === true ? "fugue.page answered a tool error" : "fugue.page answered without a public answer");
  if (messageOf(body) && Object.keys(body).length === 1) return pass("WARNING: no staging home Page, so reading one wasn't checked: fugue.page answered Fugue's not-found answer");
  if (typeof body.slug !== "string" || body.slug.length === 0 || typeof body.title !== "string") return fail("fugue.page answered a Page without a slug or title");
  if (!Array.isArray(body.blocks)) return fail("fugue.page answered a Page without Blocks");
  if (body.slot !== "home") return fail("fugue.page by the Slot home answered a Page that doesn't hold it");
  const panels = body.panels;
  if (panels?.place !== "home" || !Array.isArray(panels.blocks) || panels.blocks.length !== body.blocks.length) return fail("fugue.page answered Page Blocks that don't match the Page read at home");
  return pass(`the home Page: ${body.blocks.length} Block(s), placed home`);
}

export const scenarios = Object.freeze([
  scenario(
    "scope-advertised",
    "Given staging with Fugue deployed, when a client reads Cadence's protected resource metadata and Fermata's metadata, then both list fugue:read and fugue:respond",
    "B2",
    async (ctx) => {
      const out = [];
      for (const [what, path] of [
        ["Cadence's metadata", CADENCE_METADATA],
        ["Fermata's metadata", FERMATA_METADATA],
      ]) {
        const res = await ctx.http.request(ctx.url(path), { withAccess: true });
        const scopes = jsonOf(res.body)?.scopes_supported;
        if (res.status !== 200) return fail(`${what} answered ${res.status}`);
        const missing = SCOPES.filter((s) => !Array.isArray(scopes) || !scopes.includes(s));
        if (missing.length) return fail(`${what} doesn't list ${missing.join(" or ")}`);
        out.push(what);
      }
      return pass(`${out.join(" and ")} list fugue:read and fugue:respond`);
    },
    deployed,
  ),
  scenario(
    "tools-listed",
    "Given a Visitor's Grant from a real sign-in on staging, when the client lists tools, then Fugue's nine Public Tools are listed and none of its Owner Tools",
    "B2",
    async (ctx) => {
      const r = await signedCall(ctx, "tools/list", {});
      if (!r.ok) return fail(r.detail);
      const names = r.rpc?.result?.tools?.map((t) => t?.name);
      if (r.status !== 200 || !Array.isArray(names)) return fail(`tools/list answered ${r.status} without a tool list`);
      const missing = FUGUE_PUBLIC_TOOLS.filter((t) => !names.includes(t));
      const owner = names.filter((n) => typeof n === "string" && n.startsWith(FUGUE_PREFIX) && !FUGUE_PUBLIC_TOOLS.includes(n));
      if (missing.length) return fail(`${missing.length} of Fugue's Public Tools not listed`);
      if (owner.length) return fail(`${owner.length} of Fugue's other Tools listed for a Public Grant`);
      return pass(`Fugue's ${FUGUE_PUBLIC_TOOLS.length} Public Tools listed, none of its Owner Tools`);
    },
    withSignIn,
  ),
  scenario(
    "owner-tools-hidden",
    "Given the same Public Grant, when it calls an Owner Tool (fugue:read_private), then Cadence answers the unknown-Tool error, as for a Tool Fugue doesn't have",
    "B2",
    async (ctx) => {
      const r = await signedCall(ctx, "tools/call", { name: OWNER_TOOL, arguments: {} }, OWNER_TOOL);
      if (!r.ok) return fail(r.detail);
      const e = r.rpc?.error;
      return r.status === 200 && e?.code === -32602 && r.rpc?.result === undefined ? pass("the unknown-Tool error (-32602)") : fail(`an Owner Tool answered a Public Grant ${r.status}${e === undefined ? " without the unknown-Tool error" : ` with code ${e.code}`}`);
    },
    withSignIn,
  ),
  scenario(
    "latest",
    "Given the same Grant, when fugue.latest is called, then it answers no items (and no cursor before the first publish), or a page of items with a cursor",
    "B2",
    async (ctx) => {
      const l = await latest(ctx);
      if (!l.ok) return fail(l.detail);
      return pass(l.items.length > 0 ? `${l.items.length} item(s) and a cursor` : l.cursor === null ? "no items and no cursor (nothing published on staging)" : "no items, with a cursor (nothing published on the newest page)");
    },
    withSignIn,
  ),
  scenario(
    "responses",
    "Given the same Grant on staging, where Responses are open, when it sends a Response to a published Post, then fugue.my_responses lists it, fugue.withdraw removes it, and a Reaction (and a Vote, with a Poll) is counted; with no Post published, a Response to an unlisted Post gets Fugue's not-found answer",
    "B15",
    async (ctx) => {
      const l = await latest(ctx);
      if (!l.ok) return fail(l.detail);
      const mine = await myResponses(ctx);
      if (!mine.ok) return fail(mine.detail);
      const post = l.items.find((i) => i.kind === "post");
      return post === undefined ? respondUnlisted(ctx, mine.references) : roundTrip(ctx, post.slug, mine.references);
    },
    withSignIn,
  ),
  scenario(
    "page",
    "Given the same Grant, when fugue.page is called for the Slot home, then it answers Fugue's not-found answer or the home Page with its Page Blocks placed home, and a call naming both a slug and a slot is refused",
    "B2",
    homePage,
    withSignIn,
  ),
]);
