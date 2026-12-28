// Serves a Post's own page and its twin (FUG-0010, D-438): one Panel read,
// for `fugue.read` with the Post's slug, and nothing else. It shares the
// Copies, the deadlines and the Resting table of every page with an address.
import type { PageBlock } from "@polyphony/counterpoint";
import type { PageInput } from "../../domain/compose/page.ts";
import { POSTS_PREFIX, postSubject, subjectKind } from "../../domain/compose/post.ts";
import { composeSubject } from "../../domain/compose/subject.ts";
import { outcomesUnder } from "./outcomes.ts";
import { askPanels } from "./panels.ts";
import { type Asked, type PageDeps, type PageLog, type ServedPage, openVisit } from "./visit.ts";

export interface PostPage extends Asked {
  /** In Fugue's form (slug.ts). */
  readonly slug: string;
  readonly frame: Pick<PageInput, "siteName" | "mcpUrl" | "accents" | "assets" | "flags">;
}

/** The page as a Response's parts, or null when there is no such Post for a visitor. */
export async function servePost(publicChat: unknown, page: PostPage, log: PageLog, deps: PageDeps = {}): Promise<ServedPage | null> {
  const { slug, frame, origin } = page;
  const subject = postSubject(origin, slug);
  const visit = openVisit(publicChat, "path", page, log, deps);
  const blocks: PageBlock[] = [{ type: "panel", kind: "fugue.read", args: { slug } }];
  const { read, copies, keep } = await askPanels(visit, { place: "path", tier: "public", kinds: new Map([["fugue.read", subjectKind(subject)]]) }, JSON.stringify({ place: "path", blocks })).done;
  keep();
  const composed = composeSubject({ ...frame, origin, path: `${POSTS_PREFIX}${slug}`, subject, answer: read.answer, copies, outcomeOf: outcomesUnder(page.pages), now: Math.floor(visit.now() / 1000), tier: "public" });
  return composed.page === "not_found" ? null : visit.serve(composed, read.reason);
}
