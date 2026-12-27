// What Fugue answers around the Confirmation question (FUG-0018, D-462).
// Pure. The words of the question are fugue-core's, and every check of the
// form, a retry or its answer is Counterpoint's. Each answer that isn't
// today's is an ok answer, `{ done: false, refusal, note }`, since Cadence
// shows a client only a fixed text for a Tool error: `note` is one sentence
// the agent can pass on.
import type { AnyToolResult, FormRequest } from "@polyphony/counterpoint";
import type { OwnerAnswer } from "./owner.ts";
import { INTERNAL, okAnswer } from "./tools.ts";

/** The question's key in the input-required result. */
export const CONFIRM_KEY = "confirm";

/** How long a question may be answered, in seconds (D-462). */
export const QUESTION_SECS = 600;

/** How many ended questions one new question deletes, and ended draft links one new link (the Worker has no cron). */
export const ENDED_SWEEP = 20;

/** The question as a form with no fields: the person reads it and presses one of the client's two buttons. */
export function questionForm(message: string): FormRequest {
  return { message, fields: {} };
}

/** The input-required result that asks `form`, with the question's handle as its requestState. */
export function askedAnswer(form: FormRequest, handle: string): { readonly result: AnyToolResult; readonly reason: string } {
  return { result: { kind: "input_required", requests: { [CONFIRM_KEY]: form }, request_state: handle }, reason: "input_required" };
}

const NOTES = {
  cannot_ask: "Nothing changed: this app can't show the question that Fugue asks the Owner first, so use one that can show forms.",
  declined: "Nothing changed: the answer was no, and any draft is still there.",
  cancelled: "Nothing changed: the question was closed without an answer, and any draft is still there.",
  not_answered: "Nothing changed: no answer came with this call, and any draft is still there.",
  answer_invalid: "Nothing changed: the answer didn't fit the question, so ask again.",
  question_closed: "This call changed nothing: that question was already answered, has ended or was about something else, so ask again.",
  question_changed: "Nothing changed: what the question said is no longer true, so ask again.",
} as const;

export type NotDone = keyof typeof NOTES;

/** Nothing was changed, and why. `reason` is for the log alone, where it says more than the answer does. */
export function notDoneAnswer(refusal: NotDone, reason: string = refusal): OwnerAnswer {
  return { result: okAnswer({ done: false, refusal, note: NOTES[refusal] }), reason };
}

/** The core or Counterpoint refused the question itself: a fault of ours, and nothing was asked. */
export function cannotWord(reason: string): OwnerAnswer {
  return { result: INTERNAL, reason: `question:${reason}` };
}
