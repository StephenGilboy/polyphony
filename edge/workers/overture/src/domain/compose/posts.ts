// The list at /posts from `fugue.latest`'s answer (FUG-0010, D-438). Pure.
// The answer holds only the newest entries and doesn't say whether any was
// left out, so the page never claims that all Posts are there. What it says
// about the list is an aside: the lead alone says what the page is, to a
// search engine too (OVT-0016).
import type { Block, HeadLink, Inline } from "../home.ts";
import { ATOM_PATH, JSON_FEED_PATH, POSTS_PATH } from "../posts.ts";
import { latestPosts, noPosts } from "./panels/latest.ts";
import { licence } from "./panels/read.ts";
import type { Subject, SubjectText } from "./subject.ts";
import { fields, liveHref } from "./text.ts";

const t = (text: string): Inline => ({ kind: "text", text });
const aside = (...inline: readonly Inline[]): Block => ({ kind: "paragraph", aside: true, inline });

function postsText(value: unknown, origin: string, ownerName: string): SubjectText | null {
  const answered = fields(value)?.licence;
  const [posts, terms] = [latestPosts(value), licence(answered, "any-https")];
  if (posts === null || terms === null) return null;
  const href = liveHref(String(fields(answered)?.url));
  const links: HeadLink[] = [...(href === null ? [] : [{ rel: "license", href }]), { rel: "alternate", href: `${origin}${POSTS_PATH}.md`, type: "text/markdown" }];
  return {
    title: "Posts",
    intro: [
      { kind: "paragraph", role: "lead", inline: [t(`Posts by ${ownerName}, newest first.`)] },
      aside(t("Your AI app can read these too, and so can a feed reader: "), { kind: "page", label: "Atom", path: ATOM_PATH }, t(" or "), { kind: "page", label: "JSON Feed", path: JSON_FEED_PATH }, t(".")),
      ...(posts.length === 0 ? [aside(t(noPosts(value)))] : [{ kind: "posts", items: posts } as const, aside(t("These are the newest posts. Older posts keep their address."))]),
      terms,
    ],
    items: [],
    links,
  };
}

/** The page that lists the Posts; the Owner's name comes from the site config. */
export const postsSubject = (origin: string, ownerName: string): Subject => ({
  read: (value) => postsText(value, origin, ownerName),
  missing: "The posts can't be loaded right now.",
  ask: null,
});
