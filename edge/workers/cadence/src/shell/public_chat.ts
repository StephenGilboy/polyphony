// PublicChat (OVT-0003, D-82): the door Overture's chat calls Motifs
// through. Its Scopes are Counterpoint's chat model set (D-91), computed
// here; its Subject is Counterpoint's chat Subject and its Grant is
// CHAT_GRANT (D-198). No method takes Scopes, a token or a Subject, so no
// chat bug or injected prompt can widen what it reaches.
//
// For every call, in order (each refusal wins over every later step):
//   1. the arguments' types, then (callTool) the Tool arguments: a JSON
//      object within MAX_REQUEST_BYTES, else the generic failure;
//   2. the environment and Cadence's config (and, for a call, the claim
//      keys): Unavailable;
//   3. Lockdown, asked of Fermata's lockdownState() every time (D-360,
//      FU-728): anything but "off", a throw or no answer in time is
//      Unavailable (fail closed);
//   4. the per-Grant limit for the chat Grant (CAD-0004): Unavailable when
//      it refuses or can't answer;
//   5. this isolate's registry snapshot (CAD-0007): no usable Health
//      policy is Unavailable; a list needs a usable snapshot (else
//      Unavailable) and shows routable Motifs' Tools only;
//   6. Counterpoint's one ordered chat check (chatCheckCall, D-60) against
//      the snapshot's routing table: a Tool the chat may not call is
//      Unknown tool. whether it exists or not; no snapshot or one too old,
//      or a Motif that can't take calls now, is Unavailable; no Motif is
//      contacted for any of these;
//   7. the shared callMotif, exactly as /mcp calls a Motif, but offering
//      no forms: the chat can't show one (CAD-0012), and never as a write:
//      the chat's Scope set holds no write Scope (D-91).
// readPage and readSource (CAD-0011) are Overture's page read: other rules, in page_read.ts.
// readDraft (FUG-0019) reads the draft behind a draft link by the same rules, in draft_read.ts.
// No last-used is written (the chat Grant is no one's). Each call writes
// one request line, marked as chat by code (log.ts door).
import { WorkerEntrypoint } from "cloudflare:workers";
import { chatModelScopes, visibleToolsAvailable } from "@polyphony/counterpoint";
import { registryUnavailable } from "../domain/errors.ts";
import { CHAT_GRANT, UNAVAILABLE, UNKNOWN_TOOL, chatArgs, chatOpen, chatRequestId } from "../domain/chat.ts";
import { MOTIF_TIMEOUT_MS } from "../domain/limits.ts";
import { mcpTools } from "../domain/listing.ts";
import { isFormResult } from "../domain/elicitation/answer.ts";
import { NO_FORMS } from "../domain/elicitation/offer.ts";
import { GENERIC_FAILURE, type McpCallResult } from "../domain/result.ts";
import { callMotif } from "./call_motif.ts";
import { checkGrantLimit } from "./grant_limit.ts";
import { keysFor } from "./keys.ts";
import { type CadenceOutcome, type RequestLog, newRequestLog, writeRequestLog } from "./log.ts";
import { type WaitUntil, configFor } from "./mcp.ts";
import { breakersFor, recordCall } from "./breakers.ts";
import { readDraft } from "./draft_read.ts";
import { askLockdown } from "./lockdown.ts";
import { readPage, readSource } from "./page_read.ts";
import { snapshotFor } from "./registry/snapshot.ts";

export type PublicChatOptions = {
  /** The Motif (and Lockdown) timeout; MOTIF_TIMEOUT_MS otherwise. Tests shorten it. */
  readonly motifTimeoutMs?: number;
};

