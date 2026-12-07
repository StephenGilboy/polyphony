// What a Worker hands the a11y suite (the Interface): its page registry
// (plain data from src/domain/pages.ts, no testkit import), sample page
// models from its test/ folder, its HTML route list, its headers module's
// headers, its static assets folder and its accents. Pure; no Playwright.

export type EntryKind = "page" | "view";

/** One registry entry, as a Worker's src/domain/pages.ts declares it. */
export interface RegistryEntry {
  readonly path: string;
  readonly kind: EntryKind;
  readonly title: string;
  /** A pure render function (D-86): page model in, HTML out. */
  readonly render: (model: never) => string;
}

export interface Site {
  readonly registry: readonly RegistryEntry[];
  /** Sample page models per registry path (one or more each), from test/. */
  readonly samples: Readonly<Record<string, readonly unknown[]>>;
  /** Every path the Worker serves as HTML. */
  readonly htmlRoutes: readonly string[];
  /** The headers module's response headers for an HTML page (D-86's CSP included). */
  readonly headers: Readonly<Record<string, string>>;
  /** The Worker's static assets folder, served at /assets/. */
  readonly assetsDir: string;
  /** The accent set (D-88); the first is the default. */
  readonly accents: readonly string[];
  /** The localStorage key the Worker's accent script reads. */
  readonly accentStorageKey: string;
}

const KEYS: readonly (keyof Site)[] = ["registry", "samples", "htmlRoutes", "headers", "assetsDir", "accents", "accentStorageKey"];

/**
 * Refuses anything the testkit doesn't model, so no option can reach axe or
 * html-validate to switch a rule off (D-121): unknown keys, a registry entry
 * without samples, an empty accent set.
 */
export function checkSuiteOptions(options: object): Site {
  const unknown = Object.keys(options).filter((k) => !(KEYS as readonly string[]).includes(k));
  if (unknown.length > 0) throw new Error(`a11ySuite: unknown option ${unknown.join(", ")}; the suite takes only ${KEYS.join(", ")}`);
  const missing = KEYS.filter((k) => !(k in options));
  if (missing.length > 0) throw new Error(`a11ySuite: missing ${missing.join(", ")}`);
  const site = options as Site;
  for (const e of site.registry) {
    if (!(site.samples[e.path]?.length)) throw new Error(`a11ySuite: registry entry ${e.path} has no sample page model`);
    if (e.kind !== "page" && e.kind !== "view") throw new Error(`a11ySuite: entry ${e.path} has kind ${String(e.kind)}`);
  }
  if (site.accents.length === 0) throw new Error("a11ySuite: the accent set is empty");
  return site;
}

export interface RenderedSample {
  readonly entry: RegistryEntry;
  readonly path: string;
  readonly index: number;
  readonly html: string;
}

export function renderEntry(entry: RegistryEntry, model: unknown): string {
  return (entry.render as (m: unknown) => string)(model);
}

/** Every sample of every entry, rendered. */
export function renderSamples(site: Site): RenderedSample[] {
  return site.registry.flatMap((entry) => (site.samples[entry.path] ?? []).map((model, index) => ({ entry, path: entry.path, index, html: renderEntry(entry, model) })));
}

/** A file-name-safe name for a path: "/" is "index". */
export function slugOf(path: string): string {
  return path === "/" ? "index" : path.replace(/^\//, "").replace(/[^A-Za-z0-9-]+/g, "-");
}
