// ANT-0002 PR 3: parity with antiphon-wasm's own tests. The shared fixture
// (crates/antiphon-wasm/tests/fixtures/antiphon_parity.json, written by
// antiphon-wasm's parity test) is read in place: every case's raw envelope
// is the same text here, inside workerd, and the package's function for
// that export answers the same value or error.
import * as antiphon from "@polyphony/antiphon";
import { describe, expect, it } from "vitest";
import fixture from "../../../../crates/antiphon-wasm/tests/fixtures/antiphon_parity.json";
import * as raw from "../wasm/antiphon_wasm.js";

type OverCap = { over_cap: string; prefix: string };
type Arg = string | number | boolean | null | OverCap;
type Case = { name: string; entry: string; args: Arg[]; envelope: string };

const cases = fixture.cases as Case[];

/** The value an argument stands for: an over-cap one is padded to one byte over its cap. */
function resolve(arg: Arg): string | number | boolean | null {
  if (arg === null || typeof arg !== "object") return arg;
  const [entry, argument] = arg.over_cap.split(".") as [string, string];
  const cap = antiphon.limits().bytes[entry]?.[argument];
  if (cap === undefined) throw new Error(`no cap for ${arg.over_cap}`);
  return arg.prefix + " ".repeat(cap + 1 - arg.prefix.length);
}

const str = (v: unknown): string => v as string;
const num = (v: unknown): number => v as number;
/** A wire argument: the fixture holds the text Rust read; the package takes the value. */
const obj = <T>(v: unknown): T => JSON.parse(str(v)) as T;

/** The raw export's envelope (or limits()'s plain JSON). */
function rawCall(entry: string, a: unknown[]): string {
  const f = (raw as unknown as Record<string, (...args: unknown[]) => string>)[entry];
  if (f === undefined) throw new Error(`no raw export ${entry}`);
  return f(...a.map((x) => (x === null ? undefined : x)));
}

/** The package's answer for the same case. */
function packageCall(entry: string, a: unknown[]): unknown {
  switch (entry) {
    case "check_vocabulary":
      return antiphon.checkVocabulary(str(a[0]));
    case "public_categories":
      return antiphon.publicCategories(str(a[0]));
    case "intake":
      return antiphon.intake(str(a[0]), str(a[1]));
    case "accept_message":
      return antiphon.acceptMessage(str(a[0]), str(a[1]), obj(a[2]));
    case "acknowledgement":
      return antiphon.acknowledgement(str(a[0]), str(a[1]), str(a[2]));
    case "confirm_request":
      return antiphon.confirmRequest(str(a[0]), str(a[1]), obj(a[2]), str(a[3]), num(a[4]), num(a[5]));
    case "accept_confirmed":
      return antiphon.acceptConfirmed(str(a[0]), str(a[1]), str(a[2]), str(a[3]), obj(a[4]), num(a[5]), a[6] as boolean);
    case "my_message":
      return antiphon.myMessage(str(a[0]), obj(a[1]));
    case "retention_cutoffs":
      return antiphon.retentionCutoffs(num(a[0]));
    case "deletion_day":
      return antiphon.deletionDay(num(a[0]), a[1] as number | null, a[2] as boolean, a[3] as number | null);
    case "triage_schema":
      return antiphon.triageSchema(str(a[0]));
    case "triage":
      return antiphon.triage(str(a[0]), str(a[1]), obj(a[2]), obj(a[3]), str(a[4]));
    case "flood_step":
      return antiphon.floodStep(obj(a[0]), num(a[1]), str(a[2]));
    case "notify":
      return antiphon.notify(str(a[0]), str(a[1]), str(a[2]), str(a[3]), obj(a[4]), str(a[5]), num(a[6]));
    case "owner_email":
      return antiphon.ownerEmail(str(a[0]), str(a[1]), str(a[2]), str(a[3]));
    case "correct":
      return antiphon.correct(str(a[0]), str(a[1]), a[2] as string | null, str(a[3]));
    case "inbox_entry":
      return antiphon.inboxEntry(str(a[0]), a[1] as string | null, a[2] as string | null);
    case "public_changes":
      return antiphon.publicChanges(a[0] as string | null, str(a[1]));
    case "owner_view":
      return antiphon.ownerView(str(a[0]), str(a[1]), a[2] as string | null, a[3] as string | null);
    case "in_effect":
      return antiphon.inEffect(str(a[0]), a[1] as string | null, a[2] as string | null);
    case "standing":
      return antiphon.standing(str(a[0]) as antiphon.Mark, a[1] as boolean);
    case "marked_sender":
      return antiphon.markedSender(str(a[0]));
    case "check_policy_config":
      return antiphon.checkPolicyConfig(str(a[0]));
    case "check_notify_config":
      return antiphon.checkNotifyConfig(str(a[0]));
    default:
      throw new Error(`no package function for ${entry}`);
  }
}

