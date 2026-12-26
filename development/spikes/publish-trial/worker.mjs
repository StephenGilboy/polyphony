// Throwaway trial Worker: does claude.ai show a form from a connector, in a
// chat and in a project thread? It holds only made-up words, has no bindings to
// data, touches no Polyphony code, and answers 410 after EXPIRES_AT.
// Vars: TRIAL_SECRET (Worker secret, 32+ characters), EXPIRES_AT (epoch ms).
// Everything but /<secret>/mcp and /<secret>/draft answers 404.
// Read 2026-12-26: https://claude.com/docs/connectors/building/elicitation.md
const NEW = "2026-07-28";
const OLD = ["2025-11-25", "2025-06-18", "2025-03-26"];
const STATE_MS = 10 * 60 * 1000;
const MAX_BODY = 64 * 1024;
const INFO = { name: "publish-trial", version: "0.1.0" };
const PROTO = "io.modelcontextprotocol/protocolVersion";
const CAPS = "io.modelcontextprotocol/clientCapabilities";
const CLIENT = "io.modelcontextprotocol/clientInfo";

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
// Isolates share no memory, so the state is signed, not stored. A state can be
// used again until it is too old: fine here, because nothing is ever published.
const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const key = (secret) => crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const sign = async (secret, text) => `${text}.${b64(await crypto.subtle.sign("HMAC", await key(secret), enc.encode(text)))}`;
async function openState(secret, state) {
  const [name, at] = String(state).split(".");
  return (await sign(secret, `${name}.${at}`)) === state ? { name, at: Number(at) } : null;
}
const NONE = { type: "object", properties: {}, additionalProperties: false };
const tool = (name, title, description, readOnly) => ({
  name, title, description, inputSchema: NONE,
  annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
});
const TOOLS = [
  tool("trial_draft", "Trial: show the draft link", "Gives the link to a made-up draft. Show the person the link. Takes no arguments.", true),
  tool("trial_publish_button", "Trial: publish, buttons only", "Trial only, publishes nothing. Asks the person to confirm with a form that has no fields. Takes no arguments.", false),
  tool("trial_publish_choice", "Trial: publish, with a choice", "Trial only, publishes nothing. Asks the person to confirm with a form that has one choice. Takes no arguments.", false),
];

const message = (base) => `Publish this post? "Building the Motif kit". New post, 640 words, 2 links. Read the draft: ${base}/draft`;
const FORMS = {
  trial_publish_button: { type: "object", properties: {} },
  trial_publish_choice: {
    type: "object",
    properties: { answer: { type: "string", title: "Your answer", oneOf: [{ const: "publish", title: "Publish" }, { const: "not_now", title: "Not now" }] } },
    required: ["answer"],
  },
};

async function callTool(base, secret, params, version, caps) {
  const plain = (text, isError = false) => ({ content: [{ type: "text", text }], isError });
  const { name } = params;
  if (name === "trial_draft") return plain(`The made-up draft is ready to read: ${base}/draft`);
  if (!Object.hasOwn(FORMS, name)) return null;
  const e = caps?.elicitation;
  const forms = version === NEW && e && typeof e === "object" && (Object.keys(e).length === 0 || "form" in e);
  if (params.requestState === undefined) {
    if (!forms) {
      log(`RESULT ${name}: no form possible (protocol ${version}, elicitation ${JSON.stringify(e ?? null)})`);
      return plain("TRIAL: this app didn't say it can show a form, so nothing was asked.");
    }
    const state = await sign(secret, `${name}.${Date.now()}`);
    log(`ASKED ${name}`);
    return { resultType: "input_required", requestState: state, inputRequests: { publish: { method: "elicitation/create", params: { mode: "form", message: message(base), requestedSchema: FORMS[name] } } } };
  }
  const open = await openState(secret, params.requestState);
  if (!open || open.name !== name || Date.now() - open.at > STATE_MS) {
    log(`RESULT ${name}: unknown or old request`);
    return plain("TRIAL: that request is unknown or too old.", true);
  }
  const r = params.inputResponses?.publish;
  const action = ["accept", "decline", "cancel"].includes(r?.action) ? r.action : "none";
  const answer = ["publish", "not_now"].includes(r?.content?.answer) ? r.content.answer : "none";
  log(`RESULT ${name}: action=${action} answer=${answer} after ${((Date.now() - open.at) / 1000).toFixed(1)}s`);
  const yes = action === "accept" && (name === "trial_publish_button" || answer === "publish");
  return plain(yes ? "TRIAL: the person said yes. (Nothing was published. This is only a trial.)" : `TRIAL: not published. The person's answer was: ${action === "accept" ? answer : action}.`);
}