/** PublicChat's methods over an explicit env (the entrypoint passes its own). */
export type PublicChatCore = {
  status(env: Record<string, unknown>): Promise<string>;
  listTools(env: Record<string, unknown>): Promise<string>;
  callTool(env: Record<string, unknown>, tool: string, argsJson: string, requestId: string): Promise<string>;
  /** A Page's Panels read for the public Viewer within `deadlineMs`, but for those whose Copy key is in `freshKeys` (CAD-0011): PageReadAnswer as JSON in UTF-8. */
  readPage(env: Record<string, unknown>, ctx: WaitUntil, blocksText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array>;
  /** A whole Page read from its source kind, under the same rules (CAD-0011, D-393): SourceReadAnswer as JSON in UTF-8. */
  readSource(env: Record<string, unknown>, ctx: WaitUntil, kind: string, argsText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array>;
  /** The draft that a draft link's secret opens (FUG-0019, D-463): DraftReadAnswer as JSON in UTF-8. */
  readDraft(env: Record<string, unknown>, ctx: WaitUntil, secret: string, deadlineMs: number, requestId: string): Promise<Uint8Array>;
};

type Refusal = { readonly outcome: CadenceOutcome; readonly reason: string };
type Gate = { readonly ok: true } | ({ readonly ok: false } & Refusal);

const CLOSED = JSON.stringify({ open: false });
const OPEN = JSON.stringify({ open: true });
const LIST_UNAVAILABLE = JSON.stringify({ error: "Unavailable." });

/** An answer as JSON in UTF-8. Bytes, not a string: a string with any character past Latin-1 crosses a binding at two bytes a character, which could pass the RPC limit. */
const bytesOf = (answer: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(answer));

/** The chat's OAuth scope string, or null when Counterpoint can't give it. */
function chatScopes(): string | null {
  const s = chatModelScopes();
  return s.ok ? s.value.join(" ") : null;
}

export function createPublicChat(options: PublicChatOptions = {}): PublicChatCore {
  const timeoutMs = options.motifTimeoutMs ?? MOTIF_TIMEOUT_MS;

  /** Whether Lockdown is off, by Fermata's answer; anything else (no binding, a throw, a timeout, an odd answer) is closed. */
  async function lockdownOff(env: Record<string, unknown>): Promise<boolean> {
    return chatOpen(await askLockdown(env, timeoutMs));
  }

  /** Steps 2 to 4: environment and config, Lockdown, the chat Grant's limit. */
  async function gate(env: Record<string, unknown>): Promise<Gate> {
    const environment = env["POLYPHONY_ENVIRONMENT"];
    if (environment !== "local" && environment !== "staging" && environment !== "production") return { ok: false, outcome: "refused", reason: "unavailable" };
    if (!configFor(env).ok) return { ok: false, outcome: "refused", reason: "config" };
    if (!(await lockdownOff(env))) return { ok: false, outcome: "lockdown", reason: "lockdown" };
    const limit = await checkGrantLimit(env, CHAT_GRANT);
    if ("unavailable" in limit) return { ok: false, outcome: "limit_unavailable", reason: "grant_limit" };
    if (!limit.allowed) return { ok: false, outcome: "limited", reason: "grant_limit" };
    return { ok: true };
  }

  /** Runs `body` with one request line for it, written however it ends. */
  async function logged<T>(env: Record<string, unknown>, method: string, requestId: unknown, failed: T, body: (log: RequestLog, started: number) => Promise<T>): Promise<T> {
    const started = Date.now();
    const log = newRequestLog(chatRequestId(requestId, () => crypto.randomUUID()), "chat");
    log.method = method;
    let out: T;
    try {
      out = await body(log, started);
      if (log.outcome === null) log.outcome = "ok";
    } catch (e) {
      log.outcome = "internal";
      log.reason = "exception";
      log.error = e;
      out = failed;
    }
    log.duration_ms = Date.now() - started;
    writeRequestLog(env, log);
    return out;
  }

  const refuse = (log: RequestLog, r: Refusal) => {
    log.outcome = r.outcome;
    log.reason = r.reason;
  };

  return {
    status(env) {
      return logged(env, "status", undefined, CLOSED, async (log) => {
        const open = await lockdownOff(env);
        if (!open) refuse(log, { outcome: "lockdown", reason: "lockdown" });
        return open ? OPEN : CLOSED;
      });
    },

    listTools(env) {
      return logged(env, "tools/list", undefined, LIST_UNAVAILABLE, async (log, started) => {
        const g = await gate(env);
        if (!g.ok) return refuse(log, g), LIST_UNAVAILABLE;
        const scopes = chatScopes();
        if (scopes === null) return refuse(log, { outcome: "internal", reason: "scopes" }), LIST_UNAVAILABLE;
        const view = await snapshotFor(env, started);
        if (!view.ok) return refuse(log, { outcome: "refused", reason: view.reason }), LIST_UNAVAILABLE;
        if (view.snapshot === null || view.freshness === "Unusable") return refuse(log, { outcome: "refused", reason: "registry_unavailable" }), LIST_UNAVAILABLE;
        const visible = visibleToolsAvailable(view.routing.manifests, view.snapshot.registry, scopes);
        if (!visible.ok) return refuse(log, { outcome: "internal", reason: `visible:${visible.error.type}` }), LIST_UNAVAILABLE;
        return JSON.stringify({ tools: mcpTools(visible.value) });
      });
    },

    async readPage(env, ctx, blocksText, deadlineMs, freshKeys, requestId) {
      return bytesOf(await readPage(env, ctx, blocksText, { deadlineMs, freshKeys, requestId }, timeoutMs));
    },

    async readSource(env, ctx, kind, argsText, deadlineMs, freshKeys, requestId) {
      return bytesOf(await readSource(env, ctx, kind, argsText, { deadlineMs, freshKeys, requestId }, timeoutMs));
    },

    async readDraft(env, ctx, secret, deadlineMs, requestId) {
      return bytesOf(await readDraft(env, ctx, secret, { deadlineMs, requestId }, timeoutMs));
    },

    async callTool(env, tool, argsJson, requestId) {
      const result = await logged<McpCallResult>(env, "tools/call", requestId, GENERIC_FAILURE, async (log, started) => {
        log.toolSent = true;
        if (typeof tool !== "string") return refuse(log, { outcome: "refused", reason: "tool_type" }), UNKNOWN_TOOL;
        const args = chatArgs(argsJson);
        if (!args.ok) return refuse(log, { outcome: "refused", reason: "args" }), GENERIC_FAILURE;
        const g = await gate(env);
        if (!g.ok) return refuse(log, g), UNAVAILABLE;
        const config = configFor(env);
        if (!config.ok) return refuse(log, { outcome: "refused", reason: "config" }), UNAVAILABLE;
        const keys = await keysFor(env, config.value);
        if (!keys.ok) return refuse(log, { outcome: "refused", reason: keys.reason }), UNAVAILABLE;
        const scopes = chatScopes();
        if (scopes === null) return refuse(log, { outcome: "internal", reason: "scopes" }), UNAVAILABLE;
        const view = await snapshotFor(env, started);
        if (!view.ok) return refuse(log, { outcome: "refused", reason: view.reason }), UNAVAILABLE;
        const ctx = { issuer: config.value.issuer, grant: CHAT_GRANT, request: log.request_id, token_scopes: scopes };
        // D-60's one ordered check (D-392): Lockdown was answered above (off), so the gate holds it off.
        const callGate = { lockedDown: false, snapshot: view.snapshot ?? undefined, breakers: breakersFor(env) };
        const allowed = view.routing.motifs.chatCheckCall(ctx, tool, Math.floor(started / 1000), callGate, view.policy);
        if (!allowed.ok && (registryUnavailable(allowed.error) || allowed.error.type === "MotifUnavailable")) {
          return refuse(log, { outcome: "refused", reason: allowed.error.type === "MotifUnavailable" ? "motif_unavailable" : "registry_unavailable" }), UNAVAILABLE;
        }
        if (!allowed.ok) return refuse(log, { outcome: "refused", reason: `claims:${allowed.error.type}` }), UNKNOWN_TOOL;
        // Counterpoint matched the Tool to a bound Motif, so both may be named now.
        log.motif = allowed.value.motif;
        log.tool = tool;
        const binding = view.routing.bindingOf.get(allowed.value.motif);
        if (binding === undefined) return refuse(log, { outcome: "internal", reason: "binding" }), GENERIC_FAILURE;
        const { result, failure } = await callMotif(env, binding, allowed.value, args.args, NO_FORMS, log, keys.signer, timeoutMs, false, null);
        // Shared with /mcp: one isolate's breakers per env object, whichever door the call came through.
        if (failure !== "not_called" && view.snapshot !== null) recordCall(env, allowed.value.motif, failure, Math.floor(Date.now() / 1000), view.snapshot.registry.version, view.policy);
        // NO_FORMS means a form is never shown here; the check keeps the chat's answer a text result whatever changes.
        return isFormResult(result) ? GENERIC_FAILURE : result;
      });
      return JSON.stringify(result);
    },
  };
}

const core = createPublicChat();

/** The entrypoint Overture binds (only Overture: test/node/public_chat_binding.test.ts). */
export class PublicChat extends WorkerEntrypoint<Record<string, unknown>> {
  async status(): Promise<string> {
    return core.status(this.env);
  }
  async listTools(): Promise<string> {
    return core.listTools(this.env);
  }
  async callTool(tool: string, argsJson: string, requestId: string): Promise<string> {
    return core.callTool(this.env, tool, argsJson, requestId);
  }
  async readPage(blocksText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array> {
    return core.readPage(this.env, this.ctx, blocksText, deadlineMs, freshKeys, requestId);
  }
  async readSource(kind: string, argsText: string, deadlineMs: number, freshKeys: readonly string[], requestId: string): Promise<Uint8Array> {
    return core.readSource(this.env, this.ctx, kind, argsText, deadlineMs, freshKeys, requestId);
  }
  async readDraft(secret: string, deadlineMs: number, requestId: string): Promise<Uint8Array> {
    return core.readDraft(this.env, this.ctx, secret, deadlineMs, requestId);
  }
}
