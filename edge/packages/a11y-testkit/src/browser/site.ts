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

/** A form the suite submits with errors, with and without JavaScript (D-123). */
export interface FormCase {
  /** The registered page that holds the form. */
  readonly path: string;
  /** A CSS selector for the form. */
  readonly form: string;
  /** Field name to a value the Worker refuses, typed with fill, so text-like fields only; other fields stay as rendered. */
  readonly invalid: Readonly<Record<string, string>>;
  /** The Worker's own pure validate-and-render: the HTML it answers a refused POST with. */
  readonly respond: (path: string, body: URLSearchParams) => string;
  /** Where the form posts, when that isn't `path` (a page whose form posts to another route); left out, `path`. */
  readonly action?: string;
}

/** A chat the suite asks one question and listens to (D-122). */
export interface ChatCase {
  /** The registered page that holds the chat. */
  readonly path: string;
  /** A CSS selector for the question box. */
  readonly input: string;
  readonly prompt: string;
  /** The Worker's stream handler with a fixture model answer; served whole (one burst), POST only. */
  readonly endpoint?: { readonly path: string; readonly respond: (body: string) => string };
  /** What the answer must sound like: each Tool line, then each paragraph. */
  readonly expect: { readonly tools: readonly string[]; readonly paragraphs: readonly string[] };
}

export interface Site {
  /** A short name that keeps this site's ARIA snapshot files apart from another's beside the same test (default "site"). */
  readonly name?: string;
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
  /** Every form to submit with errors; may be empty, never left out. */
  readonly forms: readonly FormCase[];
  /** Every chat to listen to; may be empty, never left out. */
  readonly chats: readonly ChatCase[];
}

const KEYS: readonly (keyof Site)[] = ["registry", "samples", "htmlRoutes", "headers", "assetsDir", "accents", "accentStorageKey", "forms", "chats"];
const OPTIONAL: readonly (keyof Site)[] = ["name"];
const FORM_KEYS = ["path", "form", "invalid", "respond", "action"];
const CHAT_KEYS = ["path", "input", "prompt", "endpoint", "expect"];

/**
 * Refuses anything the testkit doesn't model, so no option can reach axe or
 * html-validate to switch a rule off (D-121): unknown keys, a registry entry
 * without samples, an empty accent set.
 */
export function checkSuiteOptions(options: object): Site {
  const unknown = Object.keys(options).filter((k) => !([...KEYS, ...OPTIONAL] as readonly string[]).includes(k));
  if (unknown.length > 0) throw new Error(`a11ySuite: unknown option ${unknown.join(", ")}; the suite takes only ${KEYS.join(", ")}`);
  const missing = KEYS.filter((k) => !(k in options));
  if (missing.length > 0) throw new Error(`a11ySuite: missing ${missing.join(", ")}`);
  const site = options as Site;
  for (const e of site.registry) {
    if (!(site.samples[e.path]?.length)) throw new Error(`a11ySuite: registry entry ${e.path} has no sample page model`);
    if (e.kind !== "page" && e.kind !== "view") throw new Error(`a11ySuite: entry ${e.path} has kind ${String(e.kind)}`);
  }
  if (site.accents.length === 0) throw new Error("a11ySuite: the accent set is empty");
  const registered = new Set(site.registry.map((e) => e.path));
  for (const f of site.forms) {
    const extra = Object.keys(f).filter((k) => !FORM_KEYS.includes(k));
    if (extra.length > 0) throw new Error(`a11ySuite: form on ${f.path} has unknown key ${extra.join(", ")}`);
    if (!registered.has(f.path)) throw new Error(`a11ySuite: form ${f.form} on ${f.path} is not in the registry`);
    if (Object.keys(f.invalid).length === 0) throw new Error(`a11ySuite: form ${f.form} on ${f.path} has no invalid values to submit`);
    if (f.action !== undefined && !f.action.startsWith("/")) throw new Error(`a11ySuite: form ${f.form} on ${f.path} has action ${f.action}, not a path`);
  }
  const posts = site.forms.map((f) => f.action ?? f.path);
  const twice = posts.find((p, i) => posts.indexOf(p) !== i);
  if (twice !== undefined) throw new Error(`a11ySuite: two form cases post to ${twice}`);
  for (const c of site.chats) {
    const extra = Object.keys(c).filter((k) => !CHAT_KEYS.includes(k));
    if (extra.length > 0) throw new Error(`a11ySuite: chat on ${c.path} has unknown key ${extra.join(", ")}`);
    if (!registered.has(c.path)) throw new Error(`a11ySuite: chat on ${c.path} is not in the registry`);
  }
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
