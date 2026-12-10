// Fermata's routes (D-44): the exact paths it serves under its route
// patterns. Anything else that reaches it is 404, never a redirect.
import { OAUTH_PATHS } from "../../domain/oauth/index.ts";

export type Route = "metadata" | "authorize" | "token" | "register" | "not_found";

const BY_PATH: Readonly<Record<string, Route>> = Object.freeze({
  [OAUTH_PATHS.metadata]: "metadata",
  [OAUTH_PATHS.authorize]: "authorize",
  [OAUTH_PATHS.token]: "token",
  [OAUTH_PATHS.register]: "register",
});

/** The route for a URL's path, exactly as sent (no case folding, no decoding). */
export function routeOf(url: URL): Route {
  return Object.hasOwn(BY_PATH, url.pathname) ? (BY_PATH[url.pathname] ?? "not_found") : "not_found";
}
