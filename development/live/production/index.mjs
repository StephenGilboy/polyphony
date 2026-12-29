// Production's unauthenticated smoke checks (CAD-0005 PR 3; B1, B2, B19,
// D-44, D-143), after every production deploy, with no credential of any
// kind and writing nothing:
//   metadata        Cadence's protected resource metadata and Fermata's
//                   authorization-server metadata are served, name each other
//                   on this host, every URL in them is https, and both offer
//                   exactly the deployed Motifs' Public scopes (D-379) and
//                   Cadence's own cadence:read (D-433): with
//                   Fugue released (FUG-0011), fugue:read and fugue:respond
//                   beside tonic:read, and with
//                   Repertoire (REP-0010), repertoire:read and
//                   repertoire:join. Their answers need a Grant, which this
//                   credential-free run never holds: the Owner's own check
//                   after each release (runbooks/deploy.md) asks them
//   mcp-challenge   /mcp without a token answers 401 with a Bearer challenge
//                   naming the metadata (serverInfo needs a token: not here)
//   unrouted-paths  /mcpx, /oauthx and /MCP are never served, nor is
//                   /connect (it waits for OVT-0004): no 2xx, no
//                   redirect, and a Worker that answers says 404
//   owner-pages-closed  /oauth/confirm answers as a path Fermata doesn't
//                   serve: the Owner's own pages are off here (FER-0013).
//                   The PR that turns OWNER_PAGES on in production replaces
//                   this check
//   legal-pages     /privacy, /terms and their .md twins answer 200, and so
//                   does a file of the page shell's SRI manifest under
//                   /connect/assets/ (Fermata's pages load them)
//   home-page       / and its twin /index.md answer 200 (D-369)
//   home-doors      every link on / to the site itself answers 200, and a
//                   fragment names an id on its page (OVT-0017). The home
//                   Page must fill /, and it says how many doors it saw
//   robots          /robots.txt answers 200 with exactly Overture's text
//                   (FU-909): a crawler reads a 5xx there as "stay away"
//   draft-link      a draft link that nobody made answers the draft page's own
//                   404 (FUG-0019), which nothing keeps, indexes or frames
//   page-heads      /, /chat and the legal pages each name one address of their
//                   own, their Open Graph tags and a picture that
//                   answers, and the .md twins name their page (OVT-0016);
//                   so do /posts and its newest Post once they are open
//   chat            /chat answers 200 with the question box, a sitekey that
//                   isn't one of Cloudflare's test keys and the chat CSP; a
//                   turn with no session is refused (session) and the dummy
//                   Turnstile token is refused (human), so the real secret is
//                   in place (OVT-0007 PR 4). Spends no model call.
// Each targets the Workers it needs, so before they deploy it reports
// "none deployed". http:// isn't probed: the live checks request https only.
import ASSETS from "../../../edge/packages/site-shell/asset-manifest.json" with { type: "json" };
import { workerReason } from "../lib/http.mjs";
import { checkDoors } from "../overture/doors.mjs";
import { checkDraft } from "../overture/draft.mjs";
import { checkHeads } from "../overture/head.mjs";
import { checkRobots } from "../overture/robots.mjs";
import { TURNSTILE_DUMMY_TOKEN, fail, failForGood, guarded, jsonOf, livePublicScopes, offersPrivate, pass, sameScopes } from "../fermata/scenarios.mjs";

/** Cloudflare's Turnstile test sitekeys (1x, 2x, 3x 00000000000000000000AA/BB/FF): production must never serve one (D-267). */
const TURNSTILE_TEST_SITEKEY = /^[123]x0{20}[A-Z]{2}$/;

const FERMATA_METADATA = "/.well-known/oauth-authorization-server/oauth";
const metadataPath = async () => (await import("../../../edge/workers/cadence/src/domain/auth/metadata.ts")).METADATA_PATH;
const INITIALIZE = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "polyphony-live-checks", version: "1" } } });
const deployed = (...cs) => (ctx) => (cs.every((c) => ctx.components.deployed.includes(c)) ? cs : []);
const parse = (text) => {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
};
const report = (bad, good) => (bad.length ? fail(bad.join("; ")) : pass(good.join("; ")));
const scenario = (name, title, boundary, targets, run) => ({ id: `production.${name}`, title, boundary, environments: ["production"], needs: [], targets, run: guarded(run) });