async function rpc(base, secret, header, msg) {
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};
  const meta = params._meta ?? {};
  const version = meta[PROTO] ?? header ?? "unstated";
  const caps = meta[CAPS];
  if (id === undefined) { log(`notification ${String(method).slice(0, 40)}`); return null; }
  const err = (code, m, data) => ({ jsonrpc: "2.0", id, error: { code, message: m, ...(data ? { data } : {}) } });
  const ok = (result) => ({ jsonrpc: "2.0", id, result: version === NEW ? { resultType: "complete", ...result, _meta: { "io.modelcontextprotocol/serverInfo": INFO } } : result });
  const who = meta[CLIENT] ?? params.clientInfo;
  log(`${String(method).slice(0, 40)} protocol=${String(method === "initialize" ? params.protocolVersion : version).slice(0, 20)} client=${String(who?.name ?? "?").slice(0, 40)} elicitation=${JSON.stringify((caps ?? params.capabilities)?.elicitation ?? null)}`);
  if (method === "initialize") {
    const v = OLD.includes(params.protocolVersion) ? params.protocolVersion : OLD[0];
    return { jsonrpc: "2.0", id, result: { protocolVersion: v, capabilities: { tools: {} }, serverInfo: INFO } };
  }
  if (meta[PROTO] !== undefined && meta[PROTO] !== NEW) return err(-32022, "Unsupported protocol version", { supported: [NEW, ...OLD], requested: meta[PROTO] });
  if (method === "server/discover") return ok({ supportedVersions: [NEW, ...OLD], capabilities: { tools: {} } });
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok(version === NEW ? { tools: TOOLS, ttlMs: 0, cacheScope: "private" } : { tools: TOOLS });
  if (method === "tools/call") {
    const result = await callTool(base, secret, params, version, caps);
    return result ? ok(result) : err(-32602, "Unknown tool");
  }
  return err(-32601, "Method not found");
}

const DRAFT = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Draft. Not published.</title><body style="font:18px/1.6 monospace;max-width:40rem;margin:2rem auto;padding:0 1rem"><p><strong>Draft. Not published.</strong></p><h1>Building the Motif kit</h1><p>This is a made-up draft for a trial. Nothing here is real, and nothing will be published.</p><p>To answer, go back to your chat.</p></body></html>`;

async function handle(req, env) {
  const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" };
  const send = (status, type, body = null) => new Response(body, { status, headers: { ...headers, ...(type ? { "content-type": type } : {}) } });
  const secret = env.TRIAL_SECRET;
  if (typeof secret !== "string" || secret.length < 32) return send(404);
  if (!(Date.now() < Number(env.EXPIRES_AT))) return send(410);
  const { origin, pathname } = new URL(req.url);
  const base = `${origin}/${secret}`;
  if (pathname === `/${secret}/draft` && req.method === "GET") return send(200, "text/html; charset=utf-8", DRAFT);
  if (pathname !== `/${secret}/mcp`) return send(404);
  if (req.method !== "POST") return send(405);
  if (!(Number(req.headers.get("content-length") ?? 0) <= MAX_BODY)) return send(413);
  const text = await req.text();
  if (text.length > MAX_BODY) return send(413);
  let msg;
  try { msg = JSON.parse(text); } catch { return send(400); }
  if (msg === null || typeof msg !== "object" || Array.isArray(msg)) return send(400);
  const body = await rpc(base, secret, req.headers.get("mcp-protocol-version"), msg);
  return body === null ? send(202) : send(200, "application/json", JSON.stringify(body));
}

// Logs each request with its answer: the secret is masked, and only whether a sign-in was sent.
export default {
  async fetch(req, env) {
    const res = await handle(req, env);
    const path = new URL(req.url).pathname.replaceAll(env.TRIAL_SECRET || "\0", "<secret>").slice(0, 80);
    log(`HTTP ${req.method} ${path} -> ${res.status} sign-in=${req.headers.has("authorization") ? "sent" : "none"}`);
    return res;
  },
};
