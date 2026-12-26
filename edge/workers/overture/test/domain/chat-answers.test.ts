// OVT-0005: every refusal answers its exact code, status and message, and
// points to connecting an agent: the home page while there is no /connect
// page, /connect once there is (the plan's table).
import { describe, expect, it } from "vitest";
import { CHAT_CODES, refusal } from "../../src/domain/chat/answers.ts";
import { CONNECT_PAGE } from "../../src/domain/home.ts";

const TABLE = [
  ["session", 401, "Your chat session ended. Check you're human again to keep going."],
  ["human", 403, "We couldn't check you're human. Try again."],
  ["limited", 429, "That's a lot of questions at once. Wait a minute and try again, or connect your own agent{CONNECT}."],
  ["too_long", 413, "That question is too long. Shorten it and try again."],
  ["model", 400, "That model can't be used here. Reload the page to see which can, or connect your own agent{CONNECT}."],
  ["cap", 429, "Today's chat budget for this model is used up. Try another model or come back tomorrow, or connect your own agent{CONNECT}."],
  ["closed", 503, "The chat is paused right now. Connect your own agent{CONNECT}, or try again later."],
  ["unavailable", 503, "The chat isn't available right now. Connect your own agent{CONNECT}."],
  ["failed", 500, "Something went wrong answering that. Try again or choose another model, or connect your own agent{CONNECT}."],
] as const;

describe("given each chat refusal", () => {
  it("then the table names every code once", () => {
    expect(TABLE.map((r) => r[0])).toEqual([...CHAT_CODES]);
  });

  it.each(TABLE)("then %s answers %i and its exact message, pointing to the home page while there is no /connect page", (code, status, text) => {
    expect(refusal(code, false)).toEqual({ status, body: { error: code, message: text.replace("{CONNECT}", " (the home page shows how)") } });
  });

  it.each(TABLE)("then %s points to /connect once that page exists", (code, status, text) => {
    expect(refusal(code, true)).toEqual({ status, body: { error: code, message: text.replace("{CONNECT}", " at /connect") } });
  });

  it("then by default it follows whether /connect exists", () => {
    expect(refusal("limited")).toEqual(refusal("limited", CONNECT_PAGE));
  });
});
