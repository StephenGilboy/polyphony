// Tonic's answers (TON-0001): each a pure function of the arguments, the
// published document, its version and the configured frame. One text block
// holding JSON of the section, the version, as_of, about and source, and
// nothing else: no sentence addressed to a model. Every Source keeps its
// kind; agent-review and owner Sources gain a fixed attribution naming the
// Owner from config (D-50, D-104).
import type { ToolResult } from "@polyphony/counterpoint";
import { type Args, parseArgs } from "./args.ts";
import type { TonicFrame } from "./frame.ts";
import { newestFirst } from "./order.ts";
import type { ProfileDocument, ProfileVersion, Project, ReviewFinding, Role, SkillGroup, Source, Sourced } from "./profile.ts";
import { type SearchIndex, type SearchTarget, rank, searchIndex } from "./search/rank.ts";
import { words } from "./search/tokenise.ts";

export const INVALID_ARGUMENTS: ToolResult = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };

/** The fixed attribution of an agent-review Source. */
export function agentReviewAttribution(owner: string): string {
  return `agent reviews of ${owner}'s private work have demonstrated this`;
}

/** The fixed attribution of an owner Source. */
export function ownerAttribution(owner: string): string {
  return `${owner}'s own statement`;
}

function source(s: Source, owner: string): unknown {
  switch (s.kind) {
    case "public":
      return { kind: s.kind, link: s.link };
    case "agent_review":
      return { kind: s.kind, reviewed: s.reviewed, month: s.month, attribution: agentReviewAttribution(owner) };
    case "owner":
      return { kind: s.kind, attribution: ownerAttribution(owner) };
  }
}

function sources(list: readonly Source[], owner: string): unknown[] {
  return list.map((s) => source(s, owner));
}

function sourced(item: Sourced, owner: string): unknown {
  return { text: item.text, sources: sources(item.sources, owner) };
}

function endedBefore(role: Role, year: number): boolean {
  return role.end !== undefined && Number(role.end.slice(0, 4)) < year;
}

function role(r: Role, owner: string): unknown {
  return {
    organisation: r.organisation,
    title: r.title,
    start: r.start,
    ...(r.end === undefined ? {} : { end: r.end }),
    summary: r.summary,
    highlights: r.highlights.map((h) => sourced(h, owner)),
    skills: r.skills,
    sources: sources(r.sources, owner),
  };
}

function group(g: SkillGroup, owner: string): unknown {
  return { area: g.area, items: g.items, sources: sources(g.sources, owner) };
}

function project(p: Project, owner: string): unknown {
  return { name: p.name, summary: p.summary, links: p.links, skills: p.skills, sources: sources(p.sources, owner) };
}

function finding(f: ReviewFinding, owner: string): unknown {
  return { statement: f.statement, area: f.area, sources: sources(f.sources, owner) };
}

/** A search result's item, exactly as its section's Tool renders it; a profile field as {field, text, sources}. */
function target(t: SearchTarget, owner: string): unknown {
  switch (t.section) {
    case "profile":
      return { field: t.field, ...(sourced(t.value, owner) as object) };
    case "roles":
      return role(t.value, owner);
    case "skills":
      return group(t.value, owner);
    case "projects":
      return project(t.value, owner);
    case "review_findings":
      return finding(t.value, owner);
  }
}

function section(args: Args, doc: ProfileDocument, index: SearchIndex, owner: string): readonly [string, unknown] {
  switch (args.tool) {
    case "tonic.profile": {
      const p = doc.person;
      return [
        "profile",
        {
          name: p.name,
          headline: sourced(p.headline, owner),
          summary: sourced(p.summary, owner),
          ...(p.region === undefined ? {} : { region: p.region }),
          links: p.links,
        },
      ];
    }
    case "tonic.work_history": {
      const since = args.since_year;
      const roles = newestFirst(doc.roles).filter((r) => since === undefined || !endedBefore(r, since));
      return ["roles", roles.map((r) => role(r, owner))];
    }
    case "tonic.skills": {
      const area = args.area;
      const groups =
        area === undefined ? doc.skills : doc.skills.filter((g) => g.area.toLowerCase() === area.toLowerCase());
      return ["skills", groups.map((g) => group(g, owner))];
    }
    case "tonic.projects":
      return ["projects", doc.projects.map((p) => project(p, owner))];
    case "tonic.review_findings":
      return ["review_findings", doc.review_findings.map((f) => finding(f, owner))];
    case "tonic.contact":
      return ["contact", doc.contact];
    case "tonic.search":
      // The query itself is never in the answer: only the items it matched.
      return ["results", rank(index, words(args.query)).map((e) => ({ section: e.section, item: target(e.target, owner) }))];
  }
}

/**
 * The answer to a call whose arguments parsed. `index` is searchIndex(doc),
 * built once per version by the caller (the Worker's store keeps it next to
 * the document); only tonic.search reads it.
 */
export function answer(args: Args, doc: ProfileDocument, version: ProfileVersion, frame: TonicFrame, index: SearchIndex): ToolResult {
  const [name, value] = section(args, doc, index, frame.owner);
  const body = { [name]: value, version, as_of: doc.as_of, about: frame.about, source: frame.source };
  return { kind: "ok", content: [{ type: "text", text: JSON.stringify(body) }] };
}

/**
 * parseArgs, then answer: invalid_arguments before any section is read. A
 * convenience for tests: it builds the search index itself, on every call.
 * The Worker never calls it; it passes its store's index to answer.
 */
export function respond(tool: string, args: unknown, doc: ProfileDocument, version: ProfileVersion, frame: TonicFrame): ToolResult {
  const parsed = parseArgs(tool, args);
  return parsed.ok ? answer(parsed.value, doc, version, frame, parsed.value.tool === "tonic.search" ? searchIndex(doc) : []) : INVALID_ARGUMENTS;
}
