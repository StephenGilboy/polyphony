// Production's unauthenticated smoke checks (CAD-0005 PR 3; B1, B2, B19,
// D-44, D-143), after every production deploy, with no credential of any
// kind and writing nothing:
//   metadata        Cadence's protected resource metadata and Fermata's
//                   authorization-server metadata are served, name each other
//                   on this host, every URL in them is https, and both offer
//                   exactly the deployed Motifs' Public scopes (D-379): with
//                   Fugue released (FUG-0011), fugue:read and fugue:respond
//                   beside tonic:read. Fugue's answers need a Grant, which
//                   this credential-free run never holds: the Owner's own
//                   check after the release (runbooks/deploy.md) asks them
//   mcp-challenge   /mcp without a token answers 401 with a Bearer challenge
//                   naming the metadata (serverInfo needs a token: not here)
//   unrouted-paths  /mcpx, /oauthx and /MCP are never served: no 2xx, no
//                   redirect, and a Worker that answers says 404
//   legal-pages     /privacy, /terms and their .md twins answer 200, and so
//                   does a file of the page shell's SRI manifest under
//                   /connect/assets/ (Fermata's pages load them)
//   home-page       / and its twin /index.md answer 200 (D-369), and
//                   /connect and /chat are not served (they wait for
//                   OVT-0007)
// Each targets the Workers it needs, so before they deploy it reports
// "none deployed". http:// isn't probed: the live checks request https only.
import ASSETS from "../../../edge/packages/site-shell/asset-manifest.json" with { type: "json" };
import { workerReason } from "../lib/http.mjs";
import { fail, guarded, livePublicScopes, pass, sameScopes } from "../fermata/scenarios.mjs";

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
    const prm = await ctx.http.request(ctx.url(await metadataPath()));
    const p = parse(prm.body);
    if (prm.status !== 200 || p === undefined) bad.push(`protected resource metadata answered ${prm.status}${p === undefined ? " without a JSON object" : ""}`);
    else {
      if (p.resource !== ctx.url("/mcp")) bad.push("resource is not this host's /mcp");
      if (!Array.isArray(p.authorization_servers) || p.authorization_servers.length !== 1 || p.authorization_servers[0] !== ctx.url("/oauth")) bad.push("authorization_servers is not exactly this host's /oauth");
      // D-379 (FU-746): only the live Motifs' Public scopes, so a Grant never holds one that would wake later.
      if (!sameScopes(p.scopes_supported, livePublicScopes(ctx.components.deployed))) bad.push("Cadence's scopes_supported is not exactly the deployed Motifs' Public scopes");
    }
    const as = await ctx.http.request(ctx.url(FERMATA_METADATA));
    const a = parse(as.body);
    if (as.status !== 200 || a === undefined) bad.push(`authorization-server metadata answered ${as.status}${a === undefined ? " without a JSON object" : ""}`);
    else {
      if (a.issuer !== ctx.url("/oauth")) bad.push("issuer is not this host's /oauth");
      const urls = Object.values(a).filter((v) => typeof v === "string" && /^[a-z][a-z0-9+.-]*:\/\//i.test(v));
      if (urls.some((u) => !u.startsWith("https://"))) bad.push("a URL in Fermata's metadata is not https");
      if (!sameScopes(a.scopes_supported, [...livePublicScopes(ctx.components.deployed), "offline_access"])) bad.push("Fermata's scopes_supported is not exactly the deployed Motifs' Public scopes and offline_access");
    }
    return report(bad, ["200 for both; resource, authorization server and issuer on this host; https only; the deployed Motifs' Public scopes only"]);
  }),
  scenario("mcp-challenge", "Given production, when an MCP client sends initialize with no token, then Cadence answers 401 with a Bearer challenge naming this host's metadata", "B2", deployed("cadence"), async (ctx) => {
    const res = await ctx.http.request(ctx.url("/mcp"), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: INITIALIZE });
    const header = res.header("www-authenticate") ?? "";
    const ok = res.status === 401 && /^Bearer\b/i.test(header) && header.includes(`resource_metadata="${ctx.url(await metadataPath())}"`);
    return ok ? pass("401 with a Bearer challenge naming the metadata") : fail(`answered ${res.status}${/^Bearer\b/i.test(header) ? "" : ", no Bearer challenge"}`);
  }),
  scenario("unrouted-paths", "Given production, when /mcpx, /oauthx or /MCP is requested, then none is served or redirected, and a Worker that answers says 404", "B19", deployed("cadence", "fermata"), async (ctx) => {
    const bad = [];
    const good = [];
    for (const path of ["/mcpx", "/oauthx", "/MCP"]) {
      const res = await ctx.http.request(ctx.url(path));
      if (res.status < 400) bad.push(`${path} answered ${res.status}`);
      else if (workerReason(res) !== null && res.status !== 404) bad.push(`${path}: a Worker answered ${res.status}`);
      else good.push(`${path} answered ${res.status}`);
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
  scenario("home-page", "Given production, when the home page and its Markdown twin are requested, then each answers 200, and /connect and /chat are not served (they wait for OVT-0007)", "B19", deployed("overture"), async (ctx) => {
    const bad = [];
    const good = [];
    for (const path of ["/", "/index.md"]) {
      const res = await ctx.http.request(ctx.url(path));
      (res.status === 200 ? good : bad).push(`${path} answered ${res.status}`);
    }
    for (const path of ["/connect", "/chat"]) {
      const res = await ctx.http.request(ctx.url(path));
      (res.status < 300 ? bad : good).push(`${path} answered ${res.status}`);
    }
    return report(bad, good);
  }),
];
