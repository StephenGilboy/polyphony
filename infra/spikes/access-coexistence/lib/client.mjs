// Step 7 of the probe run (INFRA-0005): the known-good MCP client, the
// TypeScript SDK with the owner token's headers in requestInit (the SDK
// sends them on discovery, registration and token requests too). It runs
// discovery, registration, PKCE authorization, the token request and
// tools/list against the staging host. The authorization redirect is
// followed here with the same headers instead of a browser (step 8, Claude
// Code, covers a browser). Prints step names and the tool list, never a
// header, code or token.
//
// Usage: node lib/client.mjs <origin>
// Environment: PROBE_OWNER_CLIENT_ID, PROBE_OWNER_CLIENT_SECRET.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";

const origin = process.argv[2];
const headers = { "CF-Access-Client-Id": process.env.PROBE_OWNER_CLIENT_ID ?? "", "CF-Access-Client-Secret": process.env.PROBE_OWNER_CLIENT_SECRET ?? "" };
if (!origin || !headers["CF-Access-Client-Id"] || !headers["CF-Access-Client-Secret"]) { console.error("usage: PROBE_OWNER_CLIENT_ID=.. PROBE_OWNER_CLIENT_SECRET=.. node lib/client.mjs <origin>"); process.exit(2); }

const REDIRECT = "http://127.0.0.1:8976/callback";
let code = null;
const store = {};
const provider = {
  get redirectUrl() { return REDIRECT; },
  get clientMetadata() { return { client_name: "polyphony-access-probe", redirect_uris: [REDIRECT], grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none", scope: "probe" }; },
  clientInformation: () => store.client,
  saveClientInformation: (c) => { store.client = c; console.log("client: registered"); },
  tokens: () => store.tokens,
  saveTokens: (t) => { store.tokens = t; console.log("client: token issued"); },
  saveCodeVerifier: (v) => { store.verifier = v; },
  codeVerifier: () => store.verifier,
  async redirectToAuthorization(url) {
    const res = await fetch(url, { headers, redirect: "manual" });
    const loc = res.headers.get("location");
    code = loc ? new URL(loc).searchParams.get("code") : null;
    console.log(`client: authorization answered ${res.status}${code ? " with a code" : " without a code"}`);
  },
};

const transport = () => new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers }, authProvider: provider });
const client = new Client({ name: "polyphony-access-probe", version: "0.0.0" });
let t = transport();
try {
  await client.connect(t);
} catch (e) {
  if (!(e instanceof UnauthorizedError) || !code) { console.log(`client: FAIL: ${e?.constructor?.name ?? "error"} before authorization completed`); process.exit(1); }
  await t.finishAuth(code);
  t = transport();
  await client.connect(t);
}
const { tools } = await client.listTools();
console.log(`client: tools/list returned ${tools.map((x) => x.name).join(", ") || "nothing"}`);
await client.close();
process.exit(tools.some((x) => x.name === "probe_noop") ? 0 : 1);
