// Tonic behind Cadence on staging (TON-0005 PR 3), replayed through Access
// with CI's pair (B2). One check needs no token and runs after every
// staging deploy: tonic:read is advertised by Cadence's protected resource
// metadata and by Fermata's metadata. The token checks run only on a run
// that may send a Sign-in mail (the nightly), reusing that run's one
// sign-in (signInOnce): tools/list holds Tonic's Tools and only Tools a
// Public Grant may call; tonic.profile answers a Profile version of the
// published shape, or, before the Owner's first publish (TON-0007),
// Cadence's one tool error, reported as "no staging Profile published";
// a Tool name Tonic doesn't have gets the unknown-Tool error, and so does an
// Owner Tool (TON-0007): a Public Grant can't tell it exists (D-196).
// Answer bodies are registered as secrets before any line is written, and
// the report prints a version only, never answer text.
import { signInOnce } from "../fermata/scenarios.mjs";
import { rpcOf } from "../cadence/index.mjs";

/** Tonic's Tools (edge/packages/tonic/src/domain/manifest.ts; the unit test pins them). */
export const TONIC_TOOLS = Object.freeze(["tonic.contact", "tonic.profile", "tonic.projects", "tonic.review_findings", "tonic.search", "tonic.skills", "tonic.work_history"]);
/** Fugue's Public Tools (FUG-0011: Fugue is deployed on staging; edge/workers/motif-fugue/src/domain/manifest.ts, the unit test pins them). */
export const FUGUE_PUBLIC_TOOLS = Object.freeze(["fugue.latest", "fugue.my_responses", "fugue.page", "fugue.react", "fugue.read", "fugue.respond", "fugue.search", "fugue.vote", "fugue.withdraw"]);
/** Repertoire's reading Tools (REP-0007: Repertoire is deployed on staging; edge/workers/motif-repertoire/src/domain/manifest.ts, the unit test pins them). */
export const REPERTOIRE_PUBLIC_TOOLS = Object.freeze(["repertoire.read", "repertoire.search", "repertoire.themes"]);
/** Every Tool a Public Grant may see on staging: Cadence's own (CAD-0008), Echo's, Tonic's, Fugue's and Repertoire's Public ones (the unit test pins them against the manifests). */
export const PUBLIC_TOOLS = Object.freeze(["cadence.motifs", "echo.hello", "echo.say", ...TONIC_TOOLS, ...FUGUE_PUBLIC_TOOLS, ...REPERTOIRE_PUBLIC_TOOLS]);
// A Profile version: SHA-256 of the canonical bytes, 43 base64url characters (profileVersionFromDigest).
const VERSION_RE = /^[A-Za-z0-9_-]{43}$/;
const CADENCE_METADATA = "/.well-known/oauth-protected-resource/mcp";
const FERMATA_METADATA = "/.well-known/oauth-authorization-server/oauth";
const UNKNOWN_TOOL = "tonic.no_such_tool";
/** An Owner Tool (tonic:write, TON-0007) that only reads: safe to call on every nightly run. */
export const OWNER_TOOL = "tonic.profile_versions";

const pass = (detail) => ({ ok: true, detail });
const fail = (detail) => ({ ok: false, detail });
const guarded = (body) => async (ctx) => {
  try {
    return await body(ctx);
  } catch {
    return fail("a request failed");
  }
};
const jsonOf = (res) => {
  try {
    return JSON.parse(res.body);
  } catch {
    return undefined;
  }
};

