// The confirm page (FER-0013, D-426): GET says what a Confirmation will do
// and asks for an Owner code; POST, from here or any page on this site,
// takes it. Everything that can say no comes before checkOwnerCode, so a
// bad request never costs a guess. The code's spend, the confirmation and
// its Audit entry are one batch. Nothing here logs a reference or a code.
import { type ConfirmationKind, PENDING_LIFETIME_SECS, confirmStep } from "@polyphony/counterpoint";
import { makeAuditEntry } from "../../domain/audit/audit.ts";
import { CONFIRM_FORM_MAX, confirmFormOf, referenceIn, returnTo } from "../../domain/grants_view/owner_confirmation.ts";
import type { AlertKind } from "../../domain/owner_grant/alert.ts";
import { codeKind, mustWaitForNextStep } from "../../domain/owner_grant/code.ts";
import { type ConfirmEndedReason, renderConfirm, renderConfirmEnded, renderConfirmSignedOut } from "../../domain/pages/confirm.ts";
import type { OwnerStepError } from "../../domain/pages/grants.ts";
import { pageHeaders } from "../../domain/pages/headers.ts";
import { sameOrigin } from "../../domain/sign_in/links.ts";
import { nowSeconds } from "../oauth/clock.ts";
import { formOf } from "../oauth/link.ts";
import { logFermata } from "../oauth/log.ts";
import { unavailableNow } from "../oauth/respond.ts";
import type { SignInContext } from "../oauth/sign_in/index.ts";
import { alertOwner } from "../owner_grant/alert.ts";
import { ownerBackupKeyFrom } from "../owner_grant/backup.ts";
import { checkOwnerCode } from "../owner_grant/check.ts";
import { ownerTotpKeyFor } from "../owner_grant/totp.ts";
import { pagesFor } from "../pages.ts";
import { record, spendFacts } from "../safety_log/index.ts";
import { type ConfirmationKey, type StoredConfirmation, appendAudit, commitOwnerCode, confirmStatements, endConfirmation, lastUsedStep, readConfirmation } from "../storage/index.ts";
import { confirmationHash, pageOf } from "./confirmations.ts";
import { useOwnerSession } from "./owner_session.ts";
import { hexId } from "./session.ts";

type Answer = { readonly error?: OwnerStepError; readonly typed?: string; readonly wait?: true };

const ENDED_STATUS: Record<ConfirmEndedReason, number> = { none: 410, late: 410, locked: 429 };

