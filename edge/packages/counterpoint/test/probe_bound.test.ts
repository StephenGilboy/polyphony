// CAD-0006 security 1, the size half at the package: a probe answer over
// Counterpoint's manifest byte limit never reaches WASM. judgeProbe and
// boundProbeAnswer put a fixed stand-in, one byte over the limit, in place of
// the text before any JSON encoding, and Rust still decides in its own order
// (timeout, reserved binding, then ManifestTooLarge). The raw judge_probe is
// wrapped here so the test sees every answer that crosses into WASM.
import { CONTRACT_VERSION, type HealthPolicy, type ProbeAnswer, boundProbeAnswer, judgeProbe } from "@polyphony/counterpoint";
import { describe, expect, it, vi } from "vitest";
import * as raw from "../wasm/counterpoint_wasm.js";
import parity from "./fixtures/health_parity.json";
import { value } from "./helpers";

const seen = vi.hoisted(() => ({ answerLengths: [] as number[] }));

vi.mock("../wasm/counterpoint_wasm.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../wasm/counterpoint_wasm.js")>();
  return {
    ...actual,
    judge_probe(binding: string, answerJson: string, policyJson: string): string {
      seen.answerLengths.push(answerJson.length);
      return actual.judge_probe(binding, answerJson, policyJson);
    },
  };
});

const policy = parity.fold[0]!.policy as HealthPolicy;
const MIB = 1024 * 1024;

/** What Rust says with no stand-in: the whole answer copied into WASM, as before this story. */
async function unbounded(binding: string, answer: ProbeAnswer): Promise<unknown> {
  const actual = await vi.importActual<typeof raw>("../wasm/counterpoint_wasm.js");
  return JSON.parse(actual.judge_probe(binding, JSON.stringify(answer), JSON.stringify(policy)));
}

function textOf(a: ProbeAnswer): string {
  if (typeof a === "string") throw new Error("not answered");
  return a.Answered.text;
}

function manifest(motif: string, pad: number): string {
  return JSON.stringify({ motif, contract: CONTRACT_VERSION, tools: [], padding: "p".repeat(pad) });
}

describe("security: an oversized probe answer and WASM", () => {
  it("never copies an answer over the limit into WASM, only the stand-in", () => {
    seen.answerLengths.length = 0;
    const huge = "x".repeat(8 * MIB);
    expect(value(judgeProbe("echo", { Answered: { text: huge, latency_ms: 3 } }, policy))).toEqual({ Refused: "ManifestTooLarge" });
    expect(seen.answerLengths).toHaveLength(1);
    const standIn = textOf(boundProbeAnswer({ Answered: { text: huge, latency_ms: 3 } }));
    expect(seen.answerLengths[0]).toBeLessThan(standIn.length + 64);
    expect(standIn.length).toBeLessThan(MIB);
  });

  it("puts a stand-in exactly one byte over the limit in place of the text, and keeps the latency", () => {
    const bounded = boundProbeAnswer({ Answered: { text: "é".repeat(4 * MIB), latency_ms: 42 } });
    if (typeof bounded === "string") throw new Error("expected an answer");
    expect(bounded.Answered.latency_ms).toBe(42);
    const n = bounded.Answered.text.length;
    // One byte shorter is within the limit: no longer too large, only malformed.
    expect(value(judgeProbe("echo", { Answered: { text: "x".repeat(n - 1), latency_ms: 1 } }, policy))).toEqual({ Refused: "ManifestMalformed" });
    expect(value(judgeProbe("echo", { Answered: { text: "x".repeat(n), latency_ms: 1 } }, policy))).toEqual({ Refused: "ManifestTooLarge" });
  });

  it("leaves no answer, a timed-out one, and an answer within the limit unchanged", () => {
    const small: ProbeAnswer = { Answered: { text: manifest("echo", 10), latency_ms: 5 } };
    expect(boundProbeAnswer("TimedOut")).toBe("TimedOut");
    expect(boundProbeAnswer("TransportFailed")).toBe("TransportFailed");
    expect(boundProbeAnswer(small)).toBe(small);
    // Two-byte characters: over the quick length test (three bytes a unit), within the limit in UTF-8.
    const wide: ProbeAnswer = { Answered: { text: "é".repeat(30_000), latency_ms: 5 } };
    expect(boundProbeAnswer(wide)).toBe(wide);
  });

  it("puts a fixed malformed stand-in in place of text that isn't well-formed, so it is a failed probe, not refused input", () => {
    seen.answerLengths.length = 0;
    const broken: ProbeAnswer = { Answered: { text: `${"x".repeat(2 * MIB)}\ud800`, latency_ms: 5 } };
    const bounded = boundProbeAnswer(broken);
    expect(textOf(bounded).isWellFormed()).toBe(true);
    expect(textOf(bounded).length).toBeLessThan(16);
    expect(boundProbeAnswer({ Answered: { text: "\udc00", latency_ms: 9 } })).toEqual({ Answered: { text: textOf(bounded), latency_ms: 9 } });
    expect(value(judgeProbe("echo", broken, policy))).toEqual({ Refused: "ManifestMalformed" });
    expect(seen.answerLengths).toEqual([expect.any(Number)]);
    expect(seen.answerLengths[0]).toBeLessThan(128);
  });

  it("judges ill-formed text in Rust's own order: a timeout and a reserved binding come first", () => {
    const at = (latency_ms: number): ProbeAnswer => ({ Answered: { text: `{"motif":"echo"\ud800`, latency_ms } });
    expect(value(judgeProbe("echo", at(policy.probe_timeout_ms), policy))).toEqual({ Failed: "ProbeTimeout" });
    expect(value(judgeProbe("cadence", at(1), policy))).toEqual({ Refused: "ReservedMotif" });
    expect(value(judgeProbe("echo", at(1), policy))).toEqual({ Refused: "ManifestMalformed" });
  });

  it("gives the outcome Rust gives the whole text, for every latency and binding", async () => {
    const latencies = [0, policy.slow_probe_ms - 1, policy.slow_probe_ms, policy.probe_timeout_ms - 1, policy.probe_timeout_ms, policy.probe_timeout_ms * 10];
    const texts = ["x".repeat(2 * MIB), "é".repeat(MIB), manifest("echo", 2 * MIB), manifest("cadence", 2 * MIB), `[${"[".repeat(MIB)}`];
    for (const binding of ["echo", "cadence", "fugue"]) {
      for (const latency_ms of latencies) {
        for (const text of texts) {
          const answer: ProbeAnswer = { Answered: { text, latency_ms } };
          const want = await unbounded(binding, answer);
          expect(JSON.parse(JSON.stringify(judgeProbe(binding, answer, policy))), `${binding} ${latency_ms}`).toEqual(want);
          expect(JSON.parse(JSON.stringify(judgeProbe(binding, boundProbeAnswer(answer), policy)))).toEqual(want);
        }
      }
    }
  });
});
