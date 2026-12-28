// Every way in on `/` leads somewhere (OVT-0017): each link that points at the
// site itself answers 200, and one with a fragment finds that id on its page.
// Read-only, on staging and production. The result says whether the home Page
// and its doors were seen, or that the site is paused, and never what a page
// held. Scripts aren't run, so what is checked is what a visitor without them
// finds. overture.test.mjs holds the shapes to what Overture's renderer writes.
import { fail, pass } from "../fermata/scenarios.mjs";
import { ASK_FOR_MS, CLOCK, PAUSE_MS } from "./home.mjs";

const HOME = "/";
/** Overture's own line in the connect panel while Lockdown is on. Read only when no Page fills `/`, so a Page's words can't fake it. */
const PAUSED = "<p>Paused by the owner. ";
const SOURCE = "polyphony-home-source";

const unescaped = (value) => value.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const idsOf = (body) => new Set([...body.matchAll(/ id="([^"]*)"/g)].map((m) => unescaped(m[1])));

/** How many doors a page shows: the sections inside its `doors` boxes, which hold no other box. */
export function doorsOn(body) {
  return [...body.matchAll(/<div class="doors">([\s\S]*?)<\/div>/g)].reduce((n, box) => n + box[1].split("<section").length - 1, 0);
}

/** The links of `/` that stay on this site, each once: { path, id }, where id is null without a fragment. */
export function ownLinks(body, home) {
  const own = new Map();
  for (const [, href] of body.matchAll(/<a [^>]*?href="([^"]*)"/g)) {
    const u = new URL(unescaped(href), home);
    if (u.host !== new URL(home).host) continue;
    const id = u.hash === "" ? null : decodeURIComponent(u.hash.slice(1));
    own.set(`${u.pathname}${u.search}${u.hash}`, { path: `${u.pathname}${u.search}`, id });
  }
  return [...own.values()];
}

/** The start of a path: a staging Page's address isn't public, and this goes into a public log. */
function named(path) {
  const [, first, ...rest] = path.split(/[/?]/);
  return rest.length === 0 ? `/${first}` : `/${first}/...`;
}

/** What `/` says of itself. Without a source it isn't a composed page, and asking again won't make it one. */
function readSource(res) {
  if (res.status !== 200) return { why: `/ answered ${res.status}` };
  const source = res.header(SOURCE);
  if (source === "page") return { page: true };
  if (res.body.includes(PAUSED)) return { paused: true };
  return { wait: source === "none", page: false };
}

/**
 * checkDoors(ctx, { withAccess, pageRequired }): asks for `/` until the home Page fills it, then for each of its own
 * links. A gateway or a Fugue that was asleep explains a `/` without the Page and a 503, so those are asked again, all
 * within ASK_FOR_MS. Anything else that is wrong fails at once.
 */
export async function checkDoors(ctx, { withAccess, pageRequired }, { now, sleep } = CLOCK) {
  const get = (path) => ctx.http.request(ctx.url(path), { withAccess });
  const end = now() + ASK_FOR_MS;
  let home = await get(HOME);
  let read = readSource(home);
  while (read.wait && now() < end) {
    await sleep(PAUSE_MS);
    home = await get(HOME);
    read = readSource(home);
  }
  if (read.why !== undefined) return fail(read.why);
  if (read.paused) return pass("the site is paused, so no door was checked");
  if (!read.page && pageRequired) return fail("/ didn't come from the home Page (is one published here?)");

  const links = ownLinks(home.body, ctx.url(HOME));
  const bodies = new Map([[HOME, home.body]]);
  for (const path of new Set(links.map((l) => l.path))) {
    if (bodies.has(path)) continue;
    let res = await get(path);
    while (res.status === 503 && now() < end) {
      await sleep(PAUSE_MS);
      res = await get(path);
    }
    if (res.status !== 200) return fail(`a link on / to ${named(path)} answered ${res.status}`);
    bodies.set(path, res.body);
  }
  const lost = links.find((l) => l.id !== null && !idsOf(bodies.get(l.path)).has(l.id));
  if (lost !== undefined) return fail(`a link on / names a place that isn't on ${named(lost.path)}`);

  const doors = doorsOn(home.body);
  const seen = read.page ? `/ came from the home Page, with ${doors} ${doors === 1 ? "door" : "doors"}` : "/ didn't come from a home Page, so no door was checked";
  return pass(`${seen}; each of its ${links.length} links to this site leads somewhere`);
}
