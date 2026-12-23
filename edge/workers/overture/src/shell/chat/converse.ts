// The chat turn's run (OVT-0005 PR 4): the Tool loop against Workers AI and
// PublicChat, streamed as Server-Sent Events. The turn handler (turn.ts)
// has made every check and the first reservation; this runs the loop that
// domain/chat/loop.ts decides, with the cap reserved before every model
// call and settled after it. Once the visitor goes (a write fails, the
// stream is cancelled or the request aborts) no model or Tool call starts,
// and the reservation in flight is settled at once, kept whole (fail
// closed: the call may still be spending).
import { capDay, inputBound } from "../../domain/chat/cap.ts";
import type { ChatCode } from "../../domain/chat/answers.ts";
import type { ChatLimits } from "../../domain/chat/limits.ts";
import { type McpTool, type Message, TOOL_FAILED, type ToolCall, answerOf, boundParts, decide, modelTools, toolAnswered, toolResultText, vetCall, withToolResults } from "../../domain/chat/loop.ts";
import type { CallableModel } from "../../domain/chat/models.ts";
import { type ChatEvent, encodeEvent, textEvents } from "../../domain/chat/sse.ts";
import type { CapStub } from "./turn.ts";

export interface Ai {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface PublicChatStub {
  status(): Promise<unknown>;
  listTools(): Promise<unknown>;
  callTool(tool: string, argsJson: string, requestId: string): Promise<unknown>;
}

/** What a run ends with, for the turn's log lines. */
export interface TurnEnd {
  /** The refusal code the stream ended with, `aborted` when the visitor left, or null for `done`. */
  readonly reason: ChatCode | "aborted" | null;
  /** Tool calls the model asked for (each logged under its listed name, or unknown). */
  readonly tools: readonly string[];
  /** Problems to log as problem lines (code words only): `over` (usage past a reservation), `guard`. */
  readonly problems: readonly string[];
  /** The tokens ChatGuard counted for each model call, in order: the usage reported, or the reservation kept whole. */
  readonly tokens: readonly number[];
}

export interface Run {
  readonly ai: Ai;
  readonly publicChat: PublicChatStub;
  readonly guard: CapStub;
  readonly model: CallableModel;
  readonly cap: { readonly requests: number; readonly tokens: number };
  readonly limits: ChatLimits;
  readonly now: number;
  readonly messages: readonly Message[];
  /** What the turn says when the model won't look anything up (unlookedText). */
  readonly unlooked: string;
  readonly tools: readonly McpTool[];
  /** The first call's reservation, made by the handler, and its size in tokens. */
  readonly reservation: string;
  readonly reserved: number;
  readonly signal: AbortSignal;
}

/** The bound to reserve before a model call that sends `messages`, offering `tools` (null on the last call, which offers none). */
export function callBound(messages: readonly Message[], tools: readonly McpTool[] | null, limits: ChatLimits): number {
  const parts = boundParts(messages, tools);
  return inputBound(parts.texts, parts.messages) + limits.outputTokens;
}

/** A stream of events and the promise of how the run ended. The run starts at once and pulls nothing from the visitor. */
export function converse(run: Run): { readonly body: ReadableStream<Uint8Array>; readonly ended: Promise<TurnEnd> } {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let gone = run.signal.aborted;
  let inFlight: string | null = run.reservation;
  const problems: string[] = [];
  const tokens: number[] = [];
  const sizes = new Map<string, number>([[run.reservation, run.reserved]]);

  /** Settles reservation `id` with `used` (null keeps it whole) and notes what was counted; a second settle does nothing. */
  async function settle(id: string, used: number | null): Promise<void> {
    if (inFlight === id) inFlight = null;
    const size = sizes.get(id);
    sizes.delete(id);
    try {
      const s = await run.guard.settle(id, used);
      if (s.over === true) problems.push("over");
      if (s.ok && size !== undefined) tokens.push(used ?? size);
    } catch {
      problems.push("guard");
    }
  }

  let leaving: Promise<void> = Promise.resolve();
  const leave = () => {
    if (gone) return;
    gone = true;
    // The call in flight may still be spending: keep its reservation whole, now.
    if (inFlight !== null) leaving = settle(inFlight, null);
  };
  run.signal.addEventListener("abort", leave);

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      leave();
    },
  });

  function send(e: ChatEvent): boolean {
    if (gone) return false;
    try {
      controller.enqueue(encoder.encode(encodeEvent(e)));
      return true;
    } catch {
      leave();
      return false;
    }
  }

  const tools: string[] = [];
  /** Whether a Tool has answered this turn: until one has, no text of the model's is shown (FU-828). */
  let looked = false;
  const known = new Set(run.tools.map((t) => t.name));

  async function callTool(call: ToolCall): Promise<string> {
    const vetted = vetCall(call, known);
    tools.push(vetted.run ? vetted.tool : "unknown");
    if (!vetted.run) return vetted.result;
    send({ kind: "tool", tool: vetted.tool });
    try {
      const result = String(await run.publicChat.callTool(vetted.tool, vetted.argsJson, crypto.randomUUID()));
      if (toolAnswered(result)) looked = true;
      return toolResultText(result, run.limits.toolResultChars);
    } catch {
      return TOOL_FAILED;
    }
  }

  async function loop(): Promise<ChatCode | "aborted" | null> {
    let messages = run.messages;
    let reservation = run.reservation;
    let final = false;
    /** The next call must be a Tool call; `asked` stays set for the turn, so it happens once at most. */
    let required = false;
    let asked = false;
    let made = 0;
    for (;;) {
      if (gone) return "aborted";
      let raw: unknown;
      try {
        const offered = final ? {} : { tools: modelTools(run.tools), ...(required ? { tool_choice: "required" } : {}) };
        raw = await run.ai.run(run.model.id, { messages, ...offered, max_completion_tokens: run.limits.outputTokens, ...run.model.options });
      } catch {
        await settle(reservation, null);
        return "failed";
      }
      const answer = answerOf(raw);
      await settle(reservation, answer.usage);
      if (gone) return "aborted";
      const next = decide(answer, { made, looked, asked, final }, run.limits.toolCalls);
      switch (next.kind) {
        case "answer":
        case "unlooked":
          for (const e of textEvents(next.kind === "answer" ? next.text : run.unlooked)) if (!send(e)) return "aborted";
          return send({ kind: "done" }) ? null : "aborted";
        case "failed":
          return "failed";
        case "final":
          final = true;
          break;
        case "look":
          required = true;
          asked = true;
          break;
        case "tools": {
          const results: string[] = [];
          for (const call of next.calls) {
            if (gone) return "aborted";
            results.push(await callTool(call));
          }
          made += next.calls.length;
          required = false;
          messages = withToolResults(messages, answer, next.calls, results);
          break;
        }
      }
      if (gone) return "aborted";
      let r: Awaited<ReturnType<CapStub["reserve"]>>;
      const bound = callBound(messages, final ? null : run.tools, run.limits);
      try {
        r = await run.guard.reserve(run.model.code, capDay(run.now), bound, run.cap);
      } catch {
        problems.push("guard");
        return "unavailable";
      }
      if (!r.ok) {
        if (!r.full) problems.push("guard_input");
        return r.full ? "cap" : "unavailable";
      }
      reservation = r.id;
      inFlight = r.id;
      sizes.set(r.id, bound);
    }
  }

  const ended = (async (): Promise<TurnEnd> => {
    let reason: ChatCode | "aborted" | null;
    try {
      reason = await loop();
    } catch {
      reason = "failed";
    }
    if (inFlight !== null) await settle(inFlight, null);
    await leaving;
    if (reason !== null && reason !== "aborted") send({ kind: "error", code: reason });
    if (!gone) {
      try {
        controller.close();
      } catch {
        // Already cancelled: nothing to close.
      }
    }
    run.signal.removeEventListener("abort", leave);
    return { reason, tools, problems, tokens };
  })();
  return { body, ended };
}
