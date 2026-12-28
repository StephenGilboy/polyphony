// Answers under /draft/ for the live checks' tests (FUG-0019), written by
// Overture's own page and headers from what Cadence would say.
import { checkDraftAnswer } from "../../../../../edge/workers/overture/src/domain/draft-answer.ts";
import { draftPage } from "../../../../../edge/workers/overture/src/domain/draft-page.ts";
import { draftHeaders } from "../../../../../edge/workers/overture/src/domain/headers.ts";
import { renderPage } from "../../../../../edge/workers/overture/src/domain/render-html.ts";
import { FAKE_ASSETS } from "../../../../../edge/workers/overture/test/fixtures/site.ts";

/** Overture's answer when Cadence's readDraft says `said`, with `over` in place of some headers. */
export function draftAnswerOf(said, over = {}) {
  const { status, view } = draftPage(checkDraftAnswer(new TextEncoder().encode(JSON.stringify(said))), { siteName: "Example Site", assets: FAKE_ASSETS });
  return new Response(renderPage(view), { status, headers: { ...draftHeaders(true, status === 503 ? 30 : undefined), ...over } });
}

/** The answer to a link that nobody made. */
export const noSuchDraft = (over = {}) => draftAnswerOf({ lockdown: "off", draft: "not_found" }, over);
