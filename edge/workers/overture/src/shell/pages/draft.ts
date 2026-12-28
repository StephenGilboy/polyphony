// Serves a draft's page (FUG-0019, D-463): one read through Cadence, with no
// Copy of any kind, and one log line. The line holds fixed words only: never
// the secret, the slug, the code or a word of the draft.
import { PAGE_TIMES } from "../../domain/compose/config.ts";
import { draftPage } from "../../domain/draft-page.ts";
import { draftHeaders } from "../../domain/headers.ts";
import type { PageAssets } from "../../domain/home.ts";
import { renderPage } from "../../domain/render-html.ts";
import { askDraft } from "./read.ts";
import type { PageLine, ServedPage } from "./visit.ts";

export interface DraftSite {
  readonly origin: string;
  readonly siteName: string;
  readonly assets: PageAssets;
  /** Whether the footer has the Posts (FUG-0010). */
  readonly postsPage: boolean;
  readonly hsts: boolean;
  /** When the request arrived, in milliseconds. */
  readonly startedMs: number;
}

export async function serveDraft(publicChat: unknown, secret: string, site: DraftSite, log: (line: PageLine) => void): Promise<ServedPage> {
  const requestId = crypto.randomUUID();
  const answer = await askDraft(publicChat, secret, { deadlineMs: PAGE_TIMES.readDeadlineMs, waitMs: PAGE_TIMES.pageDeadlineMs, requestId });
  const { status, view, reason } = draftPage(answer, site);
  const body = renderPage(view);
  log({ request_id: requestId, reason, status, duration_ms: Date.now() - site.startedMs });
  return { status, body, headers: draftHeaders(site.hsts, status === 503 ? PAGE_TIMES.retrySecs : undefined) };
}
