// What a page tells search engines and link previews (OVT-0016, D-453):
// made from the finished page, so it can't say more than the page shows.
// Pure. No page writes tags of its own: `renderPage` prints these. An
// address is the configured origin and the route's own path, never the
// request's.
import { plain } from "./compose/text.ts";
import { attr } from "./escape.ts";
import type { Article, Block, HeadLink, PageView } from "./home.ts";

export interface PageHeadTags {
  readonly title: string;
  readonly siteName: string;
  /** Null when the page has no paragraph of words: then a search engine picks its own. */
  readonly description: string | null;
  readonly address: string;
  readonly picture: HeadPicture;
  /** The page's own `rel` links. */
  readonly links: readonly HeadLink[];
  /** The site's name and address as structured data; only the home page has them. */
  readonly website: { readonly name: string; readonly url: string } | null;
  /** What makes the page a Post's; `home` is the site's address, which stands for its author. */
  readonly article: (Article & { readonly home: string }) | null;
}

/** A picture's full address, and its words for people who can't see it. Every picture has PICTURE's size and type. */
export interface HeadPicture {
  readonly address: string;
  readonly alt: string;
  /** Set on a picture that shows the page's own title, not the site's name. */
  readonly own?: true;
}

export const PICTURE = { width: 1200, height: 630, type: "image/png" } as const;

/** The one line on the picture in the repository, which `scripts/preview.ts` draws without a name, because every Owner's site serves it (D-104); and the small line on the site's own. */
export const PICTURE_LINE = "A personal site your AI can talk to";

/** The longest description, in characters. */
export const MAX_DESCRIPTION = 200;

/** The page's one address, or null for a page that has none to name: an error, or a page for the Owner alone. */
export const addressOf = (view: PageView): string | null => (view.path === null ? null : `${view.origin}${view.path}`);

export function headOf(view: PageView): PageHeadTags | null {
  const address = addressOf(view);
  if (address === null) return null;
  return {
    title: view.title,
    siteName: view.siteName,
    description: descriptionOf(view),
    address,
    picture: view.picture === undefined ? { address: `${view.origin}${view.assets.picture.href}`, alt: view.assets.picture.alt } : { address: `${view.origin}${view.picture.href}`, alt: view.picture.alt, own: true },
    links: view.links ?? [],
    website: view.layout === "home" ? { name: view.siteName, url: address } : null,
    article: view.article === undefined ? null : { ...view.article, home: `${view.origin}/` },
  };
}

/** What a page's own picture adds to the page's address. */
const PICTURE_FORM = ".png";

/** The page, naming its own picture. The home Page read at its slug keeps the site's: its one address is `/`, whose picture that is. */
export const withPicture = (view: PageView, picture: { readonly version: string; readonly alt: string }): PageView =>
  view.path === null || view.path === "/" ? view : { ...view, picture: { href: `${view.path}${PICTURE_FORM}?v=${picture.version}`, alt: picture.alt } };

function descriptionOf(view: PageView): string | null {
  const intro = view.sections.find((s) => s.level === 1)?.blocks ?? [];
  const said = view.description === undefined ? intro.map(wordsIn) : [view.description];
  const first = said.map((t) => t.replace(/\s+/g, " ").trim()).find((t) => t !== "");
  return first === undefined ? null : shortened(first);
}

/** A paragraph that says what the page is; "" for buttons, a date, an "as of" line, a note or an aside. */
const wordsIn = (b: Block): string => (b.kind === "paragraph" && (b.role === undefined || b.role === "lead") && b.look === undefined && b.aside !== true ? plain(b.inline) : "");

/** Text cut after the last whole sentence that fits, or else at a word, with "…". */
function shortened(text: string): string {
  const characters = [...text];
  if (characters.length <= MAX_DESCRIPTION) return text;
  const fits = characters.slice(0, MAX_DESCRIPTION).join("").length;
  const sentence = [...text.matchAll(/[.!?]["'”’)\]]*(?= )/g)].map((m) => m.index + m[0].length).findLast((end) => end <= fits);
  if (sentence !== undefined) return text.slice(0, sentence);
  const room = characters.slice(0, MAX_DESCRIPTION - 1).join("");
  const space = text[room.length] === " " ? room.length : room.lastIndexOf(" ");
  return `${space > 0 ? room.slice(0, space) : room}…`;
}

/** JSON as a block of data, which never runs. Every character that could end the block, or a line of script, is written as an escape. */
export function dataBlock(value: unknown): string {
  const json = JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `<script type="application/ld+json">${json}</script>`;
}

/** A Post as schema.org has it. It names only a picture that shows the Post's title: a search engine wants one of the Post itself, not the site's. */
const blogPosting = ({ headline, published, updated, author, home }: NonNullable<PageHeadTags["article"]>, url: string, picture: HeadPicture) => ({
  "@context": "https://schema.org",
  "@type": "BlogPosting",
  headline,
  datePublished: published,
  dateModified: updated,
  author: { "@type": "Person", name: author, url: home },
  url,
  ...(picture.own === true ? { image: picture.address } : {}),
});

/** The tags as HTML, one to a line; none for a page without an address. */
export function headTags(tags: PageHeadTags | null): string {
  if (tags === null) return "";
  const { title, siteName, description, address, picture, links, website, article } = tags;
  const property = (name: string, content: string) => `<meta property="${name}" content="${attr(content)}">`;
  const og = (name: string, content: string) => property(`og:${name}`, content);
  return [
    ...(description === null ? [] : [`<meta name="description" content="${attr(description)}">`]),
    `<link rel="canonical" href="${attr(address)}">`,
    ...links.map((l) => `<link rel="${attr(l.rel)}" href="${attr(l.href)}"${l.type === undefined ? "" : ` type="${attr(l.type)}"`}>`),
    og("title", title),
    og("type", article === null ? "website" : "article"),
    og("url", address),
    og("site_name", siteName),
    ...(description === null ? [] : [og("description", description)]),
    og("image", picture.address),
    og("image:type", PICTURE.type),
    og("image:width", String(PICTURE.width)),
    og("image:height", String(PICTURE.height)),
    og("image:alt", picture.alt),
    ...(article === null ? [] : [property("article:published_time", article.published), property("article:modified_time", article.updated)]),
    '<meta name="twitter:card" content="summary_large_image">',
    ...(website === null ? [] : [dataBlock({ "@context": "https://schema.org", "@type": "WebSite", ...website })]),
    ...(article === null ? [] : [dataBlock(blogPosting(article, address, picture))]),
  ]
    .map((line) => `${line}\n`)
    .join("");
}
