// The Profile document's shape (TON-0001), described once. It drives both
// the parser (parse.ts) and the exported JSON Schema (profileJsonSchema), so
// the two can't disagree; a test fails when the committed schema/ file falls
// behind. Limits are shape rules, like Counterpoint's manifest cap, not
// abuse thresholds. Lengths count code points, as JSON Schema's maxLength.
import { MAX_URL } from "./link.ts";

/** The largest Profile document, in bytes of UTF-8. */
export const MAX_DOCUMENT_BYTES = 256 * 1024;
/** The deepest nesting of objects and lists. */
export const MAX_DEPTH = 16;

export const LIMITS = {
  name: 100,
  headline: 200,
  summary: 1000,
  region: 100,
  label: 100,
  organisation: 100,
  title: 100,
  highlight: 300,
  skill: 60,
  area: 60,
  reviewed: 100,
  statement: 500,
  links: 12,
  roles: 40,
  highlights: 12,
  skills: 30,
  groups: 30,
  items: 40,
  projects: 40,
  projectLinks: 8,
  findings: 40,
  contact: 12,
  sources: 8,
} as const;

export type Field = { readonly shape: Shape; readonly optional?: true };
export type ObjectShape = {
  readonly kind: "object";
  readonly ref?: string;
  readonly description: string;
  readonly fields: Readonly<Record<string, Field>>;
};
export type TaggedShape = {
  readonly kind: "tagged";
  readonly ref: string;
  readonly description: string;
  /** The tag field's name; each variant's other fields follow. */
  readonly tag: string;
  readonly variants: Readonly<Record<string, ObjectShape>>;
};
export type Shape =
  | { readonly kind: "text"; readonly max: number; readonly description: string }
  | { readonly kind: "url"; readonly description: string }
  | { readonly kind: "month"; readonly description: string }
  | { readonly kind: "date"; readonly description: string }
  | { readonly kind: "one"; readonly description: string }
  | { readonly kind: "boolean"; readonly description: string }
  | {
      readonly kind: "list";
      readonly of: Shape;
      readonly max: number;
      /** At least one item, or this rule word. */
      readonly nonEmpty?: string;
      readonly description: string;
    }
  | ObjectShape
  | TaggedShape;

const text = (max: number, description: string): Shape => ({ kind: "text", max, description });

export const LINK: ObjectShape = {
  kind: "object",
  ref: "Link",
  description:
    "An https link. The label says where it goes: not empty, not a URL, not the link's own address and not a vague text such as 'here' (D-121).",
  fields: {
    label: { shape: text(LIMITS.label, "What the link is, in plain text.") },
    url: {
      shape: {
        kind: "url",
        description:
          "An https URL in its one canonical spelling: no username, password or port; a dotted ASCII host, not an IP address, with no xn-- label; no email address or phone number, raw or percent-decoded.",
      },
    },
  },
};

const empty: Readonly<Record<string, Field>> = {};

export const SOURCE: TaggedShape = {
  kind: "tagged",
  ref: "Source",
  description: "Where an item comes from (D-50).",
  tag: "kind",
  variants: {
    public: {
      kind: "object",
      description: "A public page that shows the item.",
      fields: { link: { shape: LINK } },
    },
    agent_review: {
      kind: "object",
      description: "Agent reviews of the Owner's private work demonstrated the item; no link.",
      fields: {
        reviewed: { shape: text(LIMITS.reviewed, "The kind of work reviewed, in a few words.") },
        month: { shape: { kind: "month", description: "When, as YYYY-MM." } },
      },
    },
    owner: { kind: "object", description: "The Owner's own statement; nothing else.", fields: empty },
  },
};

const sources = (description: string): Field => ({
  shape: { kind: "list", of: SOURCE, max: LIMITS.sources, nonEmpty: "no_source", description },
});

const sourced = (ref: string, max: number, description: string): ObjectShape => ({
  kind: "object",
  ref,
  description,
  fields: {
    text: { shape: text(max, "The text.") },
    sources: sources("At least one Source."),
  },
});

const HEADLINE = sourced("Headline", LIMITS.headline, "A one-line headline with its Sources.");
const SUMMARY = sourced("Summary", LIMITS.summary, "A short summary with its Sources.");
const HIGHLIGHT = sourced("Highlight", LIMITS.highlight, "One thing done in a role, with its Sources.");
const month = (description: string): Shape => ({ kind: "month", description });
const skillList: Shape = { kind: "list", of: text(LIMITS.skill, "A skill."), max: LIMITS.skills, description: "Skills used." };

