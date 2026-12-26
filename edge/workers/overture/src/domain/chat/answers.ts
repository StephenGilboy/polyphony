// The chat's exact refusals (OVT-0005, the plan's table): one code, one
// status and one message each, so the page (OVT-0006) and the tests agree on
// every word. Pure. Every refusal that a visitor can do something about
// points to connecting their own agent: the home page while there is no
// /connect page, /connect once there is (CONNECT_PAGE).
import { CONNECT_PAGE } from "../home.ts";

export const CHAT_CODES = ["session", "human", "limited", "too_long", "model", "cap", "closed", "unavailable", "failed"] as const;
export type ChatCode = (typeof CHAT_CODES)[number];

export interface Refusal {
  readonly status: number;
  readonly body: { readonly error: ChatCode; readonly message: string };
}

/** Where to read about connecting an agent, as the end of a sentence's clause. */
export function connectHint(connectPage: boolean): string {
  return connectPage ? " at /connect" : " (the home page shows how)";
}

function message(code: ChatCode, connect: string): string {
  switch (code) {
    case "session":
      return "Your chat session ended. Check you're human again to keep going.";
    case "human":
      return "We couldn't check you're human. Try again.";
    case "limited":
      return `That's a lot of questions at once. Wait a minute and try again, or connect your own agent${connect}.`;
    case "too_long":
      return "That question is too long. Shorten it and try again.";
    case "model":
      return `That model can't be used here. Reload the page to see which can, or connect your own agent${connect}.`;
    case "cap":
      return `Today's chat budget for this model is used up. Try another model or come back tomorrow, or connect your own agent${connect}.`;
    case "closed":
      return `The chat is paused right now. Connect your own agent${connect}, or try again later.`;
    case "unavailable":
      return `The chat isn't available right now. Connect your own agent${connect}.`;
    case "failed":
      return `Something went wrong answering that. Try again or choose another model, or connect your own agent${connect}.`;
  }
}

const STATUS: Readonly<Record<ChatCode, number>> = { session: 401, human: 403, limited: 429, too_long: 413, model: 400, cap: 429, closed: 503, unavailable: 503, failed: 500 };

/** The refusal for `code`; `connectPage` defaults to whether /connect exists. */
export function refusal(code: ChatCode, connectPage: boolean = CONNECT_PAGE): Refusal {
  return { status: STATUS[code], body: { error: code, message: message(code, connectHint(connectPage)) } };
}
