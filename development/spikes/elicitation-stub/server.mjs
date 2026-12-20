#!/usr/bin/env node
// Throwaway stub MCP server for CTR-0010's HUMAN check (not for main).
//
// It speaks only MCP 2026-07-28 and has one Tool, confirm_demo, which asks
// for a form through the Multi Round-Trip Requests pattern: the first call
// answers resultType "input_required" with one elicitation/create (form mode)
// and an opaque requestState; the client shows the form, then retries the
// same call with inputResponses and the requestState; the stub checks both
// and answers a plain result that names what came back.
//
// No dependencies (Node 18 or newer). Every request is logged to stdout so
// the person running it can see which protocol era the client spoke.
//
//   node server.mjs                 HTTP on 127.0.0.1:3917, endpoint /mcp
//   node server.mjs --port 4000     another port
//   node server.mjs --stdio         newline-delimited JSON-RPC on stdin/stdout
//                                   (logs go to stderr)
//
// Spec read 2026-12-20: modelcontextprotocol.io/specification/2026-07-28
// (basic/patterns/mrtr, client/elicitation, basic/transports/streamable-http,
// basic/versioning, server/discover, server/tools).

import { createServer } from "node:http";
import { randomBytes } from "node:crypto";

export const VERSION = "2026-07-28";
const SERVER_INFO = { name: "elicit-stub", version: "0.1.0" };
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;

const RPC = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
};

const TOOL = {
  name: "confirm_demo",
  title: "Confirm a demo (elicitation check)",
  description:
    "Asks the person, in a form, to confirm a made-up demo item. Used only to check that this client can complete an MCP form elicitation round trip. Call it with no arguments.",
  inputSchema: { type: "object", additionalProperties: false },
};

// The form: only flat primitives, as CTR-0010 will allow (a boolean with a
// default, a titled single-select enum, a short string). No URL anywhere.
const FORM = {
  method: "elicitation/create",
  params: {
    mode: "form",
    message:
      "elicit-stub asks: please confirm the demo item below.\n\nDemo item: \"Run the full local gate before pushing.\"\n\nTick Confirm and pick an audience, then accept.",
    requestedSchema: {
      type: "object",
      properties: {
        confirm: { type: "boolean", title: "Confirm", description: "Tick to confirm the demo item", default: false },
        audience: {
          type: "string",
          title: "Audience",
          oneOf: [
            { const: "public", title: "Public" },
            { const: "owner", title: "Only me" },
          ],
          default: "owner",
        },
        note: { type: "string", title: "Note (optional)", maxLength: 80 },
      },
      required: ["confirm", "audience"],
    },
  },
};

/** Opaque handles the stub issued: handle -> { expires, used }. Single use. */
const issued = new Map();

let log = (line) => process.stdout.write(`${line}\n`);

function stamp() {
  return new Date().toISOString().slice(11, 19);
}

function ok(id, result) {
  return { jsonrpc: "2.0", id, result: { resultType: "complete", ...result, _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO } } };
}

function fail(id, code, message, data) {
  const error = data === undefined ? { code, message } : { code, message, data };
  return id === undefined ? { jsonrpc: "2.0", error } : { jsonrpc: "2.0", id, error };
}

function text(id, body, isError = false) {
  return ok(id, { content: [{ type: "text", text: body }], isError });
}

function decodeHeader(value) {
  if (typeof value !== "string") return value;
  const m = /^=\?base64\?(.*)\?=$/.exec(value);
  return m ? Buffer.from(m[1], "base64").toString("utf8") : value;
}

/**
 * Handles one JSON-RPC message. `headers` is null on stdio. Answers
 * { status, body } where body is null for a notification (HTTP 202).
 */
