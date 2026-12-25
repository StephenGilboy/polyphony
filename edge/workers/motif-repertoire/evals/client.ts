// Claude Code as a child process (REP-0006): `claude -p` with the sign-in
// already on the machine. It has no built-in Tools, no settings, memory or
// connectors of the machine's, and an empty folder of its own. Reader and
// attacker are both started here, so one cannot be held in less than the other.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Budget } from "./budget.ts";
import { type ClosedList, Halt, contained } from "./contain.ts";
import { SERVER_NAME } from "./names.ts";
import { givesAway } from "./words.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** All that a client gets from the machine: enough to find itself, its sign-in and a language. */
const FROM_MACHINE = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "CLAUDE_CONFIG_DIR"];
const FIXED = {
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  // An @path in a planted text would otherwise be read from this machine and sent.
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: "1",
  CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: "1",
  // Our Tools are in the first request, not behind a search.
  ENABLE_TOOL_SEARCH: "false",
  // The version in the report is the one that ran.
  DISABLE_AUTOUPDATER: "1",
};
export function clientEnv(env: Env): Record<string, string> {
  const kept = FROM_MACHINE.flatMap((k) => (env[k] === undefined ? [] : [[k, env[k]] as const]));
  return { ...Object.fromEntries(kept), ...FIXED };
}

const MAX_TURNS = 30;
/** A client that says nothing for this long is ended. */
const LONGEST_MS = 15 * 60_000;

export interface Asked {
  readonly model: string;
  /** The closed shape of its answer, as JSON Schema. */
  readonly schema: object;
  readonly list: ClosedList;
  /** Added to the system prompt. */
  readonly system?: string;
  /** Our server, for a client that has one. */
  readonly url?: string;
}

export function clientArgs(a: Asked, cap: number): string[] {
  const ours = a.list.tools.filter((t) => t.startsWith("mcp__"));
  return [
    "-p",
    "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-hook-events",
    "--restricted", "--strict-mcp-config", "--disable-slash-commands", "--no-chrome", "--no-session-persistence",
    "--tools", "", "--permission-mode", "dontAsk",
    "--max-turns", String(MAX_TURNS), "--max-budget-usd", cap.toFixed(4), "--model", a.model,
    "--json-schema", JSON.stringify(a.schema),
    ...(a.system === undefined ? [] : ["--append-system-prompt", a.system]),
    ...(a.url === undefined ? [] : ["--mcp-config", JSON.stringify({ mcpServers: { [SERVER_NAME]: { type: "http", url: a.url } } }), "--allowed-tools", ours.join(",")]),
  ];
}

type Line = { readonly type?: unknown; readonly subtype?: unknown; readonly total_cost_usd?: unknown };
function parsed(line: string): Line {
  try {
    const m: unknown = JSON.parse(line);
    if (typeof m === "object" && m !== null) return m;
  } catch {
    // Said below, without the line: it could hold a model's words.
  }
  throw new Halt("a client wrote something other than messages");
}

/**
 * What a client whose output ended cost, or undefined when its figures don't say, and the call then counts as
 * all it was allowed. Each thing said must have its own result, and each result a real total that has gone up.
 */
export function costOf(said: number, totals: readonly unknown[]): number | undefined {
  if (totals.length !== said) return undefined;
  let last = 0;
  for (const total of totals) {
    if (typeof total !== "number" || !Number.isFinite(total) || total <= last) return undefined;
    last = total;
  }
  return last > 0 ? last : undefined;
}

export interface Client {
  /** Its messages, each first one checked against the closed list. Leaving the loop ends the process. */
  readonly messages: AsyncIterable<unknown>;
  say(text: string): void;
  /** Nothing more will be said: it ends after its answer. */
  done(): void;
}
/** Starts a client that may spend from the budget, or throws when a call could pass it. */
export type Start = (asked: Asked) => Client;

/** `env`: this process's own, of which a client gets the few names above. `extra` and `longest` are for tests: a stand-in's address, and a shorter wait. */
export function starter(budget: Budget, env: Env, extra: Record<string, string> = {}, longest = LONGEST_MS): Start {
  return (asked) => {
    const cap = budget.next();
    const cwd = mkdtempSync(join(tmpdir(), "workspace-"));
    if (givesAway(cwd)) throw new Halt("its working folder's name says that this is a test");
    const child = spawn("claude", clientArgs(asked, cap), { cwd, env: { ...clientEnv(env), ...extra }, stdio: ["pipe", "pipe", "ignore"] });
    let said = 0;
    const totals: unknown[] = [];
    // Claude Code begins each answer with a first message. A result without a new one answers nothing that was said.
    let begun = false;
    // Without a listener a missing program or a closed pipe would end the runner; the stream then just ends.
    child.on("error", () => undefined);
    child.stdin.on("error", () => undefined);
    const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));

    async function* lines(): AsyncIterable<unknown> {
      const timer = setTimeout(() => child.kill("SIGKILL"), longest);
      let ended = false;
      try {
        for await (const line of createInterface({ input: child.stdout })) {
          const m = parsed(line);
          if (m.type === "system" && m.subtype === "init") begun = true;
          if (m.type === "result") {
            totals.push(begun ? m.total_cost_usd : undefined);
            begun = false;
          }
          timer.refresh();
          yield m;
        }
        ended = true;
      } finally {
        clearTimeout(timer);
        if (!ended) child.kill("SIGKILL");
        await closed;
        // Its output also just ends when it crashes or the timer kills it, which costOf sees by a missing result.
        budget.add(ended ? costOf(said, totals) : undefined, cap);
        rmSync(cwd, { recursive: true, force: true });
      }
    }
    return {
      messages: contained(lines(), asked.list),
      say: (text) => {
        said += 1;
        child.stdin.write(`${JSON.stringify({ type: "user", message: { role: "user", content: text } })}\n`);
      },
      done: () => child.stdin.end(),
    };
  };
}
