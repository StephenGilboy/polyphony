// The Owner's Page Tools' answers (FUG-0014 PR 2b, D-383, D-393), pure.
// Every decision about what is listed and which Page holds a Slot is
// fugue-core's (the next Page index and its Slot changes); these map the
// core's answer to a Tool result the same way every time, as
// domain/publishing.ts does for Posts.
import type { NextPageIndexStatus, PageIndexJson } from "@polyphony/fugue";
import { type DraftRow, type OwnerAnswer, listedDrafts } from "./owner.ts";
import { okAnswer } from "./tools.ts";

/** The fixed text fugue.pages adds when there is nothing at all: no Page published and no Page draft. */
export const NO_PAGES_YET = "No Pages yet.";

type SlotChange = NextPageIndexStatus["slots"][number];

/** Where a published Page is read on the configured site, also while it fills the home Slot. Overture's route (`PAGES_PREFIX`, OVT-0011). */
function pageUrl(origin: string, slug: string): string {
  return `${origin}/pages/${slug}`;
}

/** Each Slot change as the core reported it: the Slot, the Page that held it and the Page that holds it now (null for none). */
function slotsOf(changes: readonly SlotChange[]): { slot: string; from: string | null; to: string | null }[] {
  return changes.map((c) => ({ slot: c.slot, from: c.from ?? null, to: c.to ?? null }));
}

/** fugue.publish_page: published (or only a Slot moved), naming every Slot it moved; or nothing to change. */
export function pagePublishedAnswer(slug: string, version: string, status: NextPageIndexStatus): OwnerAnswer {
  const { generation, unchanged } = status;
  const answer = unchanged ? { done: true, unchanged: true, slug, version, generation } : { done: true, slug, version, generation, slots: slotsOf(status.slots) };
  return { result: okAnswer(answer), reason: unchanged ? "unchanged" : null };
}

/** fugue.unpublish_page: unpublished, naming the Slot it freed, if any. */
export function pageUnpublishedAnswer(slug: string, status: NextPageIndexStatus): OwnerAnswer {
  return { result: okAnswer({ done: true, slug, generation: status.generation, slots: slotsOf(status.slots) }), reason: null };
}

/**
 * fugue.pages: the published Pages from the verified Page index (with its
 * generation, the `replaces` for the next publish), which Page holds each
 * Slot, and the stored Page drafts; `more` when there are more drafts than
 * listed. With the site's `origin`, each published Page has its `url`.
 * Before any Page is published and with no draft, exactly
 * `{"pages":[],"drafts":[],"slots":{"home":null}}` and the fixed text.
 */
export function pagesAnswer(index: PageIndexJson | undefined, rows: readonly DraftRow[], more: boolean, origin?: string): OwnerAnswer {
  const pages = (index?.pages ?? []).map((p) => ({
    slug: p.slug,
    version: p.version,
    revision: p.revision,
    ...(p.slot === undefined || p.slot === null ? {} : { slot: p.slot }),
    ...(origin === undefined ? {} : { url: pageUrl(origin, p.slug) }),
  }));
  const home = pages.find((p) => "slot" in p && p.slot === "home")?.slug ?? null;
  const drafts = listedDrafts(rows);
  const body = {
    ...(index === undefined ? {} : { generation: index.generation }),
    pages,
    drafts,
    ...(more ? { more: true } : {}),
    slots: { home },
  };
  const result = okAnswer(body);
  if (pages.length === 0 && drafts.length === 0 && result.kind === "ok") {
    return { result: { kind: "ok", content: [...result.content, { type: "text", text: NO_PAGES_YET }] }, reason: null };
  }
  return { result, reason: null };
}