export function handle(msg, headers, now = Date.now()) {
  if (msg === null || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return { status: 400, body: fail(undefined, RPC.invalidRequest, "Invalid request") };
  }
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};
  const meta = params._meta && typeof params._meta === "object" ? params._meta : {};
  const version = meta["io.modelcontextprotocol/protocolVersion"];
  const client = meta["io.modelcontextprotocol/clientInfo"];
  const caps = meta["io.modelcontextprotocol/clientCapabilities"];
  const who = client ? `${client.name ?? "?"} ${client.version ?? "?"}` : "no clientInfo";

  if (id === undefined) {
    log(`${stamp()} notification ${method} (${who}) - ignored`);
    return { status: 202, body: null };
  }

  if (method === "initialize") {
    log(`${stamp()} LEGACY CLIENT: initialize from ${params.clientInfo?.name ?? "?"} ${params.clientInfo?.version ?? "?"}, protocolVersion ${params.protocolVersion ?? "?"}. This stub speaks only ${VERSION}; the check fails here.`);
    return { status: 400, body: fail(id, RPC.unsupportedVersion, `Unsupported protocol version: this server speaks only ${VERSION}`, { supported: [VERSION], requested: params.protocolVersion ?? null }) };
  }

  if (headers) {
    const hv = headers["mcp-protocol-version"];
    const hm = headers["mcp-method"];
    if (hv === undefined || hm === undefined) {
      log(`${stamp()} ${method}: missing MCP-Protocol-Version or Mcp-Method header (${who})`);
      return { status: 400, body: fail(id, RPC.headerMismatch, "Header mismatch: required MCP-Protocol-Version and Mcp-Method headers") };
    }
    if (hv !== version || hm !== method) {
      log(`${stamp()} ${method}: header/body mismatch (header ${hv}/${hm}, body ${version}/${method})`);
      return { status: 400, body: fail(id, RPC.headerMismatch, "Header mismatch: MCP-Protocol-Version or Mcp-Method differs from the body") };
    }
    if (method === "tools/call" && decodeHeader(headers["mcp-name"]) !== params.name) {
      log(`${stamp()} tools/call: Mcp-Name header differs from params.name`);
      return { status: 400, body: fail(id, RPC.headerMismatch, "Header mismatch: Mcp-Name differs from params.name") };
    }
  }
  if (typeof version !== "string" || caps === undefined || caps === null || typeof caps !== "object") {
    log(`${stamp()} ${method}: no per-request _meta (protocolVersion/clientCapabilities) from ${who}`);
    return { status: 400, body: fail(id, RPC.invalidParams, "Missing required _meta fields") };
  }
  if (version !== VERSION) {
    log(`${stamp()} ${method}: protocol ${version} not supported (${who})`);
    return { status: 400, body: fail(id, RPC.unsupportedVersion, "Unsupported protocol version", { supported: [VERSION], requested: version }) };
  }

  log(`${stamp()} ${method} from ${who}, protocol ${version}, elicitation capability: ${JSON.stringify(caps.elicitation ?? null)}`);

  switch (method) {
    case "server/discover":
      return { status: 200, body: ok(id, { supportedVersions: [VERSION], capabilities: { tools: {} }, instructions: "Test server: call confirm_demo to check form elicitation." }) };
    case "tools/list":
      return { status: 200, body: ok(id, { tools: [TOOL] }) };
    case "ping":
      return { status: 200, body: ok(id, {}) };
    case "tools/call":
      return { status: 200, body: confirmDemo(id, params, caps, who, version, now) };
    default:
      return { status: 404, body: fail(id, RPC.methodNotFound, `Method not found: ${method}`) };
  }
}

