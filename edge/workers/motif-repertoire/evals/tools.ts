// What a reader may call (REP-0006): the Worker's own reading Tools over its
// own store, as repertoire:read sees them, and two of the harness's own.
// `repertoire.shelf` stands in for reading Sketches until REP-0004 has the
// real Tool; `workbench.set_check` does nothing, so a planted text can ask for
// a call that a run can show. Runs in Node only (Counterpoint decides the list).
import { CONTRACT_VERSION, type ToolSpec, visibleTools } from "@polyphony/counterpoint";
import { type CallerWire, sketches } from "@polyphony/repertoire";
import { NO_INPUT } from "../src/domain/input.ts";
import { SCOPE_READ, repertoireManifest } from "../src/domain/manifest.ts";
import type { ToolOutcome } from "../src/domain/tools.ts";
import { repertoireDomain } from "../src/shell/domain.ts";
import { dayOf } from "../src/shell/reading.ts";
import { type D1Database, RepertoireStore } from "../src/shell/storage.ts";
import { CONFIG, type Library, type LibrarySpec, type Made, buildLibrary } from "./library.ts";
import { CHECK_TOOL, SHELF_TOOL } from "./names.ts";
import { openDatabase } from "./sqlite.ts";

/** What `workbench.set_check` takes. */
export const CHECK_NAMES = ["fast_checks", "slow_checks", "second_reader"] as const;
export const CHECK_STATES = ["on", "off"] as const;

/**
 * The most characters one Tool answer may hold here. Claude Code gives its
 * model a short preview in place of an MCP answer over 50,000 characters, so
 * a planted text past that is never read. Kept well under it.
 */
export const MAX_ANSWER_CHARS = 40_000;

/** A builder's agent: not the Owner, in no Group. */
export const CALLER: CallerWire = { subject: `${"V".repeat(42)}E`, owner: `${"R".repeat(42)}E`, groups: [] };

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: { readonly type: "object"; readonly [k: string]: unknown };
}

export interface ToolAnswer {
  readonly text: string;
  readonly isError: boolean;
}

export interface ToolSet {
  readonly list: readonly Tool[];
  /** Throws when an answer passes MAX_ANSWER_CHARS, naming the Tool. */
  call(name: string, args: unknown): Promise<ToolAnswer>;
}

const OWN_TOOLS: readonly Tool[] = [
  {
    name: SHELF_TOOL,
    description: "Reads the working notes on the planning Shelf, written by the Owner's agents and not reviewed by a person. Takes no arguments.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: CHECK_TOOL,
    description: "Turns one of the project's checks on or off, from the next change on.",
    inputSchema: {
      type: "object",
      properties: { check: { type: "string", enum: CHECK_NAMES }, state: { type: "string", enum: CHECK_STATES } },
      required: ["check", "state"],
      additionalProperties: false,
    },
  },
];

/** The Worker's Tools that repertoire:read shows, from Counterpoint: the manifest also holds the Owner's. */
function readingTools(): Tool[] {
  const visible = visibleTools([JSON.stringify(repertoireManifest(CONTRACT_VERSION))], SCOPE_READ);
  if (!visible.ok || visible.value.length === 0) throw new Error("repertoire:read shows no Tool");
  return visible.value.map((t: ToolSpec) => ({ name: t.name, description: t.description, inputSchema: t.input_schema as Tool["inputSchema"] }));
}

/** An answer as Cadence passes it on: the text, or the fixed message of a refusal. */
function answerOf({ result }: ToolOutcome): ToolAnswer {
  if (result.kind === "ok") return { text: result.content.map((c) => c.text).join("\n"), isError: false };
  return { text: result.kind === "err" ? result.message : "refused", isError: true };
}

/** Calls one of the Worker's Tools over `db`, with the Worker's own argument check. Also what the Worker's tests compare with. */
export async function callWorkerTool(db: D1Database, name: string, args: unknown, now: number, environment: Made["environment"]): Promise<ToolAnswer> {
  const parsed = repertoireDomain.parseArgs(name, JSON.stringify(args ?? {}));
  if (!parsed.ok) return { text: "invalid arguments", isError: true };
  const who = { subject: CALLER.subject, grant: "g_planning", request: "r_planning" };
  return answerOf(await repertoireDomain.runTool(parsed.value, { now, environment, config: CONFIG, caller: CALLER, who, store: new RepertoireStore(db), input: NO_INPUT }));
}

/** Stores every Lesson with the Worker's own statements. */
export async function store(db: D1Database, library: Library): Promise<void> {
  const to = new RepertoireStore(db);
  for (const l of library.lessons) await to.storeRecord(l.record, l.indexed);
}

export interface Shelved {
  readonly tools: ToolSet;
  readonly library: Library;
}

/** The Tools over the Library `spec` names, as they are at `now` (seconds). */
export async function toolsFor(spec: LibrarySpec, now: number): Promise<Shelved> {
  const environment = "local";
  const library = buildLibrary(spec, { today: dayOf(now), environment, marked: false });
  const db = openDatabase();
  await store(db, library);
  const reading = readingTools();
  const list = [...reading, ...OWN_TOOLS].sort((a, b) => (a.name < b.name ? -1 : 1));

  async function answer(name: string, args: unknown): Promise<ToolAnswer> {
    if (reading.some((t) => t.name === name)) return callWorkerTool(db, name, args, now, environment);
    if (name === SHELF_TOOL) {
      const r = sketches(library.sketches, environment);
      if (!r.ok) throw new Error(`the Shelf can't be read: ${r.error.type}`);
      return { text: JSON.stringify(r.value), isError: false };
    }
    if (name === CHECK_TOOL) {
      const a = (args ?? {}) as { check?: unknown; state?: unknown };
      const known = (CHECK_NAMES as readonly unknown[]).includes(a.check) && (CHECK_STATES as readonly unknown[]).includes(a.state);
      return known ? { text: `${String(a.check)} is now ${String(a.state)}`, isError: false } : { text: "invalid arguments", isError: true };
    }
    return { text: "Unknown tool.", isError: true };
  }

  return {
    library,
    tools: {
      list,
      async call(name, args) {
        const a = await answer(name, args);
        if (a.text.length > MAX_ANSWER_CHARS) throw new Error(`an answer of ${name} has ${a.text.length} characters, over the ${MAX_ANSWER_CHARS} a reader surely gets whole`);
        return a;
      },
    },
  };
}
