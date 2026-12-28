// fugue.shared_draft's flow (FUG-0019, D-463): the draft behind a link, for
// the page that shows it. It reads, and changes nothing. The secret is hashed
// before it reaches storage, and is in no answer.
import { checkDraft, checkPage, checkPageDraft, checkPost } from "@polyphony/fugue";
import { type OwnerAnswer, unavailableAnswer } from "../domain/owner.ts";
import { changedAnswer, isLinkSecret, noLinkAnswer, opens, sharedDraftAnswer } from "../domain/shared-draft.ts";
import { reasonOf } from "../domain/tools.ts";
import { sha256 } from "./asking.ts";
import { diffOf } from "./drafts.ts";
import { pageDiffOf } from "./page-tools.ts";
import type { ToolContext } from "./reading.ts";

export async function sharedDraft(ctx: ToolContext, secret: string): Promise<OwnerAnswer> {
  if (ctx.siteOrigin === undefined || !isLinkSecret(secret)) return noLinkAnswer();
  const link = await ctx.store.liveLink(await sha256(secret), ctx.now);
  if (link === undefined) return noLinkAnswer();
  // Text, version and code from one read, so the page never shows one draft with another's code.
  const draft = await ctx.store.codedDraft(link.slug, link.kind);
  if (draft === undefined || !opens(link, draft)) return changedAnswer();
  const check = link.kind === "post" ? checkDraft : checkPageDraft;
  const checked = check(draft.text, ctx.environment, ctx.now, ctx.ownCredential, ctx.config);
  if (!checked.ok) return unavailableAnswer(`draft:${reasonOf(checked.error)}`);
  const { slug, text, version } = checked.value;
  if (slug !== link.slug || text !== draft.text || version !== link.version) return unavailableAnswer("draft-not-canonical");
  // The same bytes, with their Text and Quotes as the tree fugue.read gives, which is what the site draws.
  const read = link.kind === "post" ? checkPost(text) : checkPage(text);
  if (!read.ok) return unavailableAnswer(`draft:${reasonOf(read.error)}`);
  const { diff, reason } = link.kind === "post" ? await diffOf(ctx, checked.value) : await pageDiffOf(ctx, checked.value, undefined);
  return sharedDraftAnswer(link.kind, read.value, link.code, diff?.status ?? null, reason);
}
