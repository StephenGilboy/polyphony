// The Antiphon Tools' flows (ANT-0003): what each reads, in what order, and
// which package call judges it. No rule lives here: every decision is
// antiphon-core's, and every answer is mapped by domain/tools.ts.
import { intake } from "@polyphony/antiphon";
import type { Args } from "../domain/args.ts";
import { type Caller, type ToolOutcome, internal, notBuilt, notTakingMessages, okAnswer, refusedChat, refusedMessage } from "../domain/tools.ts";
import type { Form } from "../domain/words.ts";
import type { AntiphonStore } from "./storage.ts";

/** What a Tool may use: the clock (read once per call), the caller from the verified claims and the store. */
export type ToolContext = { readonly now: number; readonly caller: Caller; readonly store: AntiphonStore };

export async function runTool(args: Args, ctx: ToolContext): Promise<ToolOutcome> {
  switch (args.tool) {
    case "antiphon.intake":
      return { ...(await intakeTool(args.text, args.category, ctx)), count: args.keys };
    case "antiphon.send":
      if (ctx.caller.kind === "chat") return { ...refusedChat(), count: args.keys };
      return { ...notBuilt(), count: args.keys };
    case "antiphon.my_messages":
      if (ctx.caller.kind === "chat") return refusedChat();
      return notBuilt();
  }
}

/** antiphon.intake: the next step for a partial Message. Writes nothing. */
async function intakeTool(text: string, category: string | undefined, ctx: ToolContext): Promise<ToolOutcome> {
  const vocabulary = await ctx.store.vocabulary();
  if (vocabulary === null) return notTakingMessages();
  const answer = intake(vocabulary, text);
  if (answer.ok) return okAnswer(answer.value);
  if (answer.error.type === "Refused" && answer.error.detail.argument === "partial") {
    return refusedMessage(answer.error.detail.problems, formOf(vocabulary, category));
  }
  return internal(answer.error.type === "Refused" ? `refused:${answer.error.detail.argument}` : answer.error.type);
}

/** The chosen Category's form, for a refusal's labels: antiphon-core's own answer for that Category alone. */
function formOf(vocabulary: string, category: string | undefined): Form | undefined {
  if (category === undefined) return undefined;
  const answer = intake(vocabulary, JSON.stringify({ category }));
  return answer.ok && answer.value.step === "form" ? answer.value.form : undefined;
}
