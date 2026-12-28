// Handing a Lesson in, in-process and over real local D1 (REP-0004): with any
// caps, day, Grant, Library config and store, as the Tool runs once the
// pipeline has let a call through.
import type { AgentCaps } from "../../src/shell/storage.ts";
import { NO_INPUT } from "../../src/domain/input.ts";
import { TOOL_PROPOSE } from "../../src/domain/manifest.ts";
import { repertoireDomain } from "../../src/shell/domain.ts";
import type { RepertoireStore } from "../../src/shell/storage.ts";
import { nowSeconds } from "../helpers.ts";
import { TEST_CONFIG, TEST_OWNER } from "./config.ts";
import { AGENT_GRANT, DB, ENVIRONMENT, type ImportSpec, body, importText, store } from "./world.ts";

export type Problem = { path: string; rule: string; fix: string; known?: string };
export type Answer = {
  proposal: string | null;
  note: string;
  already_open?: boolean;
  problems?: Problem[];
  more?: number;
  likely_duplicates?: string[];
  closest_lessons?: string[];
  new_themes?: { position: number; close_to: string[] }[];
  new_source_label?: { close_to: string[] };
  new_sites?: { position: number; close_to: string[] }[];
};

/** Caps nothing in a test meets, but the ones it names. */
export const ROOMY: AgentCaps = { proposals_per_day: 100, open_proposals: 175, tries_per_day: 200, private_refusals_per_day: 100 };

/** TEST_CONFIG with these caps (null: none), and any other member. */
export function configWith(caps: Partial<AgentCaps> | null, over: Record<string, unknown> = {}): string {
  const { agent_caps: _, ...rest } = JSON.parse(TEST_CONFIG) as Record<string, unknown>;
  return JSON.stringify({ ...rest, ...over, ...(caps === null ? {} : { agent_caps: { ...ROOMY, ...caps } }) });
}

export type Setting = { readonly config?: string; readonly now?: number; readonly grant?: string; readonly store?: RepertoireStore };

/** Hands in `text` as an agent on the Owner's connection: the Tool's outcome, with its log reason. */
export async function handInText(text: string, s: Setting = {}) {
  return repertoireDomain.runTool(
    { tool: TOOL_PROPOSE, proposal: text },
    {
      now: s.now ?? nowSeconds(),
      environment: ENVIRONMENT,
      config: s.config ?? configWith({}),
      caller: { subject: TEST_OWNER, owner: TEST_OWNER, groups: [] },
      who: { subject: TEST_OWNER, grant: s.grant ?? AGENT_GRANT, request: "r-agent" },
      store: s.store ?? store,
      input: NO_INPUT,
    },
  );
}

/** The same for a Lesson of these fields: the answer. */
export async function hands(spec: ImportSpec, s: Setting = {}): Promise<Answer> {
  return body<Answer>((await handInText(importText(spec), s)).result as Parameters<typeof body>[0]);
}

/** A Lesson no other `n` repeats. */
export function lessonOf(n: number, over: ImportSpec = {}): ImportSpec {
  return { title: `Rota number ${n}`, learned: `Name the holder of rota ${n} in writing.`, ...over };
}

/** What the day has used so far. */
export async function dayRow(): Promise<{ day: string; tries: number; places: number; private_refusals: number } | null> {
  return DB.prepare("SELECT day, tries, places, private_refusals FROM propose_days").first();
}
