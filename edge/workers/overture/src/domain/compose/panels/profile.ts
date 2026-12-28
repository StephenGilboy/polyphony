// The `tonic.profile` Panel (OVT-0010): who the Owner is, in Tonic's words.
// Pure. Tonic's Tool answers with the person alone; roles, skills and
// projects are other Tools, with no Panel kind yet (FU-861). The answer's
// `as_of`, the day the profile was written, isn't shown: beside a Copy's own
// "As of" it would read as the Copy's age.
import type { LinkPlace } from "../../chat/places.ts";
import type { Block, Inline } from "../../home.ts";
import type { PanelKind } from "../page.ts";
import { each, fields, line, link, month, words } from "../text.ts";

const t = (text: string): Inline[] => [words(text)];

function place(v: unknown, places: readonly LinkPlace[]): Inline[] | null {
  const f = fields(v);
  const label = line(f?.label);
  return label === null || typeof f?.url !== "string" ? null : link(label, f.url, places);
}

/** Where a claim comes from, as D-50 has it: a link, or Tonic's own words for a source nobody can look up. */
function source(v: unknown, places: readonly LinkPlace[]): Inline[] | null {
  const f = fields(v);
  switch (f?.kind) {
    case "public":
      return place(f.link, places);
    case "agent_review": {
      const [by, reviewed, on] = [line(f.attribution), line(f.reviewed), month(f.month)];
      return by === null || reviewed === null || on === null ? null : t(`${by} (${reviewed}, ${on})`);
    }
    case "owner": {
      const by = line(f.attribution);
      return by === null ? null : t(by);
    }
    default:
      return null;
  }
}

function claim(v: unknown, places: readonly LinkPlace[]): { readonly text: string; readonly sources: readonly (readonly Inline[])[] } | null {
  const f = fields(v);
  const text = line(f?.text);
  const sources = each(f?.sources, (s) => source(s, places));
  // Tonic publishes no claim without a source (D-50), so one that has none isn't its answer.
  return text === null || sources === null || sources.length === 0 ? null : { text, sources };
}

const from = (what: string, sources: readonly (readonly Inline[])[]): Inline[] => [words(`${what}: `), ...sources.flatMap((s, i) => (i === 0 ? s : [words("; "), ...s]))];

function person(v: unknown, places: readonly LinkPlace[]): Block[] | null {
  const f = fields(v);
  if (f === null) return null;
  const [name, headline, summary] = [line(f.name), claim(f.headline, places), claim(f.summary, places)];
  const region = f.region === undefined ? undefined : line(f.region);
  const links = each(f.links, (l) => place(l, places));
  if (name === null || headline === null || summary === null || region === null || links === null) return null;
  return [
    { kind: "heading", level: 3, inline: t(name) },
    ...(region === undefined ? [] : [{ kind: "paragraph", role: "date", inline: t(region) } as const]),
    { kind: "paragraph", role: "lead", inline: t(headline.text) },
    { kind: "paragraph", inline: t(summary.text) },
    ...(links.length === 0 ? [] : [{ kind: "list", items: links } as const]),
    { kind: "heading", level: 4, inline: t("Where this comes from") },
    { kind: "list", items: [from("The headline", headline.sources), from("The summary", summary.sources)] },
  ];
}

export const profileKind = (places: readonly LinkPlace[]): PanelKind => ({
  heading: "Profile",
  motif: "Tonic",
  missing: "The profile can't be loaded right now.",
  empty: () => "No profile has been published yet.",
  blocks: (value) => person(fields(value)?.profile, places),
});
