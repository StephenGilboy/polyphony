// Overture's request handling (D-30's shell): check the site config (kept
// per env object), route, then render a page or fetch an asset from the
// assets binding, and apply the one headers module. Nothing here reads a
// request header but Accept, If-None-Match and the method: no URL is ever
// built from Host or X-Forwarded-Host.
import { logger } from "@polyphony/logging";
import { linkPlaces } from "../domain/chat/places.ts";
import { PAGE_TIMES, type PagesConfig, pagesSwitch } from "../domain/compose/config.ts";
import type { PageName } from "../domain/compose/source.ts";
import { parseNumbers } from "../domain/compose/numbers.ts";
import { panelKinds } from "../domain/compose/panels/index.ts";
import { parseSiteConfig, type ConfigResult, type ShowcaseFact } from "../domain/config.ts";
import { chatPage, chatView } from "../domain/chat-page.ts";
import { addressOf } from "../domain/head.ts";
import { ALLOW, assetHeaders, canonicalLink, errorHeaders, pageHeaders } from "../domain/headers.ts";
import { CONNECT_PAGE, type PageView, STATUS_PAGE, homeInput, homePage, homeView } from "../domain/home.ts";
import { privacyPage, privacyView } from "../domain/legal/privacy.ts";
import { termsPage, termsView } from "../domain/legal/terms.ts";
import { type Format, preferredFormat } from "../domain/negotiate.ts";
import { renderPage } from "../domain/render-html.ts";
import { renderMarkdownPage } from "../domain/render-markdown.ts";
import { ATOM_PATH, POSTS_LIVE, postsOffered } from "../domain/posts.ts";
import { robotsText } from "../domain/robots.ts";
import { route, type AssetName } from "../domain/routes.ts";
import { ASSET_TYPES, PAGE_ASSETS } from "./assets.ts";
import { type ChatDeps, chatConfigOf } from "./chat/respond.ts";
import { serveChat } from "./chat/serve.ts";
import { siteverifyWith } from "./chat/siteverify.ts";
import { serveDraft } from "./pages/draft.ts";
import { serveFeed } from "./pages/feed.ts";
import { serveFuguePage } from "./pages/fugue.ts";
import { servePost, servePosts } from "./pages/post.ts";
import { type Asked, PAGE_OUTCOMES, type PageLog, type ServedPage } from "./pages/visit.ts";
import { pictureAsk } from "./picture/file.ts";
import { serveSitePicture, siteAssets } from "./picture/site.ts";
import { RETENTION } from "./retention.ts";

export interface Env {
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
  readonly [key: string]: unknown;
}

interface Configured {
  readonly site: ConfigResult;
  /** Null while composed pages are off. */
  readonly pages: PagesConfig | null;
  /** What `site.numbers` shows; none if the deploy filled nothing usable. */
  readonly numbers: readonly ShowcaseFact[];
}

const configs = new WeakMap<object, Configured>();

/** Overture's lines through the shared logger (OPS-0004): a config problem names its keys, never their values. */
export const logFor = (env: Env, names: readonly string[] = []) => logger({ worker: "overture", environment: env["POLYPHONY_ENVIRONMENT"], outcomes: ["unconfigured", "chat_session", "chat_turn", "chat_model", "chat_tool", "chat_unavailable", "draft_page", ...PAGE_OUTCOMES] as const, names });

/** The chat's outside world in a deploy: Cloudflare's siteverify and the clock. */
export const LIVE_CHAT_DEPS: ChatDeps = { verify: siteverifyWith((r) => fetch(r)), now: () => Math.floor(Date.now() / 1000) };

function configOf(env: Env): Configured {
  const known = configs.get(env);
  if (known !== undefined) return known;
  const parsed = parseSiteConfig(env);
  if (!parsed.ok) logFor(env).problem("unconfigured", { reason: `config:${parsed.keys.join(":")}` });
  // PAGES switches composed pages on (OVT-0010); a bad one leaves them off, and says so once.
  const pages = pagesSwitch(env["PAGES"]);
  if (parsed.ok && pages === "malformed") logFor(env).problem("unconfigured", { reason: "config:PAGES" });
  // Only a composed page shows the numbers (OVT-0011); without them their Panel is absent.
  const numbers = parseNumbers(env["SITE_NUMBERS"]);
  if (parsed.ok && numbers.kind === "malformed") logFor(env).problem("unconfigured", { reason: "config:SITE_NUMBERS" });
  const configured = { site: parsed, pages: pages === "on" ? PAGE_TIMES : null, numbers: numbers.kind === "ok" ? numbers.numbers : [] };
  configs.set(env, configured);
  return configured;
}

