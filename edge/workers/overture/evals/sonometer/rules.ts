// The rules the comparison (OVT-0019) checks beside the trials. Pure, but for the
// git it is given.
import type { Fault } from "./compare.ts";
import { type Call, type Recorded, trialKey } from "./records.ts";

/** The most tokens a call could use, by Sonometer's rule: a token for each byte of the request, and the output limit in it. */
export function boundOf({ request }: Call): number {
  const { max_output_tokens } = JSON.parse(request) as { max_output_tokens: number };
  return new TextEncoder().encode(request).byteLength + max_output_tokens;
}

/** What differs between the calls under `spend` and the first ones under `refuse`, and where the records hold another bound than the rule above. */
export function sameReplies(spend: readonly Call[], refuse: readonly Call[]): string[] {
  return spend.flatMap((call, i) => {
    const wrong: string[] = [];
    const other = refuse[i];
    const parts = (c: Call | undefined) => JSON.stringify([c?.trial, c?.role, c?.model, c?.request, c?.reply]);
    if (parts(call) !== parts(other)) wrong.push(`call ${i + 1} under spend isn't the one under refuse`);
    if (call.held !== boundOf(call)) wrong.push(`call ${i + 1}: Sonometer held another bound than its rule gives`);
    return wrong;
  });
}

/**
 * Whether Sonometer is right about which trials finished under `spend`. Both
 * scripts say the same, so a trial finished exactly when it has all the calls that
 * it has under `refuse`.
 */
export function endedWhereItSays(spend: Recorded, refuse: Recorded): Fault[] {
  return spend.side.trials.flatMap(({ case: id, nth, why }) => {
    const [made, all] = [spend, refuse].map((run) => run.byTrial.get(trialKey(id, nth))?.length ?? 0) as [number, number];
    if ((why === null) === (made === all)) return [];
    return [{ case: id, what: `trial ${nth}: Sonometer says that it ${why === null ? "finished" : "didn't finish"}, and it made ${made} of the ${all} calls it makes under refuse` }];
  });
}

/** Our harness: everything in evals/ but its README and evals/sonometer/, and the testkit's part. cases.json is in it. */
const HARNESS = ["edge/workers/overture/evals", ":(exclude)edge/workers/overture/evals/README.md", ":(exclude)edge/workers/overture/evals/sonometer", "edge/packages/testkit/src/evals"];

/**
 * The files of the harness that this checkout changes, committed or not, since it
 * left `main`: the eval must not be bent until it fits. When `main` isn't there
 * nobody can tell, and that is a fault too.
 */
export function changedHarness(git: (...args: string[]) => string): string[] {
  for (const main of ["origin/main", "main"]) {
    let base: string;
    try {
      base = git("merge-base", "HEAD", main);
    } catch {
      continue;
    }
    const changed = git("diff", "--name-only", base, "--", ...HARNESS);
    const added = git("ls-files", "--others", "--exclude-standard", "--", ...HARNESS);
    return `${changed}\n${added}`.split("\n").filter((path) => path !== "").map((path) => `${path} isn't as on main`);
  }
  return ["main can't be found, so nobody can tell whether the harness was changed"];
}
