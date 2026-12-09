// Tonic's answers (TON-0001): each a pure function of the arguments, the
// published document, its version and the configured frame. One text block
// holding JSON of the section, the version, as_of, about and source, and
// nothing else: no sentence addressed to a model. Every Source keeps its
// kind; agent-review and owner Sources gain a fixed attribution naming the
// Owner from config (D-50, D-104).
import type { ToolResult } from "@polyphony/counterpoint";
import { type Args, parseArgs } from "./args.ts";
import type { TonicFrame } from "./frame.ts";
import type { ProfileDocument, ProfileVersion, Role, SkillGroup, Source, Sourced } from "./profile.ts";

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

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Newest first: ongoing roles first, then by end, then by start, ties in document order. */
function newestFirst(roles: readonly Role[]): Role[] {
  const ongoing = (r: Role): boolean => r.end === undefined;
  return roles
    .map((role, i) => ({ role, i }))
    .sort((a, b) => {
      if (ongoing(a.role) !== ongoing(b.role)) return ongoing(a.role) ? -1 : 1;
      const end = compare(b.role.end ?? "", a.role.end ?? "");
      if (end !== 0) return end;
      const start = compare(b.role.start, a.role.start);
      return start !== 0 ? start : a.i - b.i;
    })
    .map(({ role }) => role);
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

function section(args: Args, doc: ProfileDocument, owner: string): readonly [string, unknown] {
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
      return [
        "projects",
        doc.projects.map((p) => ({ name: p.name, summary: p.summary, links: p.links, skills: p.skills, sources: sources(p.sources, owner) })),
      ];
    case "tonic.review_findings":
      return [
        "review_findings",
        doc.review_findings.map((f) => ({ statement: f.statement, area: f.area, sources: sources(f.sources, owner) })),
      ];
    case "tonic.contact":
      return ["contact", doc.contact];
  }
}

/** The answer to a call whose arguments parsed. */
export function answer(args: Args, doc: ProfileDocument, version: ProfileVersion, frame: TonicFrame): ToolResult {
  const [name, value] = section(args, doc, frame.owner);
  const body = { [name]: value, version, as_of: doc.as_of, about: frame.about, source: frame.source };
  return { kind: "ok", content: [{ type: "text", text: JSON.stringify(body) }] };
}

/** parseArgs, then answer: invalid_arguments before any section is read. */
export function respond(tool: string, args: unknown, doc: ProfileDocument, version: ProfileVersion, frame: TonicFrame): ToolResult {
  const parsed = parseArgs(tool, args);
  return parsed.ok ? answer(parsed.value, doc, version, frame) : INVALID_ARGUMENTS;
}
