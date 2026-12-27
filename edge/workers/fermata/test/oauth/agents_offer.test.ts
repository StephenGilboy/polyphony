// FER-0017 PR 3, FER-0025: when the consent page has something to ask the Owner about
// agents, and what the words beside each answer depend on.
import { ownerAgentScopes } from "@polyphony/counterpoint";
import { describe, expect, it, vi } from "vitest";
import { type AgentsOffer, agentsOffer } from "../../src/domain/oauth/agents_offer.ts";
import { identityOf } from "../fixtures/config.ts";

const ALL_LIVE = ["antiphon", "arpeggio", "echo", "fugue", "repertoire", "tonic"];
const AGENTS = ["fugue:read", "repertoire:propose", "repertoire:read", "repertoire:shelf", "tonic:read"];
const owner = identityOf("staging").ownerSubjectId;
const ownerSubject = { subjectId: owner, kind: "Owner" as const };
const visitor = { subjectId: "FixtureVisitor".padEnd(43, "A"), kind: "Visitor" as const };
const offerFor = (asked: string | undefined, live: readonly string[] = ALL_LIVE) => agentsOffer(ownerSubject, asked, owner, live);

describe("when the page asks the Owner about agents", () => {
  it("then it marks which of the five the app didn't name; no Scope named counts as the Public ones", () => {
    const marks = (o: AgentsOffer | null) => o?.agents.map((a) => a.asked);
    expect(offerFor("repertoire:read")?.agents.map((a) => a.scope)).toEqual(AGENTS);
    expect(marks(offerFor("repertoire:read"))).toEqual([false, false, true, false, false]);
    // The Public ones: only the two writes are marked.
    expect(marks(offerFor(undefined))).toEqual([true, false, true, false, true]);
    expect(marks(offerFor("echo:read"))).toEqual([false, false, false, false, false]);
    expect(marks(offerFor(`${AGENTS.join(" ")} repertoire:curate`))).toEqual([true, true, true, true, true]);
  });

  it("then not for exactly the five, a Visitor, Tonic, Fugue or Repertoire not live, or a request that is refused", () => {
    expect(offerFor(AGENTS.join(" "))).toBeNull();
    expect(offerFor(`offline_access ${[...AGENTS].reverse().join(" ")}`)).toBeNull();
    expect(agentsOffer(visitor, "tonic:read", owner, ALL_LIVE)).toBeNull();
    for (const gone of ["fugue", "repertoire", "tonic"]) expect(offerFor("echo:read", ALL_LIVE.filter((m) => m !== gone)), gone).toBeNull();
    for (const bad of ["fugue:*", "nosuch:thing"]) expect(offerFor(bad), bad).toBeNull();
  });

  it("then it knows whether the wide answer publishes, and whether it goes past the five", () => {
    for (const s of ["antiphon:write", "arpeggio:write", "fugue:write", "repertoire:curate", "tonic:write"]) expect(offerFor(s), s).toMatchObject({ publishes: true, beyond: true });
    expect(offerFor("echo:read")).toMatchObject({ publishes: false, beyond: true });
    expect(offerFor("tonic:read fugue:read repertoire:shelf")).toMatchObject({ publishes: false, beyond: false });
  });

  it("then a set Counterpoint can't judge counts as one that publishes, so the warning shows", async () => {
    vi.resetModules();
    vi.doMock("@polyphony/counterpoint", async (original) => ({ ...(await original<typeof import("@polyphony/counterpoint")>()), canPublish: () => ({ ok: false, error: { kind: "Refused" } }) }));
    const { agentsOffer: unsure } = await import("../../src/domain/oauth/agents_offer.ts");
    vi.doUnmock("@polyphony/counterpoint");
    expect(offerFor("tonic:read")).toMatchObject({ publishes: false });
    expect(unsure(ownerSubject, "tonic:read", owner, ALL_LIVE)).toMatchObject({ publishes: true });
  });

  it("then the set is the five that the page's words speak of: profile, blog and Lessons, notes and proposals", () => {
    const set = ownerAgentScopes();
    expect(set.ok && set.value).toEqual(AGENTS);
  });
});
