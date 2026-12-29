// The Owner's publishing Tools' answers (FUG-0004 PR 3, D-376), pure. Every
// decision about what may be listed is fugue-core's (the next index, the
// stale-replaces refusal, the restored draft); these map the core's answer
// to a Tool result the same way every time. A refusal is an ok answer,
// `{ done: false, refusal }`, as the draft Tools' are, since Cadence shows
// a client only a fixed text for a Tool error.
import type { BindingError, PostIndexJson } from "@polyphony/fugue";
import { type Finding, type OwnerAnswer, findingsOf } from "./owner.ts";
import { INTERNAL, UNAVAILABLE, okAnswer, reasonOf, rulesOf } from "./tools.ts";

/** Published, or nothing to change (the version is already listed). */
export function publishedAnswer(slug: string, version: string, generation: number, unchanged: boolean): OwnerAnswer {
  const answer = unchanged ? { done: true, unchanged: true, slug, version, generation } : { done: true, slug, version, generation };
  return { result: okAnswer(answer), reason: unchanged ? "unchanged" : null };
}

/** Unpublished. */
export function unpublishedAnswer(slug: string, generation: number): OwnerAnswer {
  return { result: okAnswer({ done: true, slug, generation }), reason: null };
}

/** A refusal the Owner can act on: `not_found`, `not_listed`, `listed`. */
export function refusalAnswer(refusal: "not_found" | "not_listed" | "listed"): OwnerAnswer {
  return { result: okAnswer({ done: false, refusal }), reason: refusal };
}

/** Someone published since the Owner read: the generation now, when known. */
export function staleAnswer(generation: number | undefined): OwnerAnswer {
  const answer = generation === undefined ? { done: false, refusal: "replaces_stale" } : { done: false, refusal: "replaces_stale", generation };
  return { result: okAnswer(answer), reason: "replaces_stale" };
}

/**
 * The core refused the next index: a stale `replaces` (with the current
 * generation), a slug not listed for an unpublish, or the draft's own
 * findings by path and rule. Anything else is internal.
 */
export function nextRefusedAnswer(error: BindingError, current: number): OwnerAnswer {
  const rules = rulesOf(error);
  if (rules.includes("replaces_stale")) return staleAnswer(current);
  if (rules.length === 1 && rules[0] === "not_listed") return refusalAnswer("not_listed");
  const findings: Finding[] | undefined = findingsOf(error);
  if (findings === undefined) return { result: INTERNAL, reason: reasonOf(error) };
  return { result: okAnswer({ done: false, refusal: "refused", findings }), reason: reasonOf(error) };
}

/** Publishing can't go on (no usable signing key, an index that can't be built on, a signature that didn't verify): unavailable, nothing written. */
export function cannotPublish(reason: string): OwnerAnswer {
  return { result: UNAVAILABLE, reason };
}

/** A history row; published_at is null only for a listed version shown from the index after its row was lost. */
export type VersionRow = { readonly version: string; readonly published_at: number | null; readonly generation: number };

const VERSION_SHAPE = /^[0-9a-f]{64}$/;

/**
 * fugue.post_versions: the stored versions, newest first; `listed` comes
 * from the verified index, everything else from unsigned history (D-232),
 * so every row says `unsigned`. A row whose version isn't a version's shape
 * is left out.
 */
export function versionsAnswer(rows: readonly VersionRow[], listed: string | undefined): OwnerAnswer {
  const versions = rows
    .filter((r) => VERSION_SHAPE.test(r.version) && Number.isSafeInteger(r.generation) && (r.published_at === null || Number.isSafeInteger(r.published_at)))
    .map((r) => ({ version: r.version, generation: r.generation, published_at: r.published_at, listed: r.version === listed, unsigned: true }));
  return { result: okAnswer({ versions }), reason: null };
}

/** The most Posts, and the most unpublished slugs, fugue.posts lists. Structural, not a limit on Posts. */
export const MAX_POSTS_LISTED = 100;

/** Whether the mark lets the lists show a Post: the index holds only `false` (FUG-0017). */
function isDiscoverable(entry: { readonly discoverable?: boolean | null }): boolean {
  return entry.discoverable !== false;
}

/** Whether `slug` will be listed once it is published, if nothing says otherwise: what the index holds for it, published or not; a Post it doesn't know is discoverable. */
export function willBeDiscoverable(index: PostIndexJson | undefined, slug: string): boolean {
  return [...(index?.posts ?? []), ...(index?.unpublished ?? [])].every((e) => e.slug !== slug || isDiscoverable(e));
}

type Entered = { readonly slug: string; readonly feed_at: string };

/** The newest in the Feed first, by the index: times in one fixed form, and slugs as the core orders a tie. */
function newestFirst(a: Entered, b: Entered): number {
  if (a.feed_at !== b.feed_at) return a.feed_at > b.feed_at ? -1 : 1;
  return a.slug > b.slug ? -1 : 1;
}

/**
 * fugue.posts: the index's generation (0 before anything was published), the
 * `replaces` for the next publish; the published Posts, those that are off
 * first; and the unpublished ones that are off. `more` and
 * `more_unpublished` when there are others.
 */
export function postsAnswer(index: PostIndexJson | undefined): OwnerAnswer {
  const posts = [...(index?.posts ?? [])].sort((a, b) => Number(isDiscoverable(a)) - Number(isDiscoverable(b)) || newestFirst(a, b));
  const off = (index?.unpublished ?? []).filter((e) => !isDiscoverable(e)).sort(newestFirst);
  const body = {
    generation: index?.generation ?? 0,
    posts: posts.slice(0, MAX_POSTS_LISTED).map((p) => ({ slug: p.slug, version: p.version, revision: p.revision, discoverable: isDiscoverable(p) })),
    ...(posts.length > MAX_POSTS_LISTED && { more: true }),
    unpublished_off: off.slice(0, MAX_POSTS_LISTED).map((e) => e.slug),
    ...(off.length > MAX_POSTS_LISTED && { more_unpublished: true }),
  };
  return { result: okAnswer(body), reason: null };
}

/** fugue.withdraw_version: deleted. */
export function withdrawnAnswer(): OwnerAnswer {
  return { result: okAnswer({ done: true }), reason: null };
}
