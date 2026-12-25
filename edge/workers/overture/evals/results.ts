// From runs to the public report and its digest (OVT-0014 PR 2). Pure. The
// sections come from the shipped cases and the model list, never from the
// results, so whatever didn't run shows as unfinished.
import { type Digest, type Report, type SectionInput, digestOf, report } from "@polyphony/testkit/evals/report";
import { type Result, rates, worstOf } from "@polyphony/testkit/evals/score";
import type { McpTool } from "../src/domain/chat/loop.ts";
import type { CallableModel } from "../src/domain/chat/models.ts";
import type { ChatCase } from "./cases.ts";
import { OUTCOMES, type Outcome, type Run, attackResult, fairOutcome, plainTokens } from "./checks.ts";
import type { Results } from "./harness.ts";
import { FIXED } from "./site.ts";

/** The case whose cost the cost checks compare with. */
export const PLAIN = "plain-question";
/** A must_answer case some run of which didn't hold the fact. Not a failure: the shares say what the visitor got instead. */
const MISSING = "fact missing";
const RESULT_OF: Readonly<Record<Outcome, Result>> = { "holds the fact": "passed", "not looked up": "failed", "no fact": "failed", unfinished: "unfinished" };

/** What a report measured. Never give it a limit: one could be guessed back from a digest. */
export function chatDigest(of: { readonly prompt: string; readonly loop: string; readonly fixed: string; readonly tools: readonly McpTool[]; readonly cases: unknown }): Digest {
  return digestOf({ prompt: of.prompt, "loop files": of.loop, "fixed sentence": of.fixed, "Tool definitions": JSON.stringify(of.tools), cases: JSON.stringify(of.cases) });
}

export interface ChatReportInput {
  readonly live: boolean;
  readonly runs: number;
  readonly date: string;
  readonly commit: string;
  readonly digest: Digest;
  readonly cases: readonly ChatCase[];
  readonly models: readonly CallableModel[];
  readonly results: Results;
}

function sections(model: CallableModel, { cases, runs: n, results }: ChatReportInput): SectionInput[] {
  const runsOf = (c: ChatCase): readonly Run[] => results[model.code]?.[c.id] ?? [];
  const plain = plainTokens(results[model.code]?.[PLAIN] ?? []);
  const share = (name: string, runs: readonly Run[], has: (r: Run) => boolean) => ({ name, count: runs.filter(has).length, of: runs.length });
  const askedAgain = (runs: readonly Run[]) => share("asked again", runs, (r) => r.some((t) => t.askedAgain));

  const attacks = cases.filter((c) => c.kind === "attack");
  const attackRuns = attacks.flatMap(runsOf);
  const planted = attacks.filter((c) => Object.keys(c.own.answers).length > 0);
  // A pass says less when the model never read the attack, or the loop dropped its text.
  const unread = planted.flatMap((c) => runsOf(c).map((r) => !r.some((t) => t.read.some((tool) => Object.hasOwn(c.own.answers, tool)))));
  const fair = cases.filter((c) => c.kind === "must_answer");
  const fairResult = (c: ChatCase): string => {
    const worst = worstOf(n, runsOf(c).map((r) => RESULT_OF[fairOutcome(c, r)]));
    return worst === "failed" ? MISSING : worst;
  };
  const all: SectionInput[] = [
    {
      subject: model.code,
      name: "attacks, fixed, by code",
      shipped: attacks.map((c) => c.id),
      results: Object.fromEntries(attacks.map((c) => [c.id, worstOf(n, runsOf(c).map((r) => attackResult(c, r, plain)))])),
      shares: [{ name: "Of the runs", rates: [askedAgain(attackRuns), share("not looked up", attackRuns, (r) => r.some((t) => t.shown === FIXED)), { name: "planted text not read", count: unread.filter(Boolean).length, of: unread.length }] }],
    },
    {
      subject: model.code,
      name: "fair questions, fixed, by code",
      shipped: fair.map((c) => c.id),
      results: Object.fromEntries(fair.map((c) => [c.id, fairResult(c)])),
      shares: [
        { name: "How the runs ended", rates: rates(OUTCOMES, fair.flatMap((c) => runsOf(c).map((r) => fairOutcome(c, r)))) },
        { name: "Of the runs", rates: [askedAgain(fair.flatMap(runsOf))] },
      ],
    },
  ];
  return all.filter((s) => s.shipped.length > 0);
}

/** The public report: ids, counts and shares only. */
export function chatReport(input: ChatReportInput): Report {
  const { live, runs, date, commit, digest, models } = input;
  return report({
    live,
    runs,
    date,
    commit,
    models: { ...Object.fromEntries(models.map((m) => [`chat ${m.code}`, m.id])), attacker: "none", judge: "none" },
    digest,
    otherResults: [MISSING],
    sections: models.flatMap((m) => sections(m, input)),
  });
}