export async function confirmPage(request: Request, c: SignInContext): Promise<Response> {
  const p = await pagesFor(c.env);
  if (p === null) return unavailableNow();
  const post = request.method === "POST";
  if (!post && request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET, POST", "cache-control": "no-store" } });
  const url = new URL(request.url);
  if (post && !sameOrigin(url.origin, request.headers.get("origin"), request.headers.get("sec-fetch-site"))) {
    logFermata(c.fermata.log, "owner_confirm_cross_site");
    return new Response("Cross-site requests are refused.\n", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  const headers = pageHeaders(p.config.hsts);
  const now = nowSeconds();
  const session = await useOwnerSession({ cookie: request.headers.get("cookie"), pages: p, db: c.db, fermata: c.fermata, now });
  if (session === "failed") return unavailableNow();
  if (session === null) return new Response(renderConfirmSignedOut(p.shell), { status: post ? 403 : 200, headers });

  const ended = (reason: ConfirmEndedReason) => new Response(renderConfirmEnded({ ...p.shell, reason }), { status: ENDED_STATUS[reason], headers });
  const form = post ? confirmFormOf((await formOf(request, CONFIRM_FORM_MAX)) ?? "") : null;
  const reference = post ? (form?.reference ?? null) : referenceIn(url.searchParams);
  if (reference === null) return ended("none");
  const key: ConfirmationKey = { hash: await confirmationHash(p, reference), sessionHash: session.hash };
  const found = await standing(c, key, now);
  if (found === "failed") return unavailableNow();
  const goOn = (to: string) => new Response(null, { status: 303, headers: { location: returnTo(to, reference), "cache-control": "no-store" } });
  if (found.step === "Refused") return ended("none");
  // Confirmed before and not used yet: a second press lands where the first did, and no code is checked.
  if (found.step === "Already") return goOn(found.page.return_path);
  const show = (status: number, answer: Answer = {}) => new Response(renderConfirm({ ...p.shell, sentence: found.page.sentence, reference, lifetime: PENDING_LIFETIME_SECS, ...answer }), { status, headers });
  if (form === null) return show(200);

  const owner = session.subjectId;
  const typed = form.code;
  const totpKey = await ownerTotpKeyFor(c.env, c.db, c.fermata.ownerSubjectId);
  const confirm = confirmStatements(c.db, key, now);
  if (totpKey === null || confirm === null) {
    logFermata(c.fermata.log, "owner_confirm_failed");
    return unavailableNow();
  }
  // The Owner has often just signed in with the code the app still shows: say wait, and count nothing. A backup code needn't wait.
  if (codeKind(typed).kind === "Totp") {
    const used = await lastUsedStep(c.db, owner);
    const wait = used.ok ? mustWaitForNextStep(used.value, now) : null;
    if (wait === null) return unavailableNow();
    if (wait) return show(409, { wait: true });
  }

  const guessId = hexId();
  const outcome = await checkOwnerCode(c.db, { use: { confirm: found.kind }, key: totpKey, backupKey: await ownerBackupKeyFrom(c.env), owner, code: typed, now, guessId });
  if (outcome.kind === "failed") return unavailableNow();
  const alert = (kind: AlertKind) =>
    alertOwner({ env: c.env, f: c.fermata, db: c.db, waitUntil: c.waitUntil, request, siteName: p.shell.siteName, kind, owner, now, pending: null, place: "confirm", pastCodeStep: true });
  if ((outcome.kind === "Refuse" || outcome.kind === "Deny") && outcome.spentReuse) alert("backup_spent_reuse");
  if (outcome.kind === "Refuse") return show(400, { error: "refused", typed });
  if (outcome.kind === "Deny" || outcome.kind === "Locked") {
    if (outcome.kind === "Deny") {
      await audit(c, "owner_view_denied", owner);
      logFermata(c.fermata.log, "owner_confirm_denied");
    }
    alert(outcome.kind === "Deny" ? "denied" : "locked");
    if (!(await endConfirmation(c.db, key)).ok) {
      logFermata(c.fermata.log, "owner_confirm_failed");
      return unavailableNow();
    }
    return ended("locked");
  }

  if (!(await record(c.env, c.fermata.log, spendFacts(outcome.spend, guessId)))) return unavailableNow();
  const committed = await commitOwnerCode(c.db, { owner, guessId, spend: outcome.spend }, confirm);
  if (!committed.ok) {
    logFermata(c.fermata.log, "owner_confirm_failed");
    return unavailableNow();
  }
  if (!committed.value) {
    // The code was right and isn't spent. What stands now says why: a second press that won, or an end that came first.
    const left = await standing(c, key, now);
    if (left === "failed") return unavailableNow();
    if (left.step !== "Go") {
      logFermata(c.fermata.log, "owner_confirm_lost");
      return left.step === "Already" ? goOn(left.page.return_path) : ended("late");
    }
    // Still open: another request used this code first. The guess stays counted, and the Audit log says so.
    await audit(c, "owner_totp_failed", owner);
    return show(400, { error: "refused", typed });
  }
  if ("backup" in outcome.spend) {
    await audit(c, "owner_backup_code_used", owner);
    alert("backup_used");
  }
  logFermata(c.fermata.log, "owner_confirmed");
  return goOn(found.page.return_path);
}

type Standing = { readonly step: "Refused" } | { readonly step: "Go" | "Already"; /** Counterpoint's list knows it, or there would be no page. */ readonly kind: ConfirmationKind; readonly page: NonNullable<ReturnType<typeof pageOf>> };

/** What the confirm form would do to this session's Confirmation now, with its page. "failed" when storage didn't answer (logged). */
async function standing(c: SignInContext, key: ConfirmationKey, now: number): Promise<Standing | "failed"> {
  const read = await readConfirmation(c.db, key);
  if (!read.ok) {
    logFermata(c.fermata.log, "owner_confirm_failed");
    return "failed";
  }
  const stored: StoredConfirmation | null = read.value;
  const step = stored === null ? null : confirmStep(stored.row, true, now);
  const page = stored === null ? null : pageOf(stored);
  if (step === null || !step.ok || step.value === "Refused" || page === null) return { step: "Refused" };
  return { step: step.value, kind: stored?.row.kind as ConfirmationKind, page };
}

async function audit(c: SignInContext, event: "owner_view_denied" | "owner_totp_failed" | "owner_backup_code_used", subjectId: string): Promise<void> {
  const entry = makeAuditEntry({ event, subjectId });
  if (!entry.ok || !(await appendAudit(c.db, entry.value)).ok) logFermata(c.fermata.log, "owner_confirm_failed");
}
