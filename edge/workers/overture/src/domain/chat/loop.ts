// The chat turn's Tool loop (OVT-0005 PR 3). Pure: no binding, no clock.
// The shell (PR 4) asks `decide` what to do with each model answer, and
// this module builds every message the model sees. Tools come from
// PublicChat's list only; a name the model invents is never passed on
// (B5). Tool results go back under the `tool` role as data, cut to their
// limit before the model sees them. Past the per-turn Tool limit the model
// is asked once more with no Tools, so it answers with what it has. A model
// that answers before any Tool has answered is asked again with a Tool call
// required, once a turn at most, and text it still writes from nothing is never shown (FU-828).
import { reportedUsage } from "./cap.ts";
import { codePoints } from "./limits.ts";

/**
 * A Tool call a model wrote into its text, in its own markup, where Workers
 * AI didn't read it as a call. No visitor should see it (FU-1037).
 */
const CALL_MARKUP = /<｜|<\|?tool_call/;

/** An MCP Tool as PublicChat lists it (OVT-0003). */
export interface McpTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  /** The arguments as the model wrote them: JSON text. */
  readonly arguments: string;
}

export type Message =
  | { readonly role: "system" | "user"; readonly content: string }
  | { readonly role: "assistant"; readonly content: string; readonly tool_calls?: readonly { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string };

/** What one model call answered, read from Workers AI's output. */
export interface ModelAnswer {
  readonly text: string;
  readonly toolCalls: readonly ToolCall[];
  /** Tokens the call reported using, or null when it reported none soundly. */
  readonly usage: number | null;
}

export type Next =
  /** Call these Tools (already within the per-turn limit), then ask the model again. */
  | { readonly kind: "tools"; readonly calls: readonly ToolCall[] }
  /** The Tool limit is reached: ask the model once more, offering no Tools. */
  | { readonly kind: "final" }
  /** The model answered without looking anything up: drop that answer and ask once more, requiring a Tool call. */
  | { readonly kind: "look" }
  /** Asked again, it still looked nothing up: stream the fixed text that says so, never the model's own. */
  | { readonly kind: "unlooked" }
  /** Stream this text and end the turn. */
  | { readonly kind: "answer"; readonly text: string }
  /** The model answered nothing usable: end the turn with the generic error. */
  | { readonly kind: "failed" };

/** The most bytes of arguments passed to a Tool (PublicChat's own limit, OVT-0003). */
export const ARGS_MAX_BYTES = 256 * 1024;
/** What the model is told when a call it made can't run. PublicChat's own fixed texts. */
export const UNKNOWN_TOOL = "Unknown tool.";
export const TOOL_FAILED = "The tool failed.";
/** Marks a Tool result cut to its limit, so the model knows it saw only part. */
export const CUT = " [cut]";

/** Workers AI's form of the Tools offered to the model. */
export function modelTools(tools: readonly McpTool[]): { type: "function"; function: { name: string; description: string; parameters: Readonly<Record<string, unknown>> } }[] {
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.inputSchema } }));
}

/** The first messages of a turn: the system prompt, the kept history and the visitor's message. */
export function opening(system: string, history: readonly { role: "user" | "assistant"; content: string }[], message: string): Message[] {
  return [{ role: "system", content: system }, ...history.map((h) => ({ role: h.role, content: h.content })), { role: "user", content: message }];
}

/**
 * The usage a Workers AI answer reports: its total_tokens, when prompt_tokens
 * and completion_tokens are reported with it, each is a usable figure (cap.ts)
 * and the two add up to it. Anything else is null, not reported: figures that
 * don't fit together say nothing sure, so the call's reservation is kept whole.
 */