function answer(status: number, body: string | Uint8Array | null, headers: Record<string, string>, head: boolean): Response {
  return new Response(head ? null : (body as string | Uint8Array<ArrayBuffer> | null), { status, headers });
}

/** A page read from Cadence, its twin or its picture; null is the site's ordinary 404. */
const served = (page: ServedPage | null, hsts: boolean, head: boolean) =>
  page === null ? answer(404, "Not found.\n", errorHeaders(hsts), head) : answer(page.status, page.file === undefined ? page.body : page.file, page.headers, head);

/** What a composed page is asked as: by the form its address names, or else by Accept. */
function formatOf(kind: string, request: Request): Asked["format"] {
  if (kind.endsWith("-picture")) return pictureAsk(request);
  return kind.endsWith("-twin") ? "markdown" : preferredFormat(request.headers.get("accept"));
}

/** A page as HTML or as its twin, which names the page. */
const pageAnswer = (view: PageView, format: Format, hsts: boolean, head: boolean) =>
  answer(200, format === "markdown" ? renderMarkdownPage(view) : renderPage(view), { ...pageHeaders(format, hsts), ...canonicalLink(format, addressOf(view)) }, head);

const robots = (sitemap: string | null, hsts: boolean, head: boolean) => answer(200, robotsText(sitemap), assetHeaders("text/plain; charset=utf-8", hsts), head);

async function asset(env: Env, name: AssetName, request: Request, hsts: boolean, head: boolean): Promise<Response> {
  const forwarded = new Headers();
  const etag = request.headers.get("if-none-match");
  if (etag !== null) forwarded.set("if-none-match", etag);
  const got = await env.ASSETS.fetch(new Request(`https://assets.invalid/connect/assets/${name}`, { headers: forwarded }));
  if (got.status !== 200 && got.status !== 304) return answer(404, "Not found.\n", errorHeaders(hsts), head);
  const headers = assetHeaders(ASSET_TYPES[name] ?? "application/octet-stream", hsts);
  const tag = got.headers.get("etag");
  if (tag !== null) headers["etag"] = tag;
  if (got.status === 304 || head) {
    await got.body?.cancel();
    return new Response(null, { status: got.status, headers });
  }
  return new Response(got.body, { status: 200, headers });
}

