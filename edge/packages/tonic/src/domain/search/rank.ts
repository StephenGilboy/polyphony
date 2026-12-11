// tonic.search's index and ranking (TON-0004), both pure. The index is the
// searchable items of one document, in section order, each with the words of
// its own text; the Worker's store builds it once per verified version and
// keeps it next to the document (the shell holds the state, not this module).
// Ranking keeps the items that match at least one query word, most distinct
// words matched first, then section order, then position in the section
// (roles newest first, the others in document order), at most MAX_RESULTS.
//
// Searched: the profile's headline and summary; a role's organisation,
// title, summary, highlights and skills; a skill group's area and items; a
// project's name, summary and skills; a review finding's statement and area.
// Never searched: the name, region, links, Sources and contact.
import { newestFirst } from "../order.ts";
import type { ProfileDocument, Project, ReviewFinding, Role, SkillGroup, Sourced } from "../profile.ts";
import { words } from "./tokenise.ts";

/** The most results one search returns. */
export const MAX_RESULTS = 10;

/** The sections a result can come from, in section order. */
export const SEARCH_SECTIONS = ["profile", "roles", "skills", "projects", "review_findings"] as const;
export type SearchSection = (typeof SEARCH_SECTIONS)[number];

/** The item a result shows, as the section's own Tool renders it. */
export type SearchTarget =
  | { readonly section: "profile"; readonly field: "headline" | "summary"; readonly value: Sourced }
  | { readonly section: "roles"; readonly value: Role }
  | { readonly section: "skills"; readonly value: SkillGroup }
  | { readonly section: "projects"; readonly value: Project }
  | { readonly section: "review_findings"; readonly value: ReviewFinding };

export type SearchEntry = {
  readonly section: SearchSection;
  /** Its position within the section, in the section's answer order. */
  readonly position: number;
  /** The words of its own text, function words dropped. */
  readonly words: ReadonlySet<string>;
  readonly target: SearchTarget;
};

/** The searchable items of one document, frozen. */
export type SearchIndex = readonly SearchEntry[];

function entry(target: SearchTarget, position: number, texts: readonly string[]): SearchEntry {
  return Object.freeze({ section: target.section, position, words: new Set(texts.flatMap(words)), target: Object.freeze(target) });
}

/** The search index of `doc`. Pure: the same document gives an equal index. */
export function searchIndex(doc: ProfileDocument): SearchIndex {
  const p = doc.person;
  return Object.freeze([
    entry({ section: "profile", field: "headline", value: p.headline }, 0, [p.headline.text]),
    entry({ section: "profile", field: "summary", value: p.summary }, 1, [p.summary.text]),
    ...newestFirst(doc.roles).map((r, i) =>
      entry({ section: "roles", value: r }, i, [r.organisation, r.title, r.summary, ...r.highlights.map((h) => h.text), ...r.skills]),
    ),
    ...doc.skills.map((g, i) => entry({ section: "skills", value: g }, i, [g.area, ...g.items])),
    ...doc.projects.map((pr, i) => entry({ section: "projects", value: pr }, i, [pr.name, pr.summary, ...pr.skills])),
    ...doc.review_findings.map((f, i) => entry({ section: "review_findings", value: f }, i, [f.statement, f.area])),
  ]);
}

/** The entries of `index` matching any of `queryWords`, ranked, at most MAX_RESULTS. */
export function rank(index: SearchIndex, queryWords: readonly string[]): SearchEntry[] {
  const distinct = [...new Set(queryWords)];
  return index
    .map((e, i) => ({ e, i, score: distinct.filter((w) => e.words.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, MAX_RESULTS)
    .map((x) => x.e);
}
