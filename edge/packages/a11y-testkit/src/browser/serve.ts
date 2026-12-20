// Serving with no port (D-121): one context.route handler on a reserved
// origin. Registered paths come from the Worker's own render functions and
// headers module (or a page's own headers); /assets/ from its static assets
// folder; /__site/ from the site's stub scripts; /__a11y/ from the testkit's
// override stylesheets; a chat's endpoints from the Worker's own handlers. Anything else is aborted and named: another
// origin is an outside request (security 2), an unknown same-origin page an
// unregistered page.

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext } from "@playwright/test";
import { TESTKIT_HELP, type Finding } from "../findings.ts";
import { STUB_PREFIX, renderEntry, type Site } from "./site.ts";

/** `.test` is reserved (RFC 2606), so this origin can never be a real site. */
export const ORIGIN = "https://a11y.test";

const OVERRIDES = fileURLToPath(new URL("./overrides/", import.meta.url));

/** The pinned virtual screen reader's browser bundle (an ES module with its dependencies inlined), served as /__a11y/vsr.js. */
const VSR = resolve(dirname(createRequire(import.meta.url).resolve("@guidepup/virtual-screen-reader/package.json")), "lib", "esm", "index.browser.js");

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

export interface ServeOptions {
  /** Abort the Worker's own scripts and workers, without a finding (openHeard); /__a11y/ still loads. */
  readonly blockPageScripts?: boolean;
  /** Called with each refused form POST's answer, for openHeard. */
  readonly onFormAnswer?: (path: string, html: string) => void;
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
export async function serveSite(context: BrowserContext, site: Site, current: Served, mode: string, record: (f: Finding) => void, options: ServeOptions = {}): Promise<void> {
  const byPath = new Map(site.registry.map((e) => [e.path, e]));
  const htmlHeaders = (path: string) => ({ ...(site.pageHeaders?.[path] ?? site.headers), "content-type": "text/html; charset=utf-8" });
  const assetHeaders = { "x-content-type-options": "nosniff" };
  const forms = new Map(site.forms.map((f) => [f.action ?? f.path, f]));
  const endpoints = new Map(site.chats.flatMap((c) => (c.endpoints ?? []).map((e) => [e.path, e] as const)));
  const stubs = new Map(Object.entries(site.stubs ?? {}));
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
    const method = request.method();
    if (options.blockPageScripts && !path.startsWith("/__a11y/") && ["script", "worker", "sharedworker", "serviceworker"].includes(request.resourceType())) {
      return route.abort("blockedbyclient");
    }
    const endpoint = endpoints.get(path);
    if (endpoint) {
      if (method !== "POST") {
        record({ check: "network", page: current.path, mode, rule: "unexpected-get", selector: path, help: TESTKIT_HELP, message: `${method} ${path}: a chat endpoint answers POST only` });
        return route.abort("blockedbyclient");
      }
      const type = endpoint.type === "stream" ? "text/event-stream; charset=utf-8" : "application/json; charset=utf-8";
      const body = await endpoint.respond(request.postData() ?? "");
      return route.fulfill({ status: 200, headers: { ...site.headers, "content-type": type, "cache-control": "no-store", ...(endpoint.cookie === undefined ? {} : { "set-cookie": endpoint.cookie }) }, body });
    }
    if (method === "POST") {
      const form = forms.get(path);
      if (!form) {
        record({ check: "network", page: current.path, mode, rule: "unexpected-post", selector: path, help: TESTKIT_HELP, message: `a POST to ${path}, which has no form case` });
        return route.abort("blockedbyclient");
      }
      const html = form.respond(path, new URLSearchParams(request.postData() ?? ""));
      options.onFormAnswer?.(path, html);
      return route.fulfill({ status: 200, headers: { ...htmlHeaders(path), "cache-control": "no-store" }, body: html });
    }
    if (path === current.path) return route.fulfill({ status: 200, headers: htmlHeaders(path), body: current.html });
    const entry = byPath.get(path);
    if (entry) {
      const model = site.samples[path]?.[0];
      return route.fulfill({ status: 200, headers: htmlHeaders(path), body: renderEntry(entry, model) });
    }
    const stub = path.startsWith(STUB_PREFIX) ? stubs.get(path) : undefined;
    if (stub !== undefined) return route.fulfill({ status: 200, headers: { ...assetHeaders, "content-type": TYPES[".js"] ?? "text/javascript" }, body: stub });
    const asset =
      path === "/__a11y/vsr.js"
        ? await readFile(VSR)
        : path.startsWith("/assets/")
          ? await fileUnder(site.assetsDir, decodeURIComponent(path.slice("/assets/".length)))
          : path.startsWith("/__a11y/")
            ? await fileUnder(OVERRIDES, path.slice("/__a11y/".length))
            : null;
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