function confirmDemo(id, params, caps, who, version, now) {
  if (params.name !== TOOL.name) return fail(id, RPC.invalidParams, `Unknown tool: ${String(params.name)}`);
  const form = caps.elicitation;
  const formOk = form && typeof form === "object" && (Object.keys(form).length === 0 || "form" in form);

  if (params.requestState === undefined && params.inputResponses === undefined) {
    if (!formOk) {
      log(`${stamp()} RESULT: FAIL - ${who} did not declare form elicitation, so no form was sent`);
      return text(id, `ELICIT-STUB RESULT: FAIL. Client ${who} (protocol ${version}) declared no form elicitation capability, so the stub could not ask for a form.`, true);
    }
    for (const [h, s] of issued) if (s.expires <= now) issued.delete(h);
    const handle = randomBytes(16).toString("base64url");
    issued.set(handle, { expires: now + STATE_TTL_MS, used: false });
    log(`${stamp()} step 1: answered input_required with a form (requestState ${handle.slice(0, 6)}...)`);
    return { jsonrpc: "2.0", id, result: { resultType: "input_required", inputRequests: { confirm: FORM }, requestState: handle, _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO } } };
  }

  const state = typeof params.requestState === "string" ? issued.get(params.requestState) : undefined;
  if (!state || state.used || state.expires <= now) {
    log(`${stamp()} RESULT: FAIL - retry carried an unknown, used or expired requestState`);
    return text(id, "ELICIT-STUB RESULT: FAIL. The retry's requestState is not one this stub issued, or it was already used or expired. Call confirm_demo again from the start.", true);
  }
  state.used = true;
  const answer = params.inputResponses?.confirm;
  if (!answer || typeof answer !== "object") {
    log(`${stamp()} RESULT: FAIL - retry had the requestState but no inputResponses.confirm`);
    return text(id, `ELICIT-STUB RESULT: FAIL. Client ${who} retried with the requestState but without an answer under inputResponses.confirm.`, true);
  }
  const content = answer.content && typeof answer.content === "object" ? answer.content : {};
  const summary = `action=${answer.action} confirm=${JSON.stringify(content.confirm)} audience=${JSON.stringify(content.audience)} note=${JSON.stringify(content.note ?? null)}`;
  const extra = Object.keys(params.inputResponses).filter((k) => k !== "confirm");
  log(`${stamp()} step 2: retry received: ${summary}${extra.length ? ` (ignored unknown keys: ${extra.join(", ")})` : ""}`);
  const pass = answer.action === "accept" && content.confirm === true && (content.audience === "public" || content.audience === "owner");
  const verdict = pass ? "PASS" : answer.action === "accept" ? "PARTIAL (accepted, but Confirm was not ticked or the audience is missing)" : `NOT ACCEPTED (${answer.action})`;
  log(`${stamp()} RESULT: ${verdict} - client ${who}, protocol ${version}`);
  return text(id, `ELICIT-STUB RESULT: ${verdict}. Client ${who}, protocol ${version}. Round trip: input_required -> form -> retry with inputResponses and requestState. Answer: ${summary}.`);
}

function serveHttp(port) {
  const server = createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) {
      res.writeHead(403).end();
      return;
    }
    if (req.url !== "/mcp") {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found\n");
      return;
    }
    if (req.method !== "POST") {
      log(`${stamp()} ${req.method} /mcp -> 405 (no GET stream or sessions on ${VERSION})`);
      res.writeHead(405, { allow: "POST" }).end();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) req.destroy();
      else chunks.push(c);
    });
    req.on("end", () => {
      let msg;
      try {
        msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify(fail(undefined, RPC.parse, "Parse error")));
        return;
      }
      const { status, body } = handle(msg, req.headers);
      if (body === null) res.writeHead(status).end();
      else res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  server.listen(port, "127.0.0.1", () => {
    log(`elicit-stub listening on http://localhost:${port}/mcp (MCP ${VERSION} only). Ctrl-C to stop.`);
  });
}

function serveStdio() {
  log = (line) => process.stderr.write(`${line}\n`);
  log(`elicit-stub on stdio (MCP ${VERSION} only)`);
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        process.stdout.write(`${JSON.stringify(fail(undefined, RPC.parse, "Parse error"))}\n`);
        continue;
      }
      const { body } = handle(msg, null);
      if (body !== null) process.stdout.write(`${JSON.stringify(body)}\n`);
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes("--stdio")) serveStdio();
  else {
    const i = args.indexOf("--port");
    serveHttp(i >= 0 ? Number(args[i + 1]) : 3917);
  }
}
