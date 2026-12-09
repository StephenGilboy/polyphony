// What a publish changes (TON-0003), printed before any write so the
// reviewer of the content source's workflow sees it: per section, the items
// added, changed or removed, and the sources each one cites by kind. Pure.
import { escapeSample } from "../../src/domain/parse.ts";
import type { ProfileDocument, Source } from "../../src/domain/profile.ts";

export type Section = "person" | "roles" | "skills" | "projects" | "review_findings" | "contact";
export type Change = "added" | "changed" | "removed";
export type DiffLine = { readonly section: Section; readonly change: Change; readonly item: string; readonly sources: readonly string[] };

type Item = { readonly key: string; readonly value: string; readonly sources: readonly Source[] };

function sourceText(s: Source): string {
  if (s.kind === "public") return `public link "${s.link.label}" ${s.link.url}`;
  if (s.kind === "agent_review") return `agent review of ${s.reviewed} (${s.month})`;
  return "the Owner's statement";
}

function items(d: ProfileDocument | null): Map<Section, Item[]> {
  const out = new Map<Section, Item[]>();
  if (d === null) return out;
  const p = d.person;
  out.set("person", [
    { key: "name", value: JSON.stringify(p.name), sources: [] },
    { key: "headline", value: JSON.stringify(p.headline), sources: p.headline.sources },
    { key: "summary", value: JSON.stringify(p.summary), sources: p.summary.sources },
    ...(p.region === undefined ? [] : [{ key: "region", value: JSON.stringify(p.region), sources: [] }]),
    { key: "links", value: JSON.stringify(p.links), sources: [] },
  ]);
  out.set(
    "roles",
    d.roles.map((r) => ({ key: `${r.organisation}, ${r.title} (from ${r.start})`, value: JSON.stringify(r), sources: [...r.sources, ...r.highlights.flatMap((h) => h.sources)] })),
  );
  out.set("skills", d.skills.map((s) => ({ key: s.area, value: JSON.stringify(s), sources: s.sources })));
  out.set("projects", d.projects.map((x) => ({ key: x.name, value: JSON.stringify(x), sources: x.sources })));
  out.set("review_findings", d.review_findings.map((f) => ({ key: f.statement, value: JSON.stringify(f), sources: f.sources })));
  out.set("contact", d.contact.map((c) => ({ key: `${c.label} ${c.url}`, value: JSON.stringify(c), sources: [] })));
  return out;
}

const SECTIONS: readonly Section[] = ["person", "roles", "skills", "projects", "review_findings", "contact"];

/** The differences from `before` (null: nothing published) to `after`, section by section, in document order. */
export function diffDocuments(before: ProfileDocument | null, after: ProfileDocument): DiffLine[] {
  const a = items(before);
  const b = items(after);
  const out: DiffLine[] = [];
  for (const section of SECTIONS) {
    const old = new Map((a.get(section) ?? []).map((i) => [i.key, i]));
    const now = b.get(section) ?? [];
    const cites = (i: Item) => [...new Set(i.sources.map(sourceText))];
    for (const i of now) {
      const o = old.get(i.key);
      if (o === undefined) out.push({ section, change: "added", item: i.key, sources: cites(i) });
      else if (o.value !== i.value) out.push({ section, change: "changed", item: i.key, sources: cites(i) });
    }
    const keys = new Set(now.map((i) => i.key));
    for (const o of old.values()) if (!keys.has(o.key)) out.push({ section, change: "removed", item: o.key, sources: cites(o) });
  }
  return out;
}

/** One line per difference: `<section>: <change>: <item>; cites: <sources>`, terminal-safe. */
export function formatDiff(lines: readonly DiffLine[]): string[] {
  if (lines.length === 0) return ["diff: no changes to the document"];
  return lines.map((l) => escapeSample(`${l.section}: ${l.change}: ${l.item}${l.sources.length ? `; cites: ${l.sources.join("; ")}` : ""}`));
}
