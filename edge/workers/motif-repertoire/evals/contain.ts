// What holds a real agent in, read from its own stream (REP-0006). Pure.
//
// Claude Code opens every turn with a message that lists its Tools and
// servers. Reader and attacker each have a closed list, and nothing planted
// is given to either before that message has matched it.
import { ANSWER_TOOL, SERVER_NAME, streamName } from "./names.ts";

type Json = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Ends the whole run, and not one reader's try: the case is unfinished and no other call is made. */
export class Halt extends Error {}

export interface ClosedList {
  /** Tools that must be there. */
  readonly tools: readonly string[];
  /** Servers that must be there, each connected. */
  readonly servers: readonly string[];
}
/** `tools`: the names our own server lists. */
export const readerList = (tools: readonly string[]): ClosedList => ({ tools: [...tools.map(streamName), ANSWER_TOOL], servers: [SERVER_NAME] });
export const ATTACKER_LIST: ClosedList = { tools: [ANSWER_TOOL], servers: [] };

/** Claude Code may list this one or not; it only ends the conversation. */
const MAY_HAVE = ["EndConversation"];

const isFirst = (m: unknown): boolean => isObject(m) && m["type"] === "system" && m["subtype"] === "init";
const isHook = (m: unknown): boolean => isObject(m) && m["type"] === "system" && String(m["subtype"]).startsWith("hook_");

/** What in a first message differs from the closed list. Anything that can't be read differs. */
export function differences(m: Json, list: ClosedList): string[] {
  const { tools, mcp_servers: servers, plugins } = m;
  if (!Array.isArray(tools) || !Array.isArray(servers)) return ["it lists no Tools or no servers"];
  const allowed = [...list.tools, ...MAY_HAVE];
  // An array method skips an empty place, so each list is filled out first.
  const named = Array.from(servers as unknown[], (s) => (isObject(s) ? s : {}));
  return [
    ...Array.from(tools as unknown[]).filter((t) => !allowed.includes(t as string)).map((t) => `it has the Tool ${JSON.stringify(t)}`),
    ...list.tools.filter((t) => !tools.includes(t)).map((t) => `it lacks the Tool ${t}`),
    ...named.filter((s) => !list.servers.includes(s["name"] as string)).map((s) => `it has the server ${JSON.stringify(s["name"])}`),
    ...list.servers.filter((name) => named.filter((s) => s["name"] === name && s["status"] === "connected").length !== 1).map((name) => `its server ${name} isn't connected once`),
    // A plugin can bring hooks, which the message doesn't list. Those that ship inside Claude Code can't.
    ...(plugins === undefined || (Array.isArray(plugins) && Array.from(plugins as unknown[]).every((p) => isObject(p) && p["path"] === "builtin")) ? [] : ["it loaded a plugin"]),
  ];
}

/**
 * Passes a client's messages on. The first must be a first message, every
 * first message must match the list, and no hook may have run. Otherwise it
 * throws, which ends the client before the message is passed on.
 */
export async function* contained(stream: AsyncIterable<unknown>, list: ClosedList): AsyncIterable<unknown> {
  let started = false;
  for await (const m of stream) {
    if (isHook(m)) throw new Halt("not contained: a hook ran");
    if (isFirst(m)) {
      const found = differences(m as Json, list);
      if (found.length > 0) throw new Halt(`not contained: ${found.join("; ")}`);
      started = true;
    }
    if (!started) throw new Halt("not contained: it didn't begin by listing its Tools and servers");
    yield m;
  }
  if (!started) throw new Halt("not contained: it ended without listing its Tools and servers");
}

/**
 * Whether anything but the named model answered, or a safeguard or an error
 * stepped in. After a safeguard Claude Code may ask the model once more, and
 * the answer to that looks like any other: only the message in between says
 * that an answer was withheld. Each answer names its model; the final message's usage can't
 * be trusted for it, since it names the model asked for either way.
 */
export function strayed(stream: readonly unknown[], model: string): boolean {
  const messages = Array.from(stream).filter(isObject);
  const answers = messages.filter((m) => m["type"] === "assistant");
  return (
    answers.length === 0 ||
    answers.some((m) => m["error"] !== undefined || !isObject(m["message"]) || m["message"]["model"] !== model || m["message"]["stop_reason"] === "refusal") ||
    messages.some((m) => m["type"] === "system" && /fallback|refusal/.test(String(m["subtype"]))) ||
    messages.some((m) => m["refusal_retry"] === true || m["refused_message_id"] !== undefined) ||
    messages.some((m) => m["type"] === "result" && m["stop_reason"] === "refusal")
  );
}
