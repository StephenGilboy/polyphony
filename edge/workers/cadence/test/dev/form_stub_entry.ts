// The dev form stub's Worker (CAD-0012): Echo's entrypoint name, Echo's
// manifest and Echo's own call handling, with echo.say asking a form first
// (form_stub.ts). Served only by `pnpm run dev -- --form-stub`, in place of
// Echo's src/index.ts; never deployed.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { WorkerEntrypoint } from "cloudflare:workers";
import { parseArgs } from "../../../motif-echo/src/domain/args.ts";
import { MOTIF, echoManifest } from "../../../motif-echo/src/domain/manifest.ts";
import { runTool } from "../../../motif-echo/src/domain/tools.ts";
import { type Env, type MotifDomain, handleCall } from "../../../motif-echo/src/shell/motif.ts";
import type { Args } from "../../../motif-echo/src/domain/args.ts";
import { formStubCall } from "./form_stub.ts";

const domain: MotifDomain<Args> = { motif: MOTIF, manifest: echoManifest, parseArgs, runTool };

export class EchoMotif extends WorkerEntrypoint<Env> {
  async manifest(): Promise<string> {
    return JSON.stringify(echoManifest(CONTRACT_VERSION));
  }

  async call(signedClaims: string, tool: string, argsJson: string, metaJson: string | null, requestState: string | null, inputResponsesJson: string | null): Promise<string> {
    const echo = (s: string, t: string, a: string) => handleCall(domain, this.env, s, { tool: t, argsJson: a, metaJson, requestState, inputResponsesJson });
    return formStubCall(echo, signedClaims, tool, argsJson, metaJson, requestState, inputResponsesJson);
  }
}

export default EchoMotif;
