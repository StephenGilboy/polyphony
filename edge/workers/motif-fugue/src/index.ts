// The Fugue Motif's Worker (FUG-0003, FUG-0004, FUG-0005, FUG-0014): three
// reading Tools over the signed Post index and signed Post versions, the
// readers' Tools, and the Owner's draft, publishing and Page Tools. Reached only over a service binding
// from Cadence (no routes, no workers.dev); every call carries Scope claims
// that Counterpoint checks (D-04, D-24).
import { WorkerEntrypoint } from "cloudflare:workers";
import { type BackupEntrypoint, copyReader, describeCopies } from "@polyphony/backup";
import { backup } from "./shell/backup.ts";
import { type Args, parseArgs } from "./domain/args.ts";
import {
  MOTIF,
  TOOL_DISCARD_DRAFT,
  TOOL_DISCARD_PAGE_DRAFT,
  TOOL_DRAFTS,
  TOOL_DRAFT_PAGE,
  TOOL_PAGES,
  TOOL_PUBLISH_PAGE,
  TOOL_SHOW_PAGE_DRAFT,
  TOOL_UNPUBLISH_PAGE,
  TOOL_DRAFT_POST,
  TOOL_LATEST,
  TOOL_MY_RESPONSES,
  TOOL_POST_VERSIONS,
  TOOL_PUBLISH_POST,
  TOOL_REACT,
  TOOL_PAGE,
  TOOL_READ,
  TOOL_RESPOND,
  TOOL_RESTORE_VERSION,
  TOOL_SEARCH,
  TOOL_SHOW_DRAFT,
  TOOL_UNPUBLISH_POST,
  TOOL_VOTE,
  TOOL_WITHDRAW,
  TOOL_WITHDRAW_VERSION,
  fugueManifest,
} from "./domain/manifest.ts";
import type { OwnerAnswer } from "./domain/owner.ts";
import { NO_COUNTS, type ToolOutcome, outcome } from "./domain/tools.ts";
import { discardDraft, draftPost, drafts, showDraft } from "./shell/drafts.ts";
import { discardPageDraft, draftPage, pages, publishPage, showPageDraft, unpublishPage } from "./shell/page-tools.ts";
import { postVersions, publishPost, restoreVersion, unpublishPost, withdrawVersion } from "./shell/publishing.ts";
import { type Env, type MotifDomain, handleCall, manifestJson } from "./shell/motif.ts";
import { type ToolContext, latest, read, readPage, search, storageFailure } from "./shell/reading.ts";
import { respond } from "./shell/responding.ts";
import { myResponses, withdraw } from "./shell/listing.ts";
import { react, vote } from "./shell/tallying.ts";

function owned(a: OwnerAnswer): ToolOutcome {
  return outcome(a.result, a.reason, NO_COUNTS);
}

async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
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
      case TOOL_PUBLISH_POST:
        return owned(await publishPost(ctx, args.slug, args.version, args.replaces, args.push));
      case TOOL_UNPUBLISH_POST:
        return owned(await unpublishPost(ctx, args.slug, args.replaces));
      case TOOL_RESTORE_VERSION:
        return owned(await restoreVersion(ctx, args.slug, args.version));
      case TOOL_POST_VERSIONS:
        return owned(await postVersions(ctx, args.slug));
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

const domain: MotifDomain<Args> = { motif: MOTIF, manifest: fugueManifest, parseArgs, runTool };

export class FugueMotif extends WorkerEntrypoint<Env> {
  /** The Tool manifest, as JSON text. */
  async manifest(): Promise<string> {
    return manifestJson(domain);
  }

  /**
   * Calls a Tool with signed Scope claims; a ToolResult as JSON text. The
   * last three values are read by no Tool here: they are passed on because
   * the claims cover them (D-409).
   */
  async call(signedClaims: string, tool: string, argsJson: string, metaJson?: string | null, requestState?: string | null, inputResponsesJson?: string | null): Promise<string> {
    return handleCall(domain, this.env, signedClaims, { tool, argsJson, metaJson, requestState, inputResponsesJson });
  }
}

/** Hands this Worker's sealed, signed copy of itself to the `backup` Worker, the only one that may bind it (OPS-0005). */
export class Backup extends WorkerEntrypoint<Readonly<Record<string, unknown>>> implements BackupEntrypoint {
  async describe() {
    return describeCopies(backup);
  }

  async copy(set: string) {
    return copyReader(backup, this.env, set);
  }
}

export default FugueMotif;
