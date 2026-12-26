// The dev form stub's Worker (CAD-0012): Echo's entrypoint name, Echo's
// manifest and Echo's own call handling, with echo.say asking a form first
// (form_stub.ts). Served only by `pnpm run dev -- --form-stub`, in place of
// Echo's src/index.ts; never deployed.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type MotifEnv, handleCall, manifestJson } from "../../../../packages/motif/src/index.ts";
import { definition } from "../../../motif-echo/src/shell/motif.ts";
import { formStubCall } from "./form_stub.ts";

export class EchoMotif extends WorkerEntrypoint<MotifEnv> {
  async manifest(): Promise<string> {
    return manifestJson(definition);
  }

  async call(signedClaims: string, tool: string, argsJson: string, metaJson: string | null, requestState: string | null, inputResponsesJson: string | null): Promise<string> {
    const echo = (s: string, t: string, a: string) => handleCall(definition, this.env, s, { tool: t, argsJson: a, metaJson, requestState, inputResponsesJson });
    return formStubCall(echo, signedClaims, tool, argsJson, metaJson, requestState, inputResponsesJson);
  }
}

export default EchoMotif;