export async function handle(request: Request, env: Env, chatDeps: ChatDeps = LIVE_CHAT_DEPS, postsLive: boolean = POSTS_LIVE): Promise<Response> {
  const head = request.method === "HEAD";
  const startedMs = Date.now();
  const { site: config, pages, numbers } = configOf(env);
  if (!config.ok) {
    // FU-740: the page shell's assets need no site config, and Fermata's
    // pages load them from here (D-261), so they are served before it is
    // delivered; without it there is no HSTS, as on the refusal below.
    // robots.txt (FU-909) needs none either: a crawler reads a 5xx there as
    // "stay away from the whole site" (RFC 9309).
    const r = route(request.method, new URL(request.url), "");
    if (r.kind === "asset") return asset(env, r.name, request, false, head);
    if (r.kind === "robots") return robots(null, false, head);
    return answer(503, "This site is not configured yet.\n", errorHeaders(false), head);
  }
  const { hsts } = config.config;
  const r = route(request.method, new URL(request.url), config.config.origin, postsLive);
  // Whether there are reading pages here: only then is there one to answer with, and only then does anything name one.
  const postsPage = postsOffered(postsLive, pages !== null, config.config.live);
  const model = async () => homePage(config.config, await siteAssets(config.config), { connectPage: CONNECT_PAGE, statusPage: STATUS_PAGE, postsPage });
  switch (r.kind) {
    case "not-found":
      return answer(404, "Not found.\n", errorHeaders(hsts), head);
    case "method-not-allowed":
      return answer(405, "Method not allowed.\n", { ...errorHeaders(hsts), allow: ALLOW }, head);
    case "redirect":
      return answer(301, null, { ...errorHeaders(hsts), location: r.location }, true);
    case "robots":
      return robots(postsPage ? `${config.config.origin}${ATOM_PATH}` : null, hsts, head);
    case "asset":
      return asset(env, r.name, request, hsts, head);
    case "site-picture":
      return (await serveSitePicture(request, config.config, String(env["POLYPHONY_ENVIRONMENT"]), chatDeps.waitUntil)) ?? answer(404, "Not found.\n", errorHeaders(hsts), head);
    case "draft": {
      const served = await serveDraft(env["PUBLIC_CHAT"], r.secret, { origin: config.config.origin, siteName: config.config.siteName, assets: PAGE_ASSETS, postsPage, hsts, startedMs }, (line) => logFor(env).event("draft_page", line));
      return answer(served.status, served.body, served.headers, head);
    }
    case "chat":
      return serveChat(request, r.name, env, chatDeps, { origin: config.config.origin, hsts, ownerName: config.config.ownerName, siteName: config.config.siteName }, (names) => logFor(env, names));
    case "chat-page": {
      // The page is served whether or not the chat is configured; without it the page says the chat isn't available (OVT-0006).
      const chat = chatConfigOf(env, config.config.origin);
      const page = chatPage(config.config, chat.ok ? chat.chat : null, await siteAssets(config.config), CONNECT_PAGE, postsPage);
      return answer(200, renderPage(chatView(page)), pageHeaders("html", hsts, "chat"), head);
    }
    case "posts":
    case "posts-twin":
    case "post":
    case "post-twin":
    case "post-picture": {
      if (pages === null || !postsPage) return answer(404, "Not found.\n", errorHeaders(hsts), head);
      const format = formatOf(r.kind, request);
      const asked = { frame: homeInput(await model()), ownerName: config.config.ownerName, pages, environment: String(env["POLYPHONY_ENVIRONMENT"]), origin: config.config.origin, format, hsts, startedMs };
      const log: PageLog = (outcome, line) => logFor(env).event(outcome, line);
      const deps = { waitUntil: chatDeps.waitUntil };
      const page = await ("slug" in r ? servePost(env["PUBLIC_CHAT"], { ...asked, slug: r.slug }, log, deps) : servePosts(env["PUBLIC_CHAT"], asked, log, deps));
      return served(page, hsts, head);
    }
    case "feed": {
      if (pages === null || !postsPage) return answer(404, "Not found.\n", errorHeaders(hsts), head);
      const { origin, siteName, ownerName } = config.config;
      const asked = { feed: r.feed, site: { origin, siteName, ownerName }, ifNoneMatch: request.headers.get("if-none-match"), pages, environment: String(env["POLYPHONY_ENVIRONMENT"]), origin, hsts, startedMs };
      const feed = await serveFeed(env["PUBLIC_CHAT"], asked, (outcome, line) => logFor(env).event(outcome, line), { waitUntil: chatDeps.waitUntil });
      return feed === null ? answer(404, "Not found.\n", errorHeaders(hsts), head) : answer(feed.status, feed.body, feed.headers, head);
    }
    case "home":
    case "home-twin":
    case "page":
    case "page-twin":
    case "page-picture": {
      if (pages !== null) {
        const places = linkPlaces(config.config);
        const name: PageName = "slug" in r ? { slug: r.slug } : { slot: "home" };
        const home = { ...homeInput(await model()), numbers, kinds: panelKinds(places, postsPage) };
        const page = await serveFuguePage(env["PUBLIC_CHAT"], { name, home, places, homeCopy: env["HOME_COPY"], pages, environment: String(env["POLYPHONY_ENVIRONMENT"]), origin: config.config.origin, format: formatOf(r.kind, request), hsts, startedMs }, (outcome, line) => logFor(env).event(outcome, line), { waitUntil: chatDeps.waitUntil });
        return served(page, hsts, head);
      }
      // A Page is Fugue's, so while composed pages are off there is none.
      if ("slug" in r) return answer(404, "Not found.\n", errorHeaders(hsts), head);
      const format = r.kind === "home-twin" ? "markdown" : preferredFormat(request.headers.get("accept"));
      return pageAnswer(homeView(await model()), format, hsts, head);
    }
    case "privacy":
    case "privacy-twin": {
      const format = r.kind === "privacy-twin" ? "markdown" : preferredFormat(request.headers.get("accept"));
      const view = privacyView(privacyPage(config.config, await siteAssets(config.config), RETENTION, postsPage));
      return pageAnswer(view, format, hsts, head);
    }
    case "terms":
    case "terms-twin": {
      const format = r.kind === "terms-twin" ? "markdown" : preferredFormat(request.headers.get("accept"));
      const view = termsView(termsPage(config.config, await siteAssets(config.config), postsPage));
      return pageAnswer(view, format, hsts, head);
    }
  }
}
