// The two route sets under test (INFRA-0001 plan, step 4) and the rest-of-host
// stand-in per layout. Pure: host, zone, layout and route set in, routes out.

const PREFIX = {
  cadence: ["/mcp*", "/.well-known/oauth-protected-resource/mcp*"],
  fermata: [
    "/oauth*",
    "/.well-known/oauth-authorization-server*",
    "/.well-known/openid-configuration*",
    "/oauth/.well-known/*",
  ],
  overture: ["/connect*", "/chat*"],
};

const EXACT = {
  cadence: [
    "/mcp",
    "/mcp/*",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-protected-resource/mcp/*",
  ],
  // /oauth/.well-known/* is covered by /oauth/* here.
  fermata: [
    "/oauth/*",
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-authorization-server/*",
    "/.well-known/openid-configuration",
    "/.well-known/openid-configuration/*",
  ],
  overture: ["/connect", "/connect/*", "/chat", "/chat/*"],
};

export const POLYPHONY_WORKERS = ["cadence", "fermata", "overture"];
export const LAYOUTS = ["A", "B", "C"];
export const ROUTESETS = ["prefix", "exact"];

/** Routes for one Worker, or null when that Worker isn't deployed in the layout. */
export function routesFor(worker, { host, zone, layout, routeset }) {
  if (worker === "rest") {
    if (layout === "A") return [{ pattern: host, custom_domain: true }];
    if (layout === "B") return [{ pattern: `${host}/*`, zone_name: zone }];
    return null; // C: the rest of the host is the origin itself
  }
  const set = routeset === "prefix" ? PREFIX : EXACT;
  const paths = set[worker];
  if (!paths) throw new Error(`unknown worker ${worker}`);
  return paths.map((path) => ({ pattern: `${host}${path}`, zone_name: zone }));
}
