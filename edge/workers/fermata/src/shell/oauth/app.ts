// Fermata's fetch handler (FER-0004): startup first, https only, then the
// exact routes. The sign-in seam is a parameter so tests can sign in
// synthetic addresses; src/index.ts gives it the production seam.
import { startup } from "../startup.ts";
import type { D1Database } from "../storage/index.ts";
import { authorize } from "./authorize.ts";
import { link } from "./link.ts";
import { jsonError } from "./respond.ts";
import { routeOf } from "./routes.ts";
import { type Env, serverFor } from "./server.ts";
import type { SignIn } from "./sign_in/index.ts";
import { token } from "./token.ts";

export function fermataApp(signIn: SignIn) {
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const s = await startup(env);
      if (!s.ok) return jsonError("unavailable", 503);
      const url = new URL(request.url);
      // Plain HTTP is never served or redirected: a redirect would invite the client to retry in the clear.
      if (url.protocol !== "https:") return jsonError("https_required", 400);
      const route = routeOf(url);
      if (route === "not_found") return jsonError("not_found", 404);
      const server = await serverFor(env);
      if (server === null) return jsonError("unavailable", 503);
      if (route === "authorize") return authorize(request, s.fermata, server.getOAuthApi(env), env["DB"] as D1Database, signIn, env, (p) => ctx.waitUntil(p));
      if (route === "token") return token(request, env, ctx, s.fermata);
      if (route === "link") return link(request, env, s.fermata, server.getOAuthApi(env), env["DB"] as D1Database, (p) => ctx.waitUntil(p));
      return server.fetch(request, env, ctx);
    },
  };
}
