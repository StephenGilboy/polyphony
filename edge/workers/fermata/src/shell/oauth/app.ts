// Fermata's fetch handler (FER-0004): startup first, https only, on staging
// the Access gate (FER-0014), then the exact routes. The sign-in seam, the
// certs fetch and the Grants page are parameters so tests can sign in
// synthetic addresses; src/index.ts gives the production ones.
import { type FetchCerts, accessGate } from "@polyphony/access-gate";
import { confirmPage } from "../grants_view/confirm.ts";
import { grantsPage } from "../grants_view/page.ts";
import { ownerCron } from "../owner_grant/cron.ts";
import { retentionRun } from "../retention/run.ts";
import { ownerGrant } from "../owner_grant/release.ts";
import { startup } from "../startup.ts";
import type { D1Database } from "../storage/index.ts";
import { authorize } from "./authorize.ts";
import { link } from "./link.ts";
import { networkLimit } from "./network_limit.ts";
import { gatedRequest } from "../../domain/lockdown/gate.ts";
import { lockdownGate } from "../lockdown/gate.ts";
import { isLimitedEndpoint } from "../../domain/oauth/network_limit.ts";
import { nowSeconds } from "./clock.ts";
import { logAccessRefusal } from "./log.ts";
import { jsonError } from "./respond.ts";
import { routeOf } from "./routes.ts";
import { type Env, serverFor } from "./server.ts";
import type { SignIn } from "./sign_in/index.ts";
import { token } from "./token.ts";

export function fermataApp(signIn: SignIn, fetchCerts: FetchCerts, grants: ReturnType<typeof grantsPage> = grantsPage()) {
  const gate = accessGate(fetchCerts);
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const s = await startup(env);
      if (!s.ok) return jsonError("unavailable", 503);
      const url = new URL(request.url);
      // Plain HTTP is never served or redirected: a redirect would invite the client to retry in the clear.
      if (url.protocol !== "https:") return jsonError("https_required", 400);
      // Staging's whole host is behind Access (D-46): checked before the path is looked at, so an unknown one gives nothing away.
      // It never stands in for a sign-in or a token.
      if (s.fermata.access !== null) {
        const g = await gate(request, s.fermata.access, Date.now());
        if (!g.ok) {
          logAccessRefusal(s.fermata.log, g.reason);
          return jsonError("forbidden", 403);
        }
      }
      const route = routeOf(url);
      // While the Owner's own pages are closed, the confirm page is any path Fermata doesn't serve (FER-0013).
      if (route === "not_found" || (route === "confirm" && !s.fermata.ownerPages)) return jsonError("not_found", 404);
      // FU-727 (D-359): the public OAuth endpoints count per network before anything is read, fetched or written.
      if (isLimitedEndpoint(route)) {
        const refused = await networkLimit(request, env, s.fermata.log, route);
        if (refused !== null) return refused;
      }
      // FER-0009 (D-360): while Lockdown is on, or can't be read, nothing that issues runs.
      const gated = gatedRequest(route);
      if (gated !== null) {
        const refused = await lockdownGate(request, gated, env, env["DB"] as D1Database, s.fermata.log);
        if (refused !== null) return refused;
      }
      if (route === "confirm") return confirmPage(request, { env, db: env["DB"] as D1Database, fermata: s.fermata, waitUntil: (p) => ctx.waitUntil(p) });
      const server = await serverFor(env);
      if (server === null) return jsonError("unavailable", 503);
      if (route === "authorize") return authorize(request, s.fermata, server.getOAuthApi(env), env["DB"] as D1Database, signIn, env, (p) => ctx.waitUntil(p));
      if (route === "token") return token(request, env, ctx, s.fermata);
      if (route === "grants" || route === "grants_sign_out" || route === "grants_revoke" || route === "grants_owner" || route === "grants_backup" || route === "grants_lockdown" || route === "grants_forget" || route === "grants_authenticator" || route === "grants_authenticator_confirm" || route === "grants_inbox_code" || route === "grants_inbox_again" || route === "grants_inbox_cancel") {
        const c = { env, db: env["DB"] as D1Database, fermata: s.fermata, waitUntil: (p: Promise<unknown>) => ctx.waitUntil(p), api: server.getOAuthApi(env) };
        if (route === "grants_revoke") return grants.revoke(request, c);
        if (route === "grants_owner") return grants.ownerStep(request, c);
        if (route === "grants_backup") return grants.startBackupCodes(request, c);
        if (route === "grants_lockdown") return grants.lockdown(request, c);
        if (route === "grants_forget") return grants.forget(request, c);
        if (route === "grants_authenticator") return grants.startAuthenticator(request, c);
        if (route === "grants_authenticator_confirm") return grants.confirmAuthenticator(request, c);
        if (route === "grants_inbox_code") return grants.inboxCode(request, c);
        if (route === "grants_inbox_again") return grants.inboxCodeAgain(request, c);
        if (route === "grants_inbox_cancel") return grants.inboxCodeCancel(request, c);
        return route === "grants" ? grants.page(request, c) : grants.signOut(request, c);
      }
      if (route === "owner_grant") return ownerGrant(request, env, s.fermata, server.getOAuthApi(env), env["DB"] as D1Database, (p) => ctx.waitUntil(p));
      if (route === "link") return link(request, env, s.fermata, server.getOAuthApi(env), env["DB"] as D1Database, (p) => ctx.waitUntil(p));
      return server.fetch(request, env, ctx);
    },

    /** The hourly cron (FER-0007 PR 4b, D-331): Owner alert digests and stale Pending owner grants, then the retention run (FER-0010). */
    async scheduled(_controller: { readonly scheduledTime: number; readonly cron: string }, env: Env, ctx: ExecutionContext): Promise<void> {
      const s = await startup(env);
      if (!s.ok) return;
      const db = env["DB"] as D1Database;
      const server = await serverFor(env);
      const now = nowSeconds();
      // The retention run follows the Owner's cron (FER-0010, D-364); without the library it can't check a Subject, so it waits for a run that has it.
      ctx.waitUntil(ownerCron(env, s.fermata, db, now).then(() => (server === null ? undefined : retentionRun(s.fermata, db, server.getOAuthApi(env), now))));
    },
  };
}
