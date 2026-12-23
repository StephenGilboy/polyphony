// What a night's copies mean (OPS-0005, plan sections 2 and 4). Pure, but in
// the shell because domain code imports only the domain packages.
import { type Candidate, type Described, type KeptSet, chooseCopy, shrunkStores } from "@polyphony/backup/domain";

/** Something the Owner is told about: `<component>:<words>`, or `all:<words>`, as the logger takes a reason. */
export type Alert = string;

/** The logger takes code words, not sentences: a refusal's own fixed words, joined and cut to its limit. */
export function words(text: string): string {
  let out = "";
  for (const w of text.toLowerCase().replaceAll("'", "").split(/[^a-z0-9]+/).filter(Boolean)) {
    const longer = out === "" ? w : `${out}-${w}`;
    if (longer.length > 32) break;
    out = longer;
  }
  return out;
}

/** What is wrong with a component's copies now that tonight's is in. */
export function judgeTonight(described: Described, candidates: readonly Candidate[], tonight: string): { readonly usable: string | null; readonly alerts: readonly Alert[] } {
  const { chosen, passedOver } = chooseCopy(described, candidates);
  const say = (text: string) => `${described.component}:${words(text)}`;
  const reason = passedOver.find((p) => p.set === tonight)?.reason;
  const alerts = chosen?.set === tonight ? [] : [say(reason ?? "tonight's copy is missing")];
  const copies = candidates.flatMap((c) => (c.index === undefined || "refused" in c ? [] : [c.index])).toSorted((a, b) => (a.set < b.set ? 1 : -1));
  const now = copies.find((c) => c.set === tonight);
  const before = copies.find((c) => c.set < tonight);
  if (now !== undefined) {
    alerts.push(...now.tooLarge.map((s) => say(`${s} left out as too large`)));
    if (before !== undefined) alerts.push(...shrunkStores(described, before, now).map((s) => say(`${s} shrank sharply`)));
  }
  return { usable: chosen?.set ?? null, alerts };
}

/**
 * Every set in the bucket, with only each component's one chosen copy marked
 * usable. A component whose copy failed tonight has none, so nothing that
 * holds a copy of it can be pruned.
 */
export function keptSets(found: ReadonlyMap<string, ReadonlySet<string>>, usable: ReadonlyMap<string, string | null>): KeptSet[] {
  return [...found].map(([set, components]) => ({ set, components: Object.fromEntries([...components].map((c) => [c, usable.get(c) === set])) }));
}