/** A 2026-07-28 request to /mcp with the method and name headers Cadence reads. */
export function mcp(ctx, token, method, params, name) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "polyphony-live-checks", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } });
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}`, "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(name === undefined ? {} : { "mcp-name": name }) };
  return ctx.http.request(ctx.url("/mcp"), { method: "POST", headers, body, withAccess: true });
}

/** Signs in once for the run, then sends one MCP request; its JSON-RPC message, with the body registered as a secret first. */
export async function signedCall(ctx, method, params, name) {
  const signed = await signInOnce(ctx);
  if (!signed.ok) return { ok: false, detail: `the sign-in failed: ${signed.detail}` };
  const res = await mcp(ctx, signed.accessToken, method, params, name);
  if (res.body.length > 0) ctx.addSecret(res.body);
  return { ok: true, status: res.status, rpc: rpcOf(res) };
}

const scenario = (name, title, run, targets) => ({ id: `tonic.${name}`, title, boundary: "B2", environments: ["staging"], needs: ["access"], targets, run: guarded(run) });

// Tonic deployed, and for the token checks a run that may send a Sign-in mail with Fermata and the capture store up.
const deployed = (ctx) => (ctx.components?.deployed?.includes("motif-tonic") ? ["cadence", "motif-tonic"] : []);
const withSignIn = (ctx) => (ctx.signInMail === true && ["motif-tonic", "fermata", "mail-capture"].every((c) => ctx.components?.deployed?.includes(c)) ? ["cadence", "fermata", "motif-tonic"] : []);

export const scenarios = Object.freeze([
  scenario(
    "scope-advertised",
    "Given staging with Tonic deployed, when a client reads Cadence's protected resource metadata and Fermata's metadata, then both list tonic:read",
    async (ctx) => {
      const out = [];
      for (const [what, path] of [
        ["Cadence's metadata", CADENCE_METADATA],
        ["Fermata's metadata", FERMATA_METADATA],
      ]) {
        const res = await ctx.http.request(ctx.url(path), { withAccess: true });
        const scopes = jsonOf(res)?.scopes_supported;
        if (res.status !== 200) return fail(`${what} answered ${res.status}`);
        if (!Array.isArray(scopes) || !scopes.includes("tonic:read")) return fail(`${what} doesn't list tonic:read`);
        out.push(what);
      }
      return pass(`${out.join(" and ")} list tonic:read`);
    },
    deployed,
  ),
  scenario(
    "tools-listed",
    "Given a Visitor's Grant from a real sign-in on staging, when the client lists tools, then Tonic's Tools are listed and every listed Tool is one a Public Grant may call",
    async (ctx) => {
      const r = await signedCall(ctx, "tools/list", {});
      if (!r.ok) return fail(r.detail);
      const names = r.rpc?.result?.tools?.map((t) => t?.name);
      if (r.status !== 200 || !Array.isArray(names)) return fail(`tools/list answered ${r.status} without a tool list`);
      const missing = TONIC_TOOLS.filter((t) => !names.includes(t));
      const outside = names.filter((n) => !PUBLIC_TOOLS.includes(n));
      if (missing.length) return fail(`${missing.length} of Tonic's Tools not listed`);
      if (outside.length) return fail(`${outside.length} listed Tool(s) outside the Public set`);
      return pass(`${names.length} Tools listed, Tonic's ${TONIC_TOOLS.length} among them, none outside the Public set`);
    },
    withSignIn,
  ),
  scenario(
    "profile-version",
    "Given the same Grant, when tonic.profile is called on staging, then the answer carries a Profile version of the published shape, or, before the Owner's first publish (TON-0007), Cadence's one tool error",
    async (ctx) => {
      const r = await signedCall(ctx, "tools/call", { name: "tonic.profile", arguments: {} }, "tonic.profile");
      if (!r.ok) return fail(r.detail);
      const result = r.rpc?.result;
      if (r.status !== 200 || result === undefined) return fail(`tonic.profile answered ${r.status} without a result`);
      if (result.isError === true) {
        const text = result.content?.[0]?.text;
        return text === "The tool failed." ? pass("WARNING: no staging Profile published, or Tonic can't read it (it answers Unavailable), so its version wasn't checked") : fail("tonic.profile failed with an unexpected error");
      }
      let version;
      try {
        version = JSON.parse(result.content?.[0]?.text ?? "")?.version;
      } catch {
        version = undefined;
      }
      return typeof version === "string" && VERSION_RE.test(version) ? pass(`staging Profile version ${version}`) : fail("tonic.profile answered without a Profile version");
    },
    withSignIn,
  ),
  scenario(
    "unknown-tool",
    "Given the same Grant, when a Tool name Tonic doesn't have is called, then Cadence answers the unknown-Tool error and nothing else",
    async (ctx) => {
      const r = await signedCall(ctx, "tools/call", { name: UNKNOWN_TOOL, arguments: {} }, UNKNOWN_TOOL);
      if (!r.ok) return fail(r.detail);
      const e = r.rpc?.error;
      return r.status === 200 && e?.code === -32602 && r.rpc?.result === undefined ? pass("the unknown-Tool error (-32602)") : fail(`an unknown Tool answered ${r.status}${e === undefined ? " without the unknown-Tool error" : ` with code ${e.code}`}`);
    },
    withSignIn,
  ),
  scenario(
    "owner-tools-hidden",
    "Given the same Public Grant, when it calls an Owner Tool (tonic:write), then Cadence answers the unknown-Tool error, as for a Tool Tonic doesn't have",
    async (ctx) => {
      const r = await signedCall(ctx, "tools/call", { name: OWNER_TOOL, arguments: {} }, OWNER_TOOL);
      if (!r.ok) return fail(r.detail);
      const e = r.rpc?.error;
      return r.status === 200 && e?.code === -32602 && r.rpc?.result === undefined ? pass("the unknown-Tool error (-32602)") : fail(`an Owner Tool answered a Public Grant ${r.status}${e === undefined ? " without the unknown-Tool error" : ` with code ${e.code}`}`);
    },
    withSignIn,
  ),
]);