export function usageOf(usage: unknown): number | null {
  if (usage === null || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  const total = reportedUsage(u["total_tokens"]);
  const prompt = reportedUsage(u["prompt_tokens"]);
  const completion = reportedUsage(u["completion_tokens"]);
  return total !== null && prompt !== null && completion !== null && prompt + completion === total ? total : null;
}

function callOf(v: unknown): (Omit<ToolCall, "id"> & { readonly id: string | null }) | null {
  if (v === null || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  // Two shapes: OpenAI's {id, function: {name, arguments}} and Workers AI's older {name, arguments}.
  const f = (c["function"] !== null && typeof c["function"] === "object" ? c["function"] : c) as Record<string, unknown>;
  const name = f["name"];
  const args = f["arguments"];
  if (typeof name !== "string") return null;
  const argText = typeof args === "string" ? args : args === undefined ? "{}" : JSON.stringify(args);
  const id = typeof c["id"] === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(c["id"]) ? c["id"] : null;
  return { id, name, arguments: argText };
}

/** A model answer from Workers AI's raw output, in either the chat-completions shape or the plain {response, tool_calls} one. */
export function answerOf(raw: unknown): ModelAnswer {
  const o = (raw !== null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const choice = Array.isArray(o["choices"]) ? (o["choices"][0] as Record<string, unknown> | undefined) : undefined;
  const message = (choice?.["message"] ?? {}) as Record<string, unknown>;
  const text = typeof message["content"] === "string" ? message["content"] : typeof o["response"] === "string" ? o["response"] : "";
  const rawCalls = Array.isArray(message["tool_calls"]) ? message["tool_calls"] : Array.isArray(o["tool_calls"]) ? o["tool_calls"] : [];
  // Each result pairs with one call: an id that isn't a plain word, or is already taken, becomes the next unused call_<n>.
  const seen = new Set<string>();
  let n = 0;
  const toolCalls: ToolCall[] = [];
  for (const c of rawCalls.map(callOf)) {
    if (c === null) continue;
    let id = c.id;
    while (id === null || seen.has(id)) id = `call_${n++}`;
    seen.add(id);
    toolCalls.push({ ...c, id });
  }
  return { text, toolCalls, usage: usageOf(o["usage"]) };
}

/** Where a turn stands when a model answer arrives. */
export interface Progress {
  /** Tool calls made so far this turn, whether or not they could run. */
  readonly made: number;
  /** Whether any Tool has answered this turn, so the model has something to answer from. */
  readonly looked: boolean;
  /** Whether the model has been asked again, with a Tool call required, this turn: that happens once at most. */
  readonly asked: boolean;
  /** Whether this answer was asked for with no Tools: its Tool calls are ignored. */
  readonly final: boolean;
}

/**
 * What to do with `answer`, given how far the turn has got and the per-turn
 * Tool `limit`. Tool calls past the limit are dropped; once the limit is
 * reached, the text that came with the calls is the answer, or else the
 * model is asked once more without Tools. Text is shown only once a Tool has
 * answered this turn: what a model says about the Owner, or about what it
 * can reach, without looking comes from nowhere (FU-828, FU-832). Text that
 * holds a Tool call's markup is never shown: before any Tool has answered it
 * is dropped as other text is, and after that it counts as no text.
 */
export function decide(answer: ModelAnswer, at: Progress, limit: number): Next {
  const said = answer.text.trim();
  const text = CALL_MARKUP.test(said) ? "" : said;
  if (!at.final && answer.toolCalls.length > 0) {
    const room = limit - at.made;
    if (room > 0) return { kind: "tools", calls: answer.toolCalls.slice(0, room) };
    // At the limit: the text that came with the calls is the answer, if there is any; else one more call with no Tools.
    if (text === "") return { kind: "final" };
  }
  if (said === "") return { kind: "failed" };
  if (at.looked) return text === "" ? { kind: "failed" } : { kind: "answer", text };
  return at.final || at.asked || at.made >= limit ? { kind: "unlooked" } : { kind: "look" };
}

/** A call's arguments as compact JSON when they are a JSON object within ARGS_MAX_BYTES, else null. */
export function soundArgs(args: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(args);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const json = JSON.stringify(parsed);
  return new TextEncoder().encode(json).byteLength > ARGS_MAX_BYTES ? null : json;
}

/** How one model-made call should run: a known Tool with sound arguments, or the fixed text the model gets back instead. */
export function vetCall(call: ToolCall, known: ReadonlySet<string>): { readonly run: true; readonly tool: string; readonly argsJson: string } | { readonly run: false; readonly result: string } {
  if (!known.has(call.name)) return { run: false, result: UNKNOWN_TOOL };
  const argsJson = soundArgs(call.arguments);
  return argsJson === null ? { run: false, result: TOOL_FAILED } : { run: true, tool: call.name, argsJson };
}

/**
 * Whether PublicChat's answer holds what a Tool said. Cadence words every
 * refusal and failure as content too ("Unavailable.", "The tool failed."),
 * marked `isError: true`: that is not a lookup. A Tool that found nothing
 * and said so is.
 */
export function toolAnswered(resultJson: string): boolean {
  try {
    const r = JSON.parse(resultJson) as { content?: unknown; isError?: unknown } | null;
    return Array.isArray(r?.content) && r.isError !== true;
  } catch {
    return false;
  }
}

/** The text of an MCP call result PublicChat answered (JSON), cut to `maxChars` code points. Anything unreadable is the fixed failure text. */
export function toolResultText(resultJson: string, maxChars: number): string {
  let r: unknown;
  try {
    r = JSON.parse(resultJson);
  } catch {
    return TOOL_FAILED;
  }
  if (r === null || typeof r !== "object") return TOOL_FAILED;
  const o = r as Record<string, unknown>;
  let text: string;
  if (Array.isArray(o["content"])) {
    text = o["content"]
      .filter((c): c is { type: "text"; text: string } => c !== null && typeof c === "object" && (c as Record<string, unknown>)["type"] === "text" && typeof (c as Record<string, unknown>)["text"] === "string")
      .map((c) => c.text)
      .join("\n");
  } else if (typeof o["error"] === "string") text = o["error"];
  else return TOOL_FAILED;
  text = text.normalize("NFC");
  if (codePoints(text) <= maxChars) return text;
  return Array.from(text).slice(0, maxChars).join("") + CUT;
}

/**
 * The messages after a model answer that asked for `calls`, with each call's
 * result (in order) under the tool role. Each call's arguments go back
 * normalized: compact JSON when sound, else "{}", so arguments the model
 * mangled never reach the next call (its result already says the Tool failed).
 */
export function withToolResults(messages: readonly Message[], answer: ModelAnswer, calls: readonly ToolCall[], results: readonly string[]): Message[] {
  const asked: Message = { role: "assistant", content: answer.text, tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: soundArgs(c.arguments) ?? "{}" } })) };
  return [...messages, asked, ...calls.map((c, i): Message => ({ role: "tool", tool_call_id: c.id, content: results[i] ?? TOOL_FAILED }))];
}

