// Fugue's Tools by name: three reading Tools over the signed Post index and
// signed Post versions, one over the Pages, the readers' Tools, and the
// Owner's draft, publishing and Page Tools, and the one behind a draft link
// (FUG-0003, FUG-0004, FUG-0005, FUG-0014, FUG-0019). Reached only through the definition in motif.ts.
import type { Args } from "../domain/args.ts";
import {
  TOOL_DISCARD_DRAFT,
  TOOL_DISCARD_PAGE_DRAFT,
  TOOL_DRAFTS,
  TOOL_DRAFT_PAGE,
  TOOL_PAGES,
  TOOL_PUBLISH_PAGE,
  TOOL_SHOW_PAGE_DRAFT,
  TOOL_UNPUBLISH_PAGE,
  TOOL_DRAFT_LINK,
  TOOL_DRAFT_POST,
  TOOL_LATEST,
  TOOL_MY_RESPONSES,
  TOOL_POSTS,
  TOOL_POST_VERSIONS,
  TOOL_PUBLISH_POST,
  TOOL_REACT,
  TOOL_PAGE,
  TOOL_READ,
  TOOL_RESPOND,
  TOOL_RESTORE_VERSION,
  TOOL_SEARCH,
  TOOL_SHARED_DRAFT,
  TOOL_SHOW_DRAFT,
  TOOL_UNPUBLISH_POST,
  TOOL_VOTE,
  TOOL_WITHDRAW,
  TOOL_WITHDRAW_VERSION,
} from "../domain/manifest.ts";
import type { OwnerAnswer } from "../domain/owner.ts";
import { NO_COUNTS, type ToolOutcome, outcome } from "../domain/tools.ts";
import { discardDraft, draftLink, draftPost, drafts, showDraft } from "./drafts.ts";
import { discardPageDraft, draftPage, pages, publishPage, showPageDraft, unpublishPage } from "./page-tools.ts";
import { postVersions, posts, publishPost, restoreVersion, unpublishPost, withdrawVersion } from "./publishing.ts";
import { type ToolContext, latest, read, readPage, search, storageFailure } from "./reading.ts";
import { respond } from "./responding.ts";
import { myResponses, withdraw } from "./listing.ts";
import { sharedDraft } from "./shared-draft.ts";
import { react, vote } from "./tallying.ts";

function owned(a: OwnerAnswer): ToolOutcome {
  return outcome(a.result, a.reason, NO_COUNTS);
}

/** Runs one Tool, for a call that the shared pipeline accepted. */
export async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  try {
    switch (args.tool) {
      case TOOL_LATEST:
        return await latest(ctx, args.cursor);
      case TOOL_SEARCH:
        return await search(ctx, args.words);
      case TOOL_READ:
        return await read(ctx, args.slug);
      case TOOL_PAGE:
        return await readPage(ctx, args.at);
      case TOOL_RESPOND:
        return await respond(ctx, args.slug, args.response);
      case TOOL_REACT:
        return await react(ctx, args.slug, args.text);
      case TOOL_VOTE:
        return await vote(ctx, args.slug, args.poll, args.text);
      case TOOL_MY_RESPONSES:
        return await myResponses(ctx);
      case TOOL_WITHDRAW:
        return await withdraw(ctx, args.reference);
      case TOOL_DRAFT_POST:
        return owned(await draftPost(ctx, args.text));
      case TOOL_DRAFTS:
        return owned(await drafts(ctx));
      case TOOL_SHOW_DRAFT:
        return owned(await showDraft(ctx, args.slug));
      case TOOL_DISCARD_DRAFT:
        return owned(await discardDraft(ctx, args.slug));
      case TOOL_DRAFT_LINK:
        return owned(await draftLink(ctx, args.slug, args.kind));
      case TOOL_SHARED_DRAFT:
        return owned(await sharedDraft(ctx, args.secret));
      case TOOL_PUBLISH_POST:
        return owned(await publishPost(ctx, args.slug, args.version, args.replaces, args.push));
      case TOOL_UNPUBLISH_POST:
        return owned(await unpublishPost(ctx, args.slug, args.replaces));
      case TOOL_RESTORE_VERSION:
        return owned(await restoreVersion(ctx, args.slug, args.version));
      case TOOL_POST_VERSIONS:
        return owned(await postVersions(ctx, args.slug));
      case TOOL_POSTS:
        return owned(await posts(ctx));
      case TOOL_WITHDRAW_VERSION:
        return owned(await withdrawVersion(ctx, args.slug, args.version));
      case TOOL_DRAFT_PAGE:
        return owned(await draftPage(ctx, args.text));
      case TOOL_SHOW_PAGE_DRAFT:
        return owned(await showPageDraft(ctx, args.slug, args.slot));
      case TOOL_DISCARD_PAGE_DRAFT:
        return owned(await discardPageDraft(ctx, args.slug));
      case TOOL_PUBLISH_PAGE:
        return owned(await publishPage(ctx, args.slug, args.version, args.replaces, args.slot));
      case TOOL_UNPUBLISH_PAGE:
        return owned(await unpublishPage(ctx, args.slug, args.replaces));
      case TOOL_PAGES:
        return owned(await pages(ctx));
    }
  } catch {
    // D1 or R2 failed mid-Tool.
    return storageFailure();
  }
}
