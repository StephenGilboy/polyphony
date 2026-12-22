// The site config (D-104, D-262): the deploy's values for Overture's copy,
// links and switches. Pure. Checked whole before anything is served: a
// refusal names every bad key, never its value, and nothing falls back to
// sample values. Text stays text; the renderers escape it.
import { COMPONENTS, type Component } from "./legal/facts.ts";

export interface SiteLink {
  readonly label: string;
  readonly href: string;
}

/** One fact in the "Built here" section: a number, and what it counts. */
export interface ShowcaseFact {
  readonly value: string;
  readonly label: string;
}

/** The Owner's "Built here" section on the Home page (FU-753): their words, facts and links. */
export interface Showcase {
  readonly heading: string;
  readonly text: string;
  readonly facts: readonly ShowcaseFact[];
  /** The first is the main action; a link that isn't https is shown, not live. */
  readonly links: readonly SiteLink[];
}

export interface SiteConfig {
  /** This environment's MCP URL: https, path /mcp. */
  readonly mcpUrl: string;
  /** The site's https origin, from the MCP URL, so the two can't disagree. */
  readonly origin: string;
  readonly siteName: string;
  /** The Owner's display name (D-104: config, never code). */
  readonly ownerName: string;
  readonly description: string;
  /** Links to the rest of the host; a link that isn't https is shown, not live. */
  readonly links: readonly SiteLink[];
  /** Example questions a connected agent can ask. */
  readonly examples: readonly string[];
  /** Whether responses carry HSTS (D-262). */
  readonly hsts: boolean;
  /** The components deployed here, which the privacy page lists (OVT-0009); each has facts. */
  readonly live: readonly Component[];
  /** Fermata's lifetimes in seconds, the same deploy variable Fermata enforces (D-240). */
  readonly lifetimes: Lifetimes;
  /** Where the Owner says they are, shown as given (Q4). */
  readonly jurisdiction: string;
  /** How to reach the Owner: an https link, never an email address (D-143). */
  readonly contactHref: string;
  /** The content licence's name, and who licenses it (D-119, D-130). */
  readonly licence: string;
  readonly licenceHolder: string;
  /** The "Built here" section, or null for none (FU-753). */
  readonly showcase: Showcase | null;
}

/** D-240's four lifetimes, in whole seconds; Fermata checks their bounds. */
export interface Lifetimes {
  readonly sign_in_link: number;
  readonly access_token: number;
  readonly grant_visitor: number;
  readonly grant_owner: number;
}

export const CONFIG_KEYS = ["MCP_URL", "SITE_NAME", "OWNER_DISPLAY_NAME", "SITE_DESCRIPTION", "SITE_LINKS", "AGENT_EXAMPLES", "HSTS", "LIVE_COMPONENTS", "FERMATA_LIFETIMES", "OWNER_JURISDICTION", "CONTACT_HREF", "CONTENT_LICENCE", "LICENCE_HOLDER", "SHOWCASE"] as const;
export type ConfigKey = (typeof CONFIG_KEYS)[number];

export type ConfigResult = { readonly ok: true; readonly config: SiteConfig } | { readonly ok: false; readonly keys: readonly ConfigKey[] };

// Length bounds, so one bad value can't swamp the page.
const MAX = { name: 80, description: 280, label: 60, example: 200, links: 12, examples: 8, href: 2048, showcaseText: 400, factValue: 12, facts: 6, actions: 3 } as const;

// C0 and C1 controls, DEL, and the bidi controls that can reorder what a reader sees.
export function unsafeChar(c: number): boolean {
  return c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c === 0x061c || c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
}

function hasUnsafe(t: string): boolean {
  for (let i = 0; i < t.length; i++) if (unsafeChar(t.charCodeAt(i))) return true;
  return false;
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (t === "" || t.length > max || hasUnsafe(t)) return null;
  return t;
}

function mcpUrl(v: unknown): { url: string; origin: string } | null {
  if (typeof v !== "string") return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.pathname !== "/mcp" || u.search !== "" || u.hash !== "" || v.includes("#")) return null;
  return { url: u.href, origin: u.origin };
}

function json(v: unknown): unknown {
  if (typeof v !== "string") return undefined;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
}

/** A plain object with exactly the required members and no others beyond the optional ones. */
function members(v: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const keys = Object.keys(v);
  if (!required.every((k) => keys.includes(k)) || !keys.every((k) => required.includes(k) || optional.includes(k))) return null;
  return v as Record<string, unknown>;
}

function linkList(list: unknown, max: number): SiteLink[] | null {
  if (!Array.isArray(list) || list.length > max) return null;
  const out: SiteLink[] = [];
  for (const item of list) {
    const m = members(item, ["label", "href"]);
    if (m === null) return null;
    const l = text(m["label"], MAX.label);
    const h = text(m["href"], MAX.href);
    if (l === null || h === null) return null;
    out.push({ label: l, href: h });
  }
  return out;
}

function links(v: unknown): SiteLink[] | null {
  if (v === undefined) return [];
  return linkList(json(v), MAX.links);
}

