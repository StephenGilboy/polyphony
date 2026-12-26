#!/usr/bin/env node
// Throwaway trial server: does claude.ai show a form from a connector, in a
// chat and in a project thread? It holds only made-up words, stores nothing,
// touches no Polyphony code or data, and stops itself after two hours.
//   node trial.mjs [--port 3918]
// Listens on 127.0.0.1 only. Everything but /<secret>/... answers 404.
// Read 2026-12-26: https://claude.com/docs/connectors/building/elicitation.md
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

const NEW = "2026-07-28";
const OLD = ["2025-11-25", "2025-06-18", "2025-03-26"];
const LIFE_MS = 2 * 60 * 60 * 1000;
const STATE_MS = 10 * 60 * 1000;
const MAX_BODY = 64 * 1024;
const MAX_REQUESTS = 2000;
const INFO = { name: "publish-trial", version: "0.1.0" };
const PROTO = "io.modelcontextprotocol/protocolVersion";
const CAPS = "io.modelcontextprotocol/clientCapabilities";
const CLIENT = "io.modelcontextprotocol/clientInfo";

const args = process.argv.slice(2);
const port = args.includes("--port") ? Number(args[args.indexOf("--port") + 1]) : 3918;
const secret = process.env.TRIAL_SECRET ?? randomBytes(24).toString("base64url");
const issued = new Map();
let requests = 0;

const log = (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`);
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

const base = (req) => `https://${req.headers["x-forwarded-host"] ?? req.headers.host}/${secret}`;
const message = (req) => `Publish this post? "Building the Motif kit". New post, 640 words, 2 links. Read the draft: ${base(req)}/draft`;
const FORMS = {
  trial_publish_button: { type: "object", properties: {} },
  trial_publish_choice: {
    type: "object",
    properties: { answer: { type: "string", title: "Your answer", oneOf: [{ const: "publish", title: "Publish" }, { const: "not_now", title: "Not now" }] } },
    required: ["answer"],
  },
};

function callTool(req, params, version, caps) {
  const plain = (text, isError = false) => ({ content: [{ type: "text", text }], isError });
  const { name } = params;
  if (name === "trial_draft") return plain(`The made-up draft is ready to read: ${base(req)}/draft`);
  if (!Object.hasOwn(FORMS, name)) return null;
  const e = caps?.elicitation;
  const forms = version === NEW && e && typeof e === "object" && (Object.keys(e).length === 0 || "form" in e);
  if (params.requestState === undefined) {
    if (!forms) {
      log(`RESULT ${name}: no form possible (protocol ${version}, elicitation ${JSON.stringify(e ?? null)})`);
      return plain("TRIAL: this app didn't say it can show a form, so nothing was asked.");
    }
    const state = randomBytes(16).toString("base64url");
    issued.set(state, { name, at: Date.now() });
    log(`ASKED ${name} ${state.slice(0, 6)}`);
    return { resultType: "input_required", requestState: state, inputRequests: { publish: { method: "elicitation/create", params: { mode: "form", message: message(req), requestedSchema: FORMS[name] } } } };
  }
  const open = issued.get(params.requestState);
  issued.delete(params.requestState);
  if (!open || open.name !== name || Date.now() - open.at > STATE_MS) {
    log(`RESULT ${name}: unknown, used or old request`);
    return plain("TRIAL: that request is unknown, used or too old.", true);
  }
  const r = params.inputResponses?.publish;
  const action = ["accept", "decline", "cancel"].includes(r?.action) ? r.action : "none";
  const answer = ["publish", "not_now"].includes(r?.content?.answer) ? r.content.answer : "none";
  log(`RESULT ${name}: action=${action} answer=${answer} after ${((Date.now() - open.at) / 1000).toFixed(1)}s`);
  const yes = action === "accept" && (name === "trial_publish_button" || answer === "publish");
  return plain(yes ? "TRIAL: the person said yes. (Nothing was published. This is only a trial.)" : `TRIAL: not published. The person's answer was: ${action === "accept" ? answer : action}.`);
}

function rpc(req, msg) {
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};
  const meta = params._meta ?? {};
  const version = meta[PROTO] ?? req.headers["mcp-protocol-version"] ?? "unstated";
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
    const result = callTool(req, params, version, caps);
    return result ? ok(result) : err(-32602, "Unknown tool");
  }
  return err(-32601, "Method not found");
}

const DRAFT = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Draft. Not published.</title><body style="font:18px/1.6 monospace;max-width:40rem;margin:2rem auto;padding:0 1rem"><p><strong>Draft. Not published.</strong></p><h1>Building the Motif kit</h1><p>This is a made-up draft for a trial. Nothing here is real, and nothing will be published.</p><p>To answer, go back to your chat.</p></body></html>`;

// Every request with its answer: the path with the secret masked and cut, and whether a sign-in was sent, never its value.
const server = createServer((req, res) => {
  res.on("finish", () => log(`HTTP ${req.method} ${String(req.url).replaceAll(secret, "<secret>").slice(0, 80)} -> ${res.statusCode} sign-in=${req.headers.authorization ? "sent" : "none"} accept=${String(req.headers.accept ?? "-").slice(0, 60)}`));
  const send = (status, type, body) => res.writeHead(status, { ...(type ? { "content-type": type } : {}), "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" }).end(body);
  if (++requests > MAX_REQUESTS) return send(429);
  if (req.url === `/${secret}/draft` && req.method === "GET") { log("draft page opened"); return send(200, "text/html; charset=utf-8", DRAFT); }
  if (req.url !== `/${secret}/mcp`) return send(404);
  if (req.method !== "POST") return send(405);
  const chunks = [];
  let size = 0;
  req.on("data", (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
  req.on("end", () => {
    let msg;
    try { msg = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400); }
    if (msg === null || typeof msg !== "object" || Array.isArray(msg)) return send(400);
    const body = rpc(req, msg);
    return body === null ? send(202) : send(200, "application/json", JSON.stringify(body));
  });
});
server.listen(port, "127.0.0.1", () => log(`listening on 127.0.0.1:${port}, path /${secret}/mcp. Stops by itself in two hours.`));
setTimeout(() => { log("two hours are up, stopping"); process.exit(0); }, LIFE_MS);