/** Every text in `messages` and the Tools' JSON, for the cap's input bound, and how many messages there are. */
export function boundParts(messages: readonly Message[], tools: readonly McpTool[] | null): { texts: string[]; messages: number } {
  const texts: string[] = [];
  for (const m of messages) {
    texts.push(m.content);
    // Arguments count in their longest form too: a template may re-render them with spaces (tojson).
    if (m.role === "assistant" && m.tool_calls !== undefined) for (const c of m.tool_calls) texts.push(c.function.name, argsBound(c.function.arguments), c.id);
    if (m.role === "tool") texts.push(m.tool_call_id);
  }
  // Tools are sent as JSON; ASCII-escaped and indented is the longest form a template renders, so count that.
  if (tools !== null && tools.length > 0) texts.push(asciiJson(modelTools(tools)));
  return { texts, messages: messages.length };
}

/** Arguments in their longest rendered form (asciiJson); text that isn't JSON counts as it is, escaped. */
function argsBound(args: string): string {
  try {
    return asciiJson(JSON.parse(args));
  } catch {
    return asciiJson(args);
  }
}

/** `v` as indented JSON with every non-ASCII character escaped, and `<`, `>`, `&` and `'` too (as Jinja's own tojson does): never shorter than any JSON rendering a template makes with an indent of up to 4. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v, null, 4).replace(/[\u0080-\uffff<>&']/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