export const scenarios = [
  scenario("metadata", "Given production, when a client fetches Cadence's and Fermata's metadata, then both are served, the resource is this host's /mcp, the issuer this host's /oauth, every URL is https, and both offer exactly the deployed Motifs' Public scopes", "B1", deployed("cadence", "fermata"), async (ctx) => {
    const bad = [];
    // Wrong in a way the version before a deploy doesn't explain (FU-1073): all but a missing document or an old list of live Scopes.
    const forGood = [];
    const prm = await ctx.http.request(ctx.url(await metadataPath()));
    const p = parse(prm.body);
    if (prm.status !== 200 || p === undefined) bad.push(`protected resource metadata answered ${prm.status}${p === undefined ? " without a JSON object" : ""}`);
    else {
      if (p.resource !== ctx.url("/mcp")) forGood.push("resource is not this host's /mcp");
      if (!Array.isArray(p.authorization_servers) || p.authorization_servers.length !== 1 || p.authorization_servers[0] !== ctx.url("/oauth")) forGood.push("authorization_servers is not exactly this host's /oauth");
      if (offersPrivate(p.scopes_supported)) forGood.push("Cadence offers a scope outside the Public set");
      // D-379 (FU-746): only the live Motifs' Public scopes, so a Grant never holds one that would wake later.
      if (!sameScopes(p.scopes_supported, livePublicScopes(ctx.components.deployed))) bad.push("Cadence's scopes_supported is not exactly the deployed Motifs' and Cadence's own Public scopes");
    }
    const as = await ctx.http.request(ctx.url(FERMATA_METADATA));
    const a = parse(as.body);
    if (as.status !== 200 || a === undefined) bad.push(`authorization-server metadata answered ${as.status}${a === undefined ? " without a JSON object" : ""}`);
    else {
      if (a.issuer !== ctx.url("/oauth")) forGood.push("issuer is not this host's /oauth");
      const urls = Object.values(a).filter((v) => typeof v === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(v));
      if (urls.some((u) => !u.startsWith("https://"))) forGood.push("a URL in Fermata's metadata is not https");
      if (offersPrivate(a.scopes_supported, ["offline_access"])) forGood.push("Fermata offers a scope outside the Public set");
      if (!sameScopes(a.scopes_supported, [...livePublicScopes(ctx.components.deployed), "offline_access"])) bad.push("Fermata's scopes_supported is not exactly the deployed Motifs' and Cadence's own Public scopes and offline_access");
    }
    if (forGood.length > 0) return failForGood([...forGood, ...bad].join("; "));
    return report(bad, ["200 for both; resource, authorization server and issuer on this host; https only; the deployed Motifs' Public scopes only"]);
  }),
  scenario("mcp-challenge", "Given production, when an MCP client sends initialize with no token, then Cadence answers 401 with a Bearer challenge naming this host's metadata", "B2", deployed("cadence"), async (ctx) => {
    const res = await ctx.http.request(ctx.url("/mcp"), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: INITIALIZE });
    const header = res.header("www-authenticate") ?? "";
    const ok = res.status === 401 && /^Bearer\b/i.test(header) && header.includes(`resource_metadata="${ctx.url(await metadataPath())}"`);
    return ok ? pass("401 with a Bearer challenge naming the metadata") : fail(`answered ${res.status}${/^Bearer\b/i.test(header) ? "" : ", no Bearer challenge"}`);
  }),
  scenario("unrouted-paths", "Given production, when /mcpx, /oauthx, /MCP or /connect (it waits for OVT-0004) is requested, then none is served or redirected, and a Worker that answers says 404", "B19", deployed("cadence", "fermata"), async (ctx) => {
    const bad = [];
    const good = [];
    for (const path of ["/mcpx", "/oauthx", "/MCP", "/connect"]) {
      const res = await ctx.http.request(ctx.url(path));
      if (res.status < 400) bad.push(`${path} answered ${res.status}`);
      else if (workerReason(res) !== null && res.status !== 404) bad.push(`${path}: a Worker answered ${res.status}`);
      else good.push(`${path} answered ${res.status}`);
    }
    return report(bad, good);
  }),
  scenario("owner-pages-closed", "Given production, where the Owner's own pages are off, when /oauth/confirm is opened or posted to, then it answers exactly as a path Fermata doesn't serve", "B28", deployed("fermata"), async (ctx) => {
    const bad = [];
    const good = [];
    for (const method of ["GET", "POST"]) {
      const init = method === "GET" ? {} : { method, headers: { origin: new URL(ctx.url("/")).origin, "content-type": "application/x-www-form-urlencoded" }, body: "" };
      const [res, unserved] = [await ctx.http.request(ctx.url("/oauth/confirm"), init), await ctx.http.request(ctx.url("/oauth/no-such-page"), init)];
      const same = res.status === 404 && unserved.status === 404 && jsonOf(res)?.error === "not_found" && res.body === unserved.body;
      (same ? good : bad).push(`a ${method} of /oauth/confirm answered ${res.status}${res.status === 404 && !same ? ", but not as a path Fermata doesn't serve does" : ""}`);
    }
    return report(bad, good);
  }),
  scenario("legal-pages", "Given production, when the privacy notice, the terms, their Markdown twins and a page shell asset are requested, then each answers 200", "B19", deployed("overture"), async (ctx) => {
    const files = Object.keys(ASSETS.files ?? {});
    if (ASSETS.path !== "/connect/assets/" || files.length === 0) return fail("the page shell's asset manifest names no file under /connect/assets/");
    const bad = [];
    const good = [];
    for (const path of ["/privacy", "/privacy.md", "/terms", "/terms.md", `${ASSETS.path}${files[0]}`]) {
      const res = await ctx.http.request(ctx.url(path));
      (res.status === 200 ? good : bad).push(`${path} answered ${res.status}`);
    }
    return report(bad, good);
  }),
  scenario("home-page", "Given production, when the home page and its Markdown twin are requested, then each answers 200", "B19", deployed("overture"), async (ctx) => {
    const bad = [];
    const good = [];
    for (const path of ["/", "/index.md"]) {
      const res = await ctx.http.request(ctx.url(path));
      (res.status === 200 ? good : bad).push(`${path} answered ${res.status}`);
    }
    return report(bad, good);
  }),
  scenario("home-doors", "Given production's home Page, when each link on / to the site itself is requested, then it answers 200 and a fragment names an id on its page; while the site is paused, the result says so", "B25", deployed("overture"), (ctx) => checkDoors(ctx, { withAccess: false, pageRequired: true })),
  scenario("robots", "Given production, when a crawler requests /robots.txt, then it answers 200 with exactly Overture's text, and nothing put in front of it", "B19", deployed("overture"), (ctx) => checkRobots(ctx)),
  scenario("draft-link", "Given production, when a draft link that nobody made is opened, then the draft page's own 404 answers, which nothing keeps, indexes or frames, and no script runs on it", "B16", deployed("overture"), (ctx) => checkDraft(ctx)),
  scenario("page-heads", "Given production, when each fixed page and its Markdown twin is requested, then the page names one address of its own, its Open Graph tags, a picture that answers and a description where it has an opening paragraph, and the twin names its page", "B16", deployed("overture"), (ctx) => checkHeads(ctx)),
  scenario("chat", "Given production, when /chat is requested, a turn is posted with no session and the dummy Turnstile token is posted for a session, then the page is the configured chat with a real sitekey, and both posts are refused before any model call", "B17", deployed("overture"), async (ctx) => {
    const bad = [];
    const good = [];
    const page = await ctx.http.request(ctx.url("/chat"));
    if (page.status !== 200) bad.push(`/chat answered ${page.status}`);
    else {
      const key = /data-sitekey="([^"]*)"/.exec(page.body)?.[1] ?? null;
      const problems = [];
      if (!/<textarea id="chat-question"/.test(page.body)) problems.push("no question box");
      if (key === null) problems.push("no sitekey");
      else if (TURNSTILE_TEST_SITEKEY.test(key)) problems.push("a Cloudflare test sitekey");
      if (!/script-src [^;]*https:\/\/challenges\.cloudflare\.com/.test(page.header("content-security-policy") ?? "")) problems.push("its CSP doesn't allow Turnstile's script");
      (problems.length ? bad : good).push(`/chat answered 200${problems.length ? `: ${problems.join("; ")}` : " with the question box, a real sitekey and the chat CSP"}`);
    }
    const post = (path, body) => ctx.http.request(ctx.url(path), { method: "POST", headers: { origin: new URL(ctx.url("/")).origin, "content-type": "application/json" }, body: JSON.stringify(body) });
    const turn = await post("/chat/turn", { model: "@cf/qwen/qwen3.8-27b", message: "Hello", history: [] });
    (turn.status === 401 && jsonOf(turn)?.error === "session" ? good : bad).push(`a turn with no session answered ${turn.status} (${jsonOf(turn)?.error ?? "none"})`);
    const session = await post("/chat/session", { turnstile: TURNSTILE_DUMMY_TOKEN });
    // Only the chat's own session cookie counts: Cloudflare may set its own (FU-825 met Access's on staging).
    const sessionCookie = (session.header("set-cookie") ?? "").includes("__Host-overture-chat=");
    (session.status === 403 && jsonOf(session)?.error === "human" && !sessionCookie ? good : bad).push(`the dummy token answered ${session.status} (${jsonOf(session)?.error ?? "none"})${sessionCookie ? " with a cookie" : ""}`);
    return report(bad, good);
  }),
];
