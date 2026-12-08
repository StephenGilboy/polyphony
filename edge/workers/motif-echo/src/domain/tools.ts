// What Echo's Tools do (MOT-0001), once the call is allowed and its
// arguments parsed.
import type { ToolResult } from "@polyphony/counterpoint";
import type { Args } from "./args.ts";
import { HELLO, reply } from "./reply.ts";

export function runTool(args: Args): ToolResult {
  const text = args.tool === "echo.hello" ? HELLO : reply(args.text);
  return { kind: "ok", content: [{ type: "text", text }] };
}
