// The capture store's reader (INFRA-0007, D-280; security 1, 2 and 5):
// POST /_mail-capture/take with {"since": <ms>}. The request's path,
// method, media type and declared size are checked first (fixed answers
// that say nothing about the store), then the Access assertion, then that
// it is CI's own service token, then the body, then the store's read-once
// take. Every refusal by Access or identity is the same 403. Answers are
// no-store and nosniff; nothing logs a link or a header value.
import { accessGate, type FetchCerts } from "@polyphony/access-gate";
import { MAX_TAKE_BODY_BYTES } from "../domain/limits.ts";
import { admit, readerConfig, takeBody, takeHead } from "../domain/reader.ts";
import { readBounded } from "./bounded.ts";
import { type CaptureStoreNamespace, captureStore } from "./store.ts";

export interface ReaderEnv {
  readonly ACCESS_TEAM_DOMAIN?: unknown;
  readonly ACCESS_AUD?: unknown;
  readonly ACCESS_CI_CLIENT_ID?: unknown;
  readonly CAPTURE_STORE: CaptureStoreNamespace;
}

const HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };

export const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: HEADERS });

const FORBIDDEN = { error: "forbidden" };

export function reader(fetchCerts: FetchCerts, now: () => number) {
  const gate = accessGate(fetchCerts);
  return async function read(request: Request, env: ReaderEnv): Promise<Response> {
    const head = takeHead({
      method: request.method,
      path: new URL(request.url).pathname,
      contentType: request.headers.get("content-type"),
      contentLength: request.headers.get("content-length"),
    });
    if (head !== null) return answer(head.status, { error: head.error });
    const config = readerConfig(env as unknown as Record<string, unknown>);
    if (config === null) return answer(403, FORBIDDEN);
    const g = await gate(request, config, now());
    if (!g.ok || !admit(g.identity, config.ciClientId)) return answer(403, FORBIDDEN);
    const body = request.body === null ? new Uint8Array() : await readBounded(request.body, MAX_TAKE_BODY_BYTES);
    if (body === null) return answer(413, { error: "too_large" });
    const at = now();
    const take = takeBody(new TextDecoder("utf-8").decode(body), at);
    if (!take.ok) return answer(take.status, { error: take.error });
    return answer(200, { messages: await captureStore(env.CAPTURE_STORE).take(take.since, at) });
  };
}
