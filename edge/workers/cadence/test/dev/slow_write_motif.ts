// A Motif that works in two steps, in Echo's place, for
// test/node/held_write.test.ts (CAD-0013): it counts step 1, waits, then
// counts step 2, so a call cut part way shows as step 2 missing. echo.change
// may write, echo.look is marked read-only; both do the same work. echo.steps
// answers the counts. Never deployed: it lives under test/dev/.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { WorkerEntrypoint } from "cloudflare:workers";

const input_schema = { type: "object", properties: { key: { type: "string" }, ms: { type: "integer" } }, additionalProperties: false };
const tool = (name: string, annotations: Record<string, boolean>) => ({ name, description: "A test Tool.", input_schema, required_scope: "echo:read", annotations });
const TOOLS = [tool("echo.change", { destructiveHint: true }), tool("echo.look", { readOnlyHint: true }), tool("echo.steps", { readOnlyHint: true })];

const steps: Record<string, [number, number]> = {};
const text = (t: string) => JSON.stringify({ kind: "ok", content: [{ type: "text", text: t }] });

export class EchoMotif extends WorkerEntrypoint {
  async manifest(): Promise<string> {
    return JSON.stringify({ motif: "echo", contract: CONTRACT_VERSION, tools: TOOLS });
  }

  async call(_signedClaims: string, name: string, argsJson: string): Promise<string> {
    if (name === "echo.steps") return text(JSON.stringify(steps));
    const { key, ms } = JSON.parse(argsJson) as { key: string; ms: number };
    const count = (steps[key] ??= [0, 0]);
    count[0] += 1;
    await new Promise((resolve) => setTimeout(resolve, ms));
    count[1] += 1;
    return text("done");
  }
}

export default EchoMotif;