describe("parity with antiphon-wasm's shared fixture", () => {
  it("has every case it says it has", () => {
    expect(fixture.count).toBeGreaterThan(0);
    expect(cases.length).toBe(fixture.count);
  });

  it("answers every case's envelope as the same text from the raw build", () => {
    for (const c of cases) {
      expect(rawCall(c.entry, c.args.map(resolve)), c.name).toBe(c.envelope);
    }
  });

  it("answers every case's value or error from the package's function", () => {
    let ran = 0;
    for (const c of cases) {
      const want = JSON.parse(c.envelope) as unknown;
      if (c.entry === "limits") {
        expect(antiphon.limits(), c.name).toEqual(want);
      } else if (c.entry !== "oversized") {
        expect(packageCall(c.entry, c.args.map(resolve)), c.name).toEqual(want);
      }
      ran += 1;
    }
    expect(ran).toBe(fixture.count);
  });
});

describe("security: a model output over its cap", () => {
  it("is Untriaged at Normal with nothing of the output (PR 4 spies that the raw export never sees it)", () => {
    const vocabulary = str(cases.find((c) => c.entry === "check_vocabulary")?.args[0]);
    const message = JSON.stringify({ category: "speaking", request: "A talk, please.", name: "Ada Example", event: "Sorting night", date: "2027-02-01", format: "in_person" });
    const sent = antiphon.acceptMessage(vocabulary, message, { verified: `${"a".repeat(42)}w` });
    if (!sent.ok) throw new Error(JSON.stringify(sent.error));
    const marker = "zq-marker-7731";
    // One byte over the raw output's cap, in a valid suggestion's shape; and
    // a 4-byte character that crosses it.
    const fill = (pad: string) => marker + pad.repeat(antiphon.limits().model_output);
    for (const output of [fill("x").slice(0, antiphon.limits().model_output + 1), `${marker}${"x".repeat(antiphon.limits().model_output - marker.length - 2)}😀`]) {
      const r = antiphon.triage(vocabulary, sent.value.stored, { output }, { standing: "known", today: 20_138 }, '{"first_time_cap":"normal"}');
      if (!r.ok) throw new Error(JSON.stringify(r.error));
      expect(r.value.triage).toEqual({ state: "untriaged", why: "schema_miss", problems: [] });
      expect(r.value.decision.priority).toBe("normal");
      expect(JSON.stringify(r.value)).not.toContain(marker);
    }
  });

  it("at its cap is copied in and checked by the core", () => {
    const vocabulary = str(cases.find((c) => c.entry === "check_vocabulary")?.args[0]);
    const stored = str(cases.find((c) => c.name === "my_message own")?.args[0]);
    const output = JSON.stringify({ category: "speaking", tags: [], priority: "high", spam: false, summary: "A request for a talk" });
    const r = antiphon.triage(vocabulary, stored, { output: output.padEnd(antiphon.limits().model_output, " ") }, { standing: "known", today: 20_138 }, '{"first_time_cap":"normal"}');
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    expect(r.value.decision.priority).toBe("high");
  });
});
