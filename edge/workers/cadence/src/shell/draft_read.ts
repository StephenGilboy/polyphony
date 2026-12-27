// Cadence's draft read (FUG-0019, D-463): Overture hands over the secret of a
// draft link and gets back the draft behind it, `changed` or `not_found`.
// Nobody is signed in: the claims are for the chat Subject on the Grant
// `page`, with `fugue:preview` alone, and the secret is all there is.
//
// Its steps are the page read's (page_read.ts): the arguments' types,
// Cadence's config, Lockdown and the registry; then the secret's form, the
// limit under a count of its own, the claim keys, Counterpoint's call check
// and Fugue. No Copy is made, so there is no Copy key either. Every failure
// is the one `unavailable`; only the log line says which, and it never holds
// the secret or anything of the draft.
import { type DraftReadAnswer, PREVIEW_SCOPE, SHARED_DRAFT_TOOL, draftAnswerOf, isDraftSecret } from "../domain/draft_read.ts";
import { type ReadEnd, motifOfTool } from "../domain/page_read.ts";
import { breakersFor } from "./breakers.ts";
import type { CadenceOutcome } from "./log.ts";
import type { WaitUntil } from "./mcp.ts";
import { type Request, readyToRead, recordReads, sendRead, served } from "./page_read.ts";

const UNAVAILABLE = { lockdown: "off", problem: "unavailable" } as const;

/** How the log names a call that came to no answer. */
const OUTCOMES: Readonly<Partial<Record<ReadEnd["end"], CadenceOutcome>>> = { transport: "motif_error", internal: "internal" };

export function readDraft(env: Record<string, unknown>, ctx: WaitUntil, secret: unknown, request: Omit<Request, "freshKeys">, ceilingMs: number): Promise<DraftReadAnswer> {
  return served<DraftReadAnswer>(env, ctx, "draft-read", [secret], { ...request, freshKeys: [] }, ceilingMs, async ({ page, config }, log, refuse) => {
    if (!isDraftSecret(secret as string)) return refuse({ lockdown: "off", draft: "not_found" }, "not_found", "ok");
    const ready = await readyToRead(page, config, "page:draft");
    if (!ready.ok) return refuse(UNAVAILABLE, ready.reason, ready.outcome);
    const { snapshot, routing, policy } = page.view;
    const context = { issuer: page.issuer, request: page.requestId, scope: PREVIEW_SCOPE };
    // Lockdown was answered above (off), so the gate holds it off.
    const allowed = routing.motifs.pageCheckCall(context, SHARED_DRAFT_TOOL, Math.floor(Date.now() / 1000), { lockedDown: false, snapshot, breakers: breakersFor(env) }, policy);
    if (!allowed.ok) return refuse(UNAVAILABLE, `claims:${allowed.error.type}`);
    const motif = motifOfTool(SHARED_DRAFT_TOOL);
    log.motif = motif;
    log.tool = SHARED_DRAFT_TOOL;
    const sent = await sendRead(page, allowed.value, { secret }, ready.keys);
    recordReads(page, [{ motif, end: sent.end }]);
    if (sent.end === "deadline") return refuse(UNAVAILABLE, "deadline", sent.sent ? "motif_timeout" : "refused");
    if (sent.end !== "answer") return refuse(UNAVAILABLE, sent.end, OUTCOMES[sent.end]);
    const answer = draftAnswerOf(sent.text);
    if (typeof answer === "string") return refuse(UNAVAILABLE, answer, answer === "motif_error" ? "tool_error" : "bad_answer");
    if (answer.draft !== "shown") log.reason = answer.draft;
    return { lockdown: "off", ...answer };
  });
}
