// The Confirmation question's round trip (FUG-0018, D-462): Fugue asks the
// Owner, in the connected app, before anything the public sees changes.
//
// First call: the flow runs up to its first write and hands its question to
// the gate. The gate stores it, bound to who asked, the Tool, its arguments,
// the words and the index generation, and answers input_required.
//
// Retry (a call with a requestState): the row is claimed first, by one
// UPDATE bound to the same Subject, Grant, Tool, slug and arguments, unused
// and unexpired, so a late, replayed or borrowed answer finds nothing. Only
// a yes runs the flow again, from its start on what is stored now, and its
// gate opens only for the same words and the same generation.
//
// A yes proves that the connected app said yes, not who pressed (D-462).
import { checkAnswers, checkInputRequired, formElicitationDeclared, readRetry } from "@polyphony/counterpoint";
import type { Result } from "@polyphony/fugue";
import type { CallInput } from "@polyphony/motif/domain";
import { CONFIRM_KEY, ENDED_SWEEP, QUESTION_SECS, askedAnswer, cannotWord, notDoneAnswer, questionForm } from "../domain/asking.ts";
import type { OwnerAnswer } from "../domain/owner.ts";
import { reasonOf } from "../domain/tools.ts";
import type { ToolContext } from "./reading.ts";
import type { QuestionKey } from "./storage.ts";

/** What stops a flow before its first write: the answer to give, or undefined to go on. Every flow that changes what is public awaits it. */
export type Gate = (question: Result<string>, generation: number) => Promise<OwnerAnswer | undefined>;

/** Whether this request declares that its client shows forms (Counterpoint's rule). */
function formsShown(input: CallInput): boolean {
  if (input.meta === null) return false;
  let meta: unknown;
  try {
    meta = JSON.parse(input.meta);
  } catch {
    return false;
  }
  const declared = formElicitationDeclared(meta);
  return declared.ok && declared.value;
}

/** The SHA-256 of `text`, in hex. */
export async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A question's handle: 128 random bits. */
function newHandle(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Asks `message`: stores the question, then answers input_required. Nothing is stored for a form that fails its check. */
async function ask(ctx: ToolContext, input: CallInput, key: QuestionKey, message: string, generation: number): Promise<OwnerAnswer> {
  if (!formsShown(input)) return notDoneAnswer("cannot_ask");
  const handle = newHandle();
  const asked = askedAnswer(questionForm(message), handle);
  const checked = checkInputRequired(JSON.stringify(asked.result));
  if (!checked.ok) return cannotWord(checked.error.type);
  const row = { handle: await sha256(handle), question: await sha256(message), generation, expires: ctx.now + QUESTION_SECS };
  await ctx.store.openQuestion(key, row, ctx.now, ENDED_SWEEP);
  return asked;
}

type Yes = { readonly yes: true; readonly question: string; readonly generation: number };

/** The question this retry answers, if the answer is yes; otherwise what to say. The row is spent whatever the answer is. */
async function answered(ctx: ToolContext, input: CallInput, key: QuestionKey, requestState: string): Promise<Yes | OwnerAnswer> {
  // Before the claim, so a client that can't show forms spends nothing.
  if (!formsShown(input)) return notDoneAnswer("cannot_ask");
  const retry = readRetry(requestState, input.inputResponses ?? "{}");
  if (!retry.ok) return notDoneAnswer("question_closed", `retry:${retry.error.type}`);
  const handle = await sha256(retry.value.request_state);
  const row = await ctx.store.claimQuestion(key, handle, ctx.now);
  if (row === undefined) return notDoneAnswer("question_closed", await ctx.store.unclaimedReason(key, handle, ctx.now));
  const response = retry.value.responses[CONFIRM_KEY];
  if (response === undefined) return notDoneAnswer("not_answered");
  // No field, so the form's message changes nothing in how it is answered.
  const answers = checkAnswers(questionForm("?"), response);
  if (!answers.ok) return notDoneAnswer("answer_invalid", `answers:${answers.error.type}`);
  switch (answers.value.outcome) {
    case "accepted":
      return { yes: true, ...row };
    case "declined":
    case "cancelled":
      return notDoneAnswer(answers.value.outcome);
    default:
      return notDoneAnswer("answer_invalid");
  }
}

/**
 * Runs `flow` with the gate it must pass before its first write. `args` are
 * the call's checked arguments, in a fixed order.
 */
export async function asking(ctx: ToolContext, tool: string, slug: string, args: readonly unknown[], flow: (gate: Gate) => Promise<OwnerAnswer>): Promise<OwnerAnswer> {
  // Only a Tool on the core's list of those that ask gets an asker; without one, nothing may change.
  if (ctx.asker === undefined) return cannotWord("not_on_the_list");
  const { subject, grant, input } = ctx.asker;
  const key: QuestionKey = { subject, grant, tool, slug, args: JSON.stringify(args) };
  const { requestState } = input;
  if (requestState === null) {
    return flow(async (question, generation) => (question.ok ? ask(ctx, input, key, question.value, generation) : cannotWord(reasonOf(question.error))));
  }
  const answer = await answered(ctx, input, key, requestState);
  if (!("yes" in answer)) return answer;
  return flow(async (question, generation) => {
    if (!question.ok) return cannotWord(reasonOf(question.error));
    const same = generation === answer.generation && (await sha256(question.value)) === answer.question;
    return same ? undefined : notDoneAnswer("question_changed");
  });
}
