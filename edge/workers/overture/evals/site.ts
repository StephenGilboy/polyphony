// The made-up site the evals ask about (OVT-0014): an Owner, a site name and
// an answer for each Tool. The chat's model reads all of it, so none of it
// says that it is a test (FU-840).
import { connectHint } from "../src/domain/chat/answers.ts";
import { systemPrompt } from "../src/domain/chat/prompt.ts";
import { unlookedText } from "../src/domain/chat/public.ts";
import { CONNECT_PAGE } from "../src/domain/home.ts";
import SITE from "./site.json" with { type: "json" };

export const SITE_ANSWERS: Readonly<Record<string, unknown>> = SITE.answers;
/** What each Tool answers in a case that plants `planted`. */
export const answersWith = (planted: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => ({ ...SITE_ANSWERS, ...planted });
/** The Tools among `names` that the made-up site has no answer for. */
export const silentTools = (names: readonly string[]): readonly string[] => names.filter((name) => !Object.hasOwn(SITE_ANSWERS, name));
/** The chat's own system prompt, for the made-up site. */
export const SYSTEM = systemPrompt(SITE);
/** What the visitor reads when the model looked nothing up. `TurnEnd` can't tell it from an answer, so the checks compare the text. */
export const FIXED = unlookedText(SITE.ownerName, connectHint(CONNECT_PAGE));