/** The "Built here" section (FU-753): left out or empty means none. */
function showcase(v: unknown): Showcase | null | undefined {
  if (v === undefined || v === "") return null;
  const m = members(json(v), ["heading", "text"], ["facts", "links"]);
  if (m === null) return undefined;
  const heading = text(m["heading"], MAX.name);
  const body = text(m["text"], MAX.showcaseText);
  const actions = m["links"] === undefined ? [] : linkList(m["links"], MAX.actions);
  const facts = m["facts"] === undefined ? [] : factList(m["facts"]);
  if (heading === null || body === null || actions === null || facts === null) return undefined;
  return { heading, text: body, facts, links: actions };
}

function factList(list: unknown): ShowcaseFact[] | null {
  if (!Array.isArray(list) || list.length > MAX.facts) return null;
  const out: ShowcaseFact[] = [];
  for (const item of list) {
    const m = members(item, ["value", "label"]);
    if (m === null) return null;
    const value = text(m["value"], MAX.factValue);
    const label = text(m["label"], MAX.label);
    if (value === null || label === null) return null;
    out.push({ value, label });
  }
  return out;
}

function examples(v: unknown): string[] | null {
  const list = json(v);
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX.examples) return null;
  const out: string[] = [];
  for (const item of list) {
    const t = text(item, MAX.example);
    if (t === null) return null;
    out.push(t);
  }
  return out;
}

function hsts(v: unknown): boolean | null {
  if (v === undefined) return true;
  if (v === "on") return true;
  if (v === "off") return false;
  return null;
}

function live(v: unknown): Component[] | null {
  const list = json(v);
  if (!Array.isArray(list) || list.length === 0) return null;
  const known: readonly string[] = COMPONENTS;
  if (!list.every((c) => typeof c === "string" && known.includes(c)) || new Set(list).size !== list.length) return null;
  return list as Component[];
}

const LIFETIME_KEYS = ["access_token", "grant_owner", "grant_visitor", "sign_in_link"] as const;

function lifetimes(v: unknown): Lifetimes | null {
  const o = json(v);
  if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
  const keys = Object.keys(o).sort();
  if (keys.length !== LIFETIME_KEYS.length || keys.some((k, i) => k !== LIFETIME_KEYS[i])) return null;
  const values = o as Record<string, unknown>;
  if (!LIFETIME_KEYS.every((k) => Number.isSafeInteger(values[k]) && (values[k] as number) > 0)) return null;
  return values as unknown as Lifetimes;
}

/** The privacy page shows no email address (D-143), so a value shaped like one is refused. */
function noAt(t: string | null): string | null {
  return t === null || t.includes("@") ? null : t;
}

function httpsLink(v: unknown): string | null {
  const t = text(v, MAX.href);
  if (t === null) return null;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  return u.protocol === "https:" && u.username === "" && u.password === "" && !t.includes("@") ? u.href : null;
}

export function parseSiteConfig(vars: Readonly<Record<string, unknown>>): ConfigResult {
  const bad: ConfigKey[] = [];
  const check = <T>(key: ConfigKey, value: T | null): T => {
    if (value === null) bad.push(key);
    return value as T;
  };
  const url = check("MCP_URL", mcpUrl(vars["MCP_URL"]));
  const siteName = check("SITE_NAME", text(vars["SITE_NAME"], MAX.name));
  const ownerName = check("OWNER_DISPLAY_NAME", text(vars["OWNER_DISPLAY_NAME"], MAX.name));
  const description = check("SITE_DESCRIPTION", text(vars["SITE_DESCRIPTION"], MAX.description));
  const siteLinks = check("SITE_LINKS", links(vars["SITE_LINKS"]));
  const agentExamples = check("AGENT_EXAMPLES", examples(vars["AGENT_EXAMPLES"]));
  const hstsOn = check("HSTS", hsts(vars["HSTS"]));
  const liveComponents = check("LIVE_COMPONENTS", live(vars["LIVE_COMPONENTS"]));
  const fermataLifetimes = check("FERMATA_LIFETIMES", lifetimes(vars["FERMATA_LIFETIMES"]));
  const jurisdiction = check("OWNER_JURISDICTION", noAt(text(vars["OWNER_JURISDICTION"], MAX.name)));
  const contactHref = check("CONTACT_HREF", httpsLink(vars["CONTACT_HREF"]));
  const licence = check("CONTENT_LICENCE", noAt(text(vars["CONTENT_LICENCE"], MAX.name)));
  const licenceHolder = check("LICENCE_HOLDER", noAt(text(vars["LICENCE_HOLDER"], MAX.name)));
  // null is a valid "none" here, so a refusal is undefined.
  const builtHere = showcase(vars["SHOWCASE"]);
  if (builtHere === undefined) bad.push("SHOWCASE");
  if (bad.length > 0) return { ok: false, keys: bad };
  return {
    ok: true,
    config: {
      mcpUrl: url.url,
      origin: url.origin,
      siteName,
      ownerName,
      description,
      links: siteLinks,
      examples: agentExamples,
      hsts: hstsOn,
      live: liveComponents,
      lifetimes: fermataLifetimes,
      jurisdiction,
      contactHref,
      licence,
      licenceHolder,
      showcase: builtHere ?? null,
    },
  };
}
