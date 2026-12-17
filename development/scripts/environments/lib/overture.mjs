// Overture's site config (FU-480, D-104, D-262): the check the deploy and the
// guard run on POLYPHONY_OVERTURE_SITE before it reaches Overture's vars. The
// variable is one JSON object per environment holding the Owner's copy and
// links; each member fills one placeholder. The values are judged by
// Overture's own parseSiteConfig (pure), so the deploy and Overture can't
// disagree. A problem names the variable and the member, never the value.
// Loaded only if the repo has Overture: a copy without edge/workers/ (the
// deploy suite's "no Workers" run) still loads the deploy's libraries.
const overtureConfig = await import("../../../../edge/workers/overture/src/domain/config.ts").catch(() => null);

export const OVERTURE_SITE_VAR = "POLYPHONY_OVERTURE_SITE";

/** Each member of POLYPHONY_OVERTURE_SITE: the placeholder it fills and Overture's key for it. */
export const OVERTURE_SITE_MEMBERS = Object.freeze({
  description: { placeholder: "{{site-description}}", key: "SITE_DESCRIPTION", required: true },
  examples: { placeholder: "{{agent-examples}}", key: "AGENT_EXAMPLES", required: true },
  jurisdiction: { placeholder: "{{owner-jurisdiction}}", key: "OWNER_JURISDICTION", required: true },
  contact: { placeholder: "{{contact-href}}", key: "CONTACT_HREF", required: true },
  links: { placeholder: "{{site-links}}", key: "SITE_LINKS", required: false },
  hsts: { placeholder: "{{hsts}}", key: "HSTS", required: false },
  showcase: { placeholder: "{{showcase}}", key: "SHOWCASE", required: false },
});

export const OVERTURE_SITE_PLACEHOLDERS = Object.freeze(Object.values(OVERTURE_SITE_MEMBERS).map((m) => m.placeholder));

// Values for the keys this variable doesn't carry, so parseSiteConfig judges ours alone.
const OTHERS = {
  MCP_URL: "https://site.invalid/mcp",
  SITE_NAME: "Site",
  OWNER_DISPLAY_NAME: "Owner",
  LIVE_COMPONENTS: '["cadence"]',
  FERMATA_LIFETIMES: '{"access_token":1,"grant_owner":1,"grant_visitor":1,"sign_in_link":1}',
  CONTENT_LICENCE: "Licence",
  LICENCE_HOLDER: "Holder",
};

/** Overture's var value for each member: text as given, lists and objects as JSON; optional members left out are defaults ([] links, HSTS on, no showcase). */
function varsOf(site) {
  const out = {};
  for (const [member, { key }] of Object.entries(OVERTURE_SITE_MEMBERS)) {
    const v = site[member];
    if (v === undefined) continue;
    out[key] = typeof v === "string" ? v : JSON.stringify(v);
  }
  if (out.SITE_LINKS === undefined) out.SITE_LINKS = "[]";
  if (out.HSTS === undefined) out.HSTS = "on";
  if (out.SHOWCASE === undefined) out.SHOWCASE = "";
  return out;
}

/** POLYPHONY_OVERTURE_SITE read and judged: { ok, vars } (Overture key -> var value) or { ok: false, reason }. Never echoes a value. */
export function readOvertureSite(raw) {
  if (typeof raw !== "string" || raw === "") return { ok: false, reason: `${OVERTURE_SITE_VAR} is not set` };
  let v;
  try {
    v = raw.isWellFormed() ? JSON.parse(raw) : undefined;
  } catch {
    v = undefined;
  }
  const members = Object.keys(OVERTURE_SITE_MEMBERS);
  if (v === null || typeof v !== "object" || Array.isArray(v)) return { ok: false, reason: `${OVERTURE_SITE_VAR} must be a JSON object of ${members.join(", ")}` };
  const unknown = Object.keys(v).filter((k) => !members.includes(k));
  if (unknown.length) return { ok: false, reason: `${OVERTURE_SITE_VAR} has members Overture doesn't read: ${unknown.join(", ")}` };
  const missing = members.filter((m) => OVERTURE_SITE_MEMBERS[m].required && v[m] === undefined);
  if (missing.length) return { ok: false, reason: `${OVERTURE_SITE_VAR} is missing: ${missing.join(", ")}` };
  for (const m of ["description", "jurisdiction", "contact", "hsts"]) {
    if (v[m] !== undefined && typeof v[m] !== "string") return { ok: false, reason: `${OVERTURE_SITE_VAR}.${m} must be a string` };
  }
  for (const m of ["examples", "links"]) {
    if (v[m] !== undefined && !Array.isArray(v[m])) return { ok: false, reason: `${OVERTURE_SITE_VAR}.${m} must be a list` };
  }
  if (v.showcase !== undefined && (v.showcase === null || typeof v.showcase !== "object" || Array.isArray(v.showcase))) return { ok: false, reason: `${OVERTURE_SITE_VAR}.showcase must be an object` };
  const vars = varsOf(v);
  if (overtureConfig === null) return { ok: false, reason: `${OVERTURE_SITE_VAR} can't be checked: Overture isn't in this repo` };
  const parsed = overtureConfig.parseSiteConfig({ ...OTHERS, ...vars });
  if (!parsed.ok) {
    const byKey = Object.fromEntries(Object.entries(OVERTURE_SITE_MEMBERS).map(([m, { key }]) => [key, m]));
    const ours = parsed.keys.map((k) => byKey[k]).filter((m) => m !== undefined);
    return { ok: false, reason: `${OVERTURE_SITE_VAR}: Overture refuses ${ours.length ? ours.join(", ") : "it"}` };
  }
  return { ok: true, vars };
}

/** What is wrong with POLYPHONY_OVERTURE_SITE, or null. */
export function overtureSiteProblem(raw) {
  const r = readOvertureSite(raw);
  return r.ok ? null : r.reason;
}

/** The var a placeholder fills, from a read site, or undefined for a placeholder that isn't Overture's. */
export function overtureSiteValue(vars, placeholder) {
  const member = Object.values(OVERTURE_SITE_MEMBERS).find((m) => m.placeholder === placeholder);
  return member === undefined ? undefined : vars[member.key];
}
