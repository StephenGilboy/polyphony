// FER-0004's Workers-pool harness: Fermata's app built with the testkit's
// sign-in (the test entry; production's entry point uses the seam module
// that refuses every authorization), a fresh env object per test (startup
// and the OAuth server are kept per env object), real local D1 and KV, the
// scripted client, and the TokenAuthority entrypoint.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { testClient } from "@polyphony/testkit/fermata/client";
import { testSignIn } from "@polyphony/testkit/fermata/sign-in";
import { fermataApp } from "../../src/shell/oauth/app.ts";
import { TokenAuthority } from "../../src/shell/oauth/authority.ts";
import { type Env, oauthOf } from "../fixtures/config.ts";
import { envWith } from "../helpers.ts";
import { db, rows } from "../storage/fixtures.ts";
import { beforeEach } from "vitest";

export const VISITOR_EMAIL = "visitor@example.test";

export type KvLike = {
  get(key: string, opts?: unknown): Promise<unknown>;
  put(key: string, value: string, opts?: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts?: unknown): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
};

// Local KV outlives a test (D1 is reset by freshStorePerTest): every test starts with no clients, Grants or tokens.
beforeEach(async () => {
  const kv = workerEnv["OAUTH_KV"] as KvLike;
  let cursor: string | undefined;
  do {
    const page = await kv.list(cursor === undefined ? {} : { cursor });
    for (const k of page.keys) await kv.delete(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);
});

/** A Fermata to talk to: its env, the app with a test sign-in for `email`, a client, and the TokenAuthority. */
export function fermataFor(opts: { email?: string; env?: Env; over?: Record<string, unknown>; signIn?: Parameters<typeof fermataApp>[0] } = {}) {
  const which = opts.env ?? "staging";
  const env = envWith(opts.over ?? {});
  const signIn: Parameters<typeof fermataApp>[0] & { readonly calls?: { readonly label: string }[] } = opts.signIn ?? testSignIn(opts.email ?? VISITOR_EMAIL);
  const app = fermataApp(signIn);
  const send = async (request: Request): Promise<Response> => {
    const ctx = createExecutionContext();
    const r = await app.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    return r;
  };
  const { issuer, resource, origin } = oauthOf(which);
  const client = testClient({ send, origin, issuer, resource });
  const authority = () => new TokenAuthority(createExecutionContext(), env);
  return { env, app, send, client, signIn, issuer, resource, origin, authority, kv: env["OAUTH_KV"] as KvLike };
}

/** Registers a DCR client named "Fixture Client" and answers its id. */
export async function registered(f: ReturnType<typeof fermataFor>, metadata: Record<string, unknown> = {}): Promise<string> {
  const r = await f.client.register(metadata);
  if (r.clientId === null) throw new Error(`registration failed: ${r.response.status}`);
  return r.clientId;
}

/** The Audit log's entries for a Grant, oldest first. */
export async function auditFor(grantId: string): Promise<Record<string, unknown>[]> {
  return (await db.prepare("SELECT * FROM audit_log WHERE grant_id = ?1 ORDER BY id").bind(grantId).all()).results;
}

/** The Grant id a code or token names. */
export function grantOf(token: string): string {
  const g = token.split(":")[1];
  if (g === undefined) throw new Error("no grant id");
  return g;
}

export { db, rows };
