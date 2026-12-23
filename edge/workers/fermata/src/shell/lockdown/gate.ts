// Lockdown's gate (FER-0009 PR 4, D-360): one read of Lockdown's rows,
// asked of Counterpoint, before the library or any other read. Lockdown on,
// or unreadable, is 503 with Retry-After: the paused page for a person,
// {"error":"locked"} for a client. A token request whose Lockdown read
// failed is told to try again (FU-944). Nothing a client sent is logged.
import { type LockdownRequest, lockdownAllows } from "@polyphony/counterpoint";
import { LOCKDOWN_RETRY_AFTER_SECONDS, LOCKED_JSON, pausedAs, renderPaused } from "../../domain/lockdown/gate.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { pagesFor } from "../pages.ts";
import type { FermataLog } from "../oauth/log.ts";
import { tryAgain, unavailableNow } from "../oauth/respond.ts";
import { type D1Database, lockdownRead } from "../storage/index.ts";

const RETRY = { "retry-after": String(LOCKDOWN_RETRY_AFTER_SECONDS) };

async function paused(request: LockdownRequest, env: Readonly<Record<string, unknown>>): Promise<Response> {
  if (pausedAs(request) === "json") return new Response(LOCKED_JSON, { status: 503, headers: { "content-type": "application/json", "cache-control": "no-store", ...RETRY } });
  const p = await pagesFor(env);
  if (p === null) return unavailableNow();
  return new Response(renderPaused(p.shell), { status: 503, headers: { ...pageHeaders(p.config.hsts), ...RETRY } });
}

/** null when `asked`, a request of kind `request`, may go on; otherwise the answer. */
export async function lockdownGate(asked: Request, request: LockdownRequest, env: Readonly<Record<string, unknown>>, db: D1Database, log: FermataLog): Promise<Response | null> {
  const read = await lockdownRead(db);
  const verdict = read.ok ? lockdownAllows(read.value, request) : null;
  if (verdict !== null && verdict.ok && verdict.value === "Allow") return null;
  if (verdict === null || !verdict.ok) {
    log.problem("lockdown_read_failed", { reason: request });
    if (request === "Token") return tryAgain(asked);
  } else log.event("lockdown_refused", { reason: request });
  return paused(request, env);
}
