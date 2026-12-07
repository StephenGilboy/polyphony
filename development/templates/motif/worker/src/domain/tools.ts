// What the __Motif__ Motif's Tools do, once the call is allowed and its
// arguments parsed. TODO: build them; the template's answer is a fixed line.
import type { ToolResult } from "@polyphony/counterpoint";
import type { Args } from "./args.ts";

export const TODO_REPLY = "TODO: __motif__.todo is not built yet.";

export function runTool(args: Args): ToolResult {
  switch (args.tool) {
    case "__motif__.todo":
      return { kind: "ok", content: [{ type: "text", text: TODO_REPLY }] };
  }
}
