// The dev form stub's answers (CAD-0012): what `pnpm run dev -- --form-stub`
// puts in place of Echo, for the HUMAN check that a real client (Claude Code)
// shows a Motif's form through Cadence and sends the answer back. Never
// deployed: it lives under test/dev/, which no deploy builds.
//
// echo.say asks first: a one-box form ("Echo it back?") with a fixed request
// state. The retried call carries that state and the answer; the stub reads
// both with Counterpoint (readRetry, checkAnswers against the form it built
// itself, never one rebuilt from the retry) and only then runs Echo, which
// checks the signed claims as always. The box's value decides, not the
// action: Claude Code can send accept with the box unticked (CTR-0010's
// HUMAN check). Every other Tool goes straight to Echo.
import { type FormRequest, checkAnswers, readRetry } from "@polyphony/counterpoint";

/** Echo's own call, as its Worker answers it: a ToolResult as JSON text. */
export type EchoCall = (signedClaims: string, tool: string, argsJson: string) => Promise<string>;

export const STUB_STATE = "cadence-dev-form-stub-1";
export const STUB_FORM: FormRequest = {
  message: "Echo your text back?",
  fields: { confirm: { type: "boolean", title: "Echo it" } },
  required: ["confirm"],
};
const KEY = "confirm";

function text(t: string): string {
  return JSON.stringify({ kind: "ok", content: [{ type: "text", text: t }] });
}

const BAD_RETRY = JSON.stringify({ kind: "err", code: "invalid_arguments", message: "form stub: the retry did not answer its form" });

/** One call to the stub, with the six arguments Cadence passes (FU-838's order). */
export async function formStubCall(
  echo: EchoCall,
  signedClaims: string,
  tool: string,
  argsJson: string,
  _metaJson: string | null,
  requestState: string | null,
  inputResponsesJson: string | null,
): Promise<string> {
  if (tool !== "echo.say") return echo(signedClaims, tool, argsJson);
  if (requestState === null || inputResponsesJson === null) {
    return JSON.stringify({ kind: "input_required", request_state: STUB_STATE, requests: { [KEY]: STUB_FORM } });
  }
  const retry = readRetry(requestState, inputResponsesJson);
  if (!retry.ok || retry.value.request_state !== STUB_STATE) return BAD_RETRY;
  const response = retry.value.responses[KEY];
  if (response === undefined) return BAD_RETRY;
  const answers = checkAnswers(STUB_FORM, response);
  if (!answers.ok) return BAD_RETRY;
  const a = answers.value;
  if (a.outcome === "accepted" && a.values[KEY] === true) return echo(signedClaims, tool, argsJson);
  if (a.outcome === "accepted" || a.outcome === "declined") return text("You said no, so nothing was echoed.");
  if (a.outcome === "cancelled") return text("You closed the form, so nothing was echoed.");
  return BAD_RETRY;
}