export const PROFILE_SHAPE: ObjectShape = {
  kind: "object",
  description: `What the Owner has chosen to publish about their work (TON-0001). Closed at every depth. Rules this schema can't say: every text is plain (NFC, no surrounding white space, no controls, invisible or format characters, markup, character references or Markdown links); no email address or phone number anywhere (D-51); no duplicate keys and no __proto__, constructor or prototype key; nested at most ${MAX_DEPTH} deep; a role, project or skill group needs a public Source; a review finding's Sources are all agent reviews; a role's end is not before its start; as_of is a real date; at most ${MAX_DOCUMENT_BYTES / 1024} KiB of UTF-8.`,
  fields: {
    schema: { shape: { kind: "one", description: "The schema version: 1." } },
    synthetic: { shape: { kind: "boolean", description: "True only for test fixtures; Tonic refuses to store one outside local runs." } },
    as_of: { shape: { kind: "date", description: "The date the Owner last reviewed the document, as YYYY-MM-DD." } },
    person: {
      shape: {
        kind: "object",
        description: "Who the profile is about.",
        fields: {
          name: { shape: text(LIMITS.name, "The display name.") },
          headline: { shape: HEADLINE },
          summary: { shape: SUMMARY },
          region: { shape: text(LIMITS.region, "A broad region, never an address."), optional: true },
          links: { shape: { kind: "list", of: LINK, max: LIMITS.links, description: "Public pages about the person." } },
        },
      },
    },
    roles: {
      shape: {
        kind: "list",
        max: LIMITS.roles,
        description: "Roles held.",
        of: {
          kind: "object",
          ref: "Role",
          description: "One role. Needs a public Source.",
          fields: {
            organisation: { shape: text(LIMITS.organisation, "The organisation, as the Owner chooses to name it (D-48).") },
            title: { shape: text(LIMITS.title, "The role's title.") },
            start: { shape: month("The first month, as YYYY-MM.") },
            end: { shape: month("The last month, as YYYY-MM; absent while the role is ongoing."), optional: true },
            summary: { shape: text(LIMITS.summary, "What the role was.") },
            highlights: { shape: { kind: "list", of: HIGHLIGHT, max: LIMITS.highlights, description: "Things done in the role." } },
            skills: { shape: skillList },
            sources: sources("At least one Source, one of them public."),
          },
        },
      },
    },
    skills: {
      shape: {
        kind: "list",
        max: LIMITS.groups,
        description: "Skill groups.",
        of: {
          kind: "object",
          ref: "SkillGroup",
          description: "Skills in one area. Needs a public Source.",
          fields: {
            area: { shape: text(LIMITS.area, "The area.") },
            items: { shape: { kind: "list", of: text(LIMITS.skill, "A skill."), max: LIMITS.items, description: "The skills." } },
            sources: sources("At least one Source, one of them public."),
          },
        },
      },
    },
    projects: {
      shape: {
        kind: "list",
        max: LIMITS.projects,
        description: "Projects.",
        of: {
          kind: "object",
          ref: "Project",
          description: "One project. Needs a public Source.",
          fields: {
            name: { shape: text(LIMITS.name, "The project's name.") },
            summary: { shape: text(LIMITS.summary, "What it is.") },
            links: { shape: { kind: "list", of: LINK, max: LIMITS.projectLinks, description: "Where to see it." } },
            skills: { shape: skillList },
            sources: sources("At least one Source, one of them public."),
          },
        },
      },
    },
    review_findings: {
      shape: {
        kind: "list",
        max: LIMITS.findings,
        description: "What agent reviews of the Owner's private work found.",
        of: {
          kind: "object",
          ref: "ReviewFinding",
          description: "One finding. Its Sources are all agent reviews.",
          fields: {
            statement: { shape: text(LIMITS.statement, "The finding.") },
            area: { shape: text(LIMITS.area, "The area it is about.") },
            sources: sources("At least one Source, all agent reviews."),
          },
        },
      },
    },
    contact: {
      shape: { kind: "list", of: LINK, max: LIMITS.contact, description: "How to get in touch: links only, no email, phone or address kind (D-51)." },
    },
  },
};

type Schema = Record<string, unknown>;

function toSchema(shape: Shape, defs: Map<string, Schema>): Schema {
  switch (shape.kind) {
    case "text":
      return { type: "string", minLength: 1, maxLength: shape.max, description: shape.description };
    case "url":
      return { type: "string", format: "uri", pattern: "^https://", maxLength: MAX_URL, description: shape.description };
    case "month":
      return { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$", description: shape.description };
    case "date":
      return { type: "string", format: "date", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", description: shape.description };
    case "one":
      return { const: 1, description: shape.description };
    case "boolean":
      return { type: "boolean", description: shape.description };
    case "list": {
      const s: Schema = { type: "array", items: toSchema(shape.of, defs), maxItems: shape.max };
      if (shape.nonEmpty !== undefined) s["minItems"] = 1;
      s["description"] = shape.description;
      return s;
    }
    case "object":
      return named(shape.ref, defs, () => objectSchema(shape, defs, {}));
    case "tagged":
      return named(shape.ref, defs, () => ({
        description: shape.description,
        oneOf: Object.entries(shape.variants).map(([tag, variant]) =>
          objectSchema(variant, defs, { [shape.tag]: { const: tag } }),
        ),
      }));
  }
}

function named(ref: string | undefined, defs: Map<string, Schema>, build: () => Schema): Schema {
  if (ref === undefined) return build();
  if (!defs.has(ref)) {
    defs.set(ref, {});
    defs.set(ref, build());
  }
  return { $ref: `#/$defs/${ref}` };
}

function objectSchema(shape: ObjectShape, defs: Map<string, Schema>, tag: Record<string, Schema>): Schema {
  const properties: Record<string, Schema> = { ...tag };
  const required = Object.keys(tag);
  for (const [name, field] of Object.entries(shape.fields)) {
    properties[name] = toSchema(field.shape, defs);
    if (field.optional !== true) required.push(name);
  }
  return { type: "object", description: shape.description, properties, required, additionalProperties: false };
}

/** The Profile document's JSON Schema (draft 2020-12), from the same shape the parser reads. */
export function profileJsonSchema(): Schema {
  const defs = new Map<string, Schema>();
  const root = objectSchema(PROFILE_SHAPE, defs, {});
  const sorted = Object.fromEntries([...defs.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "Profile document",
    ...root,
    $defs: sorted,
  };
}
