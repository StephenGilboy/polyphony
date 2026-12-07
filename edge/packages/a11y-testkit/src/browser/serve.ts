// Serving with no port (D-121): one context.route handler on a reserved
// origin. Registered paths come from the Worker's own render functions and
// headers module; /assets/ from its static assets folder; /__a11y/ from the
// testkit's override stylesheets. Anything else is aborted and named: another
// origin is an outside request (security 2), an unknown same-origin page an
// unregistered page.

import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext } from "@playwright/test";
import { TESTKIT_HELP, type Finding } from "../findings.ts";
import { renderEntry, type Site } from "./site.ts";

/** `.test` is reserved (RFC 2606), so this origin can never be a real site. */
export const ORIGIN = "https://a11y.test";

const OVERRIDES = fileURLToPath(new URL("./overrides/", import.meta.url));

const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

export interface Served {
  readonly path: string;
  readonly html: string;
}

async function fileUnder(dir: string, rel: string): Promise<Buffer | null> {
  const root = resolve(dir);
  const p = resolve(root, rel);
  if (!p.startsWith(root + sep)) return null;
  try {
    return await readFile(p);
  } catch {
    return null;
  }
}

/**
 * Routes every request of the context. `current` is the sample under test;
 * other registered paths get their first sample. Findings go to `record`.
 */
export async function serveSite(context: BrowserContext, site: Site, current: Served, mode: string, record: (f: Finding) => void): Promise<void> {
  const byPath = new Map(site.registry.map((e) => [e.path, e]));
  const htmlHeaders = { ...site.headers, "content-type": "text/html; charset=utf-8" };
  const assetHeaders = { "x-content-type-options": "nosniff" };
  await context.route("**/*", async (route) => {
    const request = route.request();
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      return route.abort("blockedbyclient");
    }
    if (url.origin !== ORIGIN) {
      record({ check: "network", page: current.path, mode, rule: "outside-request", selector: url.origin, help: TESTKIT_HELP, message: `a ${request.resourceType()} request to ${url.origin} was refused: the a11y step fetches nothing` });
      return route.abort("blockedbyclient");
    }
    const path = url.pathname;
    if (path === current.path) return route.fulfill({ status: 200, headers: htmlHeaders, body: current.html });
    const entry = byPath.get(path);
    if (entry) {
      const model = site.samples[path]?.[0];
      return route.fulfill({ status: 200, headers: htmlHeaders, body: renderEntry(entry, model) });
    }
    const asset = path.startsWith("/assets/") ? await fileUnder(site.assetsDir, decodeURIComponent(path.slice("/assets/".length))) : path.startsWith("/__a11y/") ? await fileUnder(OVERRIDES, path.slice("/__a11y/".length)) : null;
    if (asset) {
      return route.fulfill({ status: 200, headers: { ...assetHeaders, "content-type": TYPES[extname(path)] ?? "application/octet-stream" }, body: asset });
    }
    // Browsers ask for a favicon on their own; a missing one is not a defect.
    if (path === "/favicon.ico") return route.fulfill({ status: 404, headers: assetHeaders, body: "" });
    const kind = request.resourceType();
    if (kind === "document" || site.htmlRoutes.includes(path)) {
      record({ check: "registry", page: current.path, mode, rule: "unregistered-page", selector: path, help: TESTKIT_HELP, message: `${path} was requested as a page but is not in the registry` });
    } else {
      record({ check: "network", page: current.path, mode, rule: "missing-resource", selector: path, help: TESTKIT_HELP, message: `${path} (${kind}) is neither a registered page nor a static asset` });
    }
    return route.abort("blockedbyclient");
  });
}
