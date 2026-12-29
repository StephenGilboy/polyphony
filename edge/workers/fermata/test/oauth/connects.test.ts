// FER-0026 (D-464): who gets the agents' Scopes. claude.ai by its exact
// return address, for a request that names our resource once and asks for
// nothing private outside the set; every other request gets what it asked
// for. By property over Scopes, live Motifs, the authenticator, return
// addresses near the right one, and resources.
import { publicScopes } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { AGENT_APPS, type Asks, type Here, connects, screenKind } from "../../src/domain/oauth/connects.ts";
import { PRIVATE_PHRASES, connectWords } from "../../src/domain/pages/connect_words.ts";
import { decideAuthorization } from "../../src/domain/oauth/index.ts";
import { identityOf, oauthOf } from "../fixtures/config.ts";
import { PRIVATE_SCOPES } from "../fixtures/policy.ts";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const AGENTS = ["fugue:read", "fugue:read_private", "fugue:write", "repertoire:propose", "repertoire:read", "repertoire:shelf", "tonic:read"];
const PUBLIC = (() => {
  const p = publicScopes();
  if (!p.ok) throw new Error("no public scopes");
  return p.value;
})();
const MOTIFS = ["antiphon", "arpeggio", "echo", "fugue", "repertoire", "tonic"];
const NEEDED = ["fugue", "repertoire", "tonic"];
const { resource } = oauthOf("staging");
const owner = identityOf("staging").ownerSubjectId;
const ownerSubject = { subjectId: owner, kind: "Owner" as const };
const visitor = { subjectId: "FixtureVisitor".padEnd(43, "A"), kind: "Visitor" as const };
const here = (liveMotifs: readonly string[] = MOTIFS): Here => ({ ownerSubjectId: owner, resource, liveMotifs });
const asks = (scope: string | undefined, over: Partial<Asks> = {}): Asks => ({ scope, redirectUri: CLAUDE, resources: [resource], ...over });
const asked = (scope: string | undefined, live: readonly string[] = MOTIFS) => decideAuthorization(ownerSubject, scope, owner, live);
const HELD = { kind: "Held", scopes: AGENTS };

/** Every subset of `of`. */
const subsets = <T>(of: readonly T[]): T[][] => of.reduce<T[][]>((all, x) => [...all, ...all.map((s) => [...s, x])], [[]]);

const NEAR_MISSES = [
  "https://claude.ai/api/mcp/auth_callback/",
  "https://claude.ai/api/mcp/auth_callbacks",
  "https://claude.ai/api/mcp/",
  "https://claude.ai/",
  "https://claude.ai:443/api/mcp/auth_callback",
  "https://claude.ai:8443/api/mcp/auth_callback",
  "http://claude.ai/api/mcp/auth_callback",
  "https://CLAUDE.ai/api/mcp/auth_callback",
  "https://claude.ai/API/mcp/auth_callback",
  "https://claude.ai/api/mcp/auth_callback?next=1",
  "https://claude.ai/api/mcp/auth_callback?",
  "https://claude.ai/api/mcp/auth_callback#x",
  "https://claude.ai./api/mcp/auth_callback",
  "https://claude.ai.example.test/api/mcp/auth_callback",
  "https://www.claude.ai/api/mcp/auth_callback",
  "https://claude.ai@example.test/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
  " https://claude.ai/api/mcp/auth_callback",
  "http://localhost:57202/callback",
  "",
];
const OTHER_RESOURCES = [[], [resource, resource], [resource, "https://other.example.test/mcp"], ["https://other.example.test/mcp"], [`${resource}/`], [resource.toUpperCase()], [""]];

describe("security: who gets the agents' Scopes", () => {
  it("is one app, by one exact address: a new one is a decision", () => {
    expect(AGENT_APPS).toEqual([CLAUDE]);
  });

  it("then claude.ai gets exactly the set for every request of Public Scopes and Scopes of the set, and for none", () => {
    for (const scope of [undefined, "", "offline_access", PUBLIC.join(" "), AGENTS.join(" "), "echo:read repertoire:shelf offline_access"]) expect(connects(ownerSubject, asks(scope), here(), true), scope).toEqual(HELD);
  });

  it("then over every set of Private Scopes, with and without Public ones, it gets the set exactly when none is outside it, and otherwise what it asked for", () => {
    for (const priv of subsets(PRIVATE_SCOPES)) {
      for (const pub of [[], ["tonic:read"], PUBLIC]) {
        const scope = [...pub, ...priv].join(" ");
        const got = connects(ownerSubject, asks(scope), here(), true);
        if (priv.every((s) => AGENTS.includes(s))) expect(got, scope).toEqual(HELD);
        else expect(got, scope).toEqual(asked(scope));
      }
    }
  });

  it("then over every set of live Motifs and both states of the authenticator, it gets the set only with all three live and an authenticator, and never a part of it", () => {
    for (const live of subsets(MOTIFS)) {
      for (const authenticator of [true, false]) {
        for (const scope of [undefined, PUBLIC.join(" "), "repertoire:shelf", "fugue:write tonic:read", "arpeggio:write tonic:read"]) {
          const got = connects(ownerSubject, asks(scope), here(live), authenticator);
          const all = authenticator && NEEDED.every((m) => live.includes(m)) && (scope === undefined || !/arpeggio:write/.test(scope));
          expect(got, `${live.join()} ${authenticator} ${scope}`).toEqual(all ? HELD : asked(scope, live));
        }
      }
    }
  });

  it.each(NEAR_MISSES)("then an app that returns to %j gets what it asked for, whatever that is", (redirectUri) => {
    for (const scope of [undefined, "tonic:read", AGENTS.join(" "), "repertoire:shelf", "fugue:write"]) expect(connects(ownerSubject, asks(scope, { redirectUri }), here(), true), scope).toEqual(asked(scope));
  });

  it.each(OTHER_RESOURCES.map((r) => [r]))("then a request that names %j as its resource gets what it asked for", (resources) => {
    for (const scope of [undefined, "tonic:read", "repertoire:shelf"]) expect(connects(ownerSubject, asks(scope, { resources }), here(), true), scope).toEqual(asked(scope));
  });

  it("then a Visitor gets what a Visitor gets, also one whose Subject says it is the Owner", () => {
    for (const scope of [undefined, "tonic:read", AGENTS.join(" ")]) {
      expect(connects(visitor, asks(scope), here(), true), scope).toEqual(decideAuthorization(visitor, scope, owner, MOTIFS));
      expect(connects({ ...visitor, kind: "Owner" }, asks(scope), here(), true).kind, scope).toBe("Complete");
    }
  });

  it("then a request that is Refused by itself stays Refused", () => {
    for (const scope of ["fugue:*", "nosuch:thing", "cadence:admin"]) expect(connects(ownerSubject, asks(scope), here(), true), scope).toEqual({ kind: "Refused", error: "invalid_scope" });
  });
});

describe("which screen a request gets", () => {
  it("then the set's only for the set and an agent app, any visitor's for Public Scopes, and the phrases for the rest", () => {
    expect(screenKind(AGENTS, CLAUDE)).toBe("agents");
    expect(screenKind(AGENTS, "http://localhost:57202/callback")).toBe("private");
    expect(screenKind(AGENTS, null)).toBe("private");
    expect(screenKind([...AGENTS, "repertoire:curate"], CLAUDE)).toBe("private");
    expect(screenKind(["fugue:write"], CLAUDE)).toBe("private");
    expect(screenKind(["repertoire:shelf"], CLAUDE)).toBe("private");
    expect(screenKind(PUBLIC, CLAUDE)).toBe("plain");
  });
});

describe("what the screen says about each Private Scope", () => {
  it("security: every Private Scope of the policy has its own phrase, and no other Scope has one", () => {
    expect(Object.keys(PRIVATE_PHRASES).sort()).toEqual([...PRIVATE_SCOPES].sort());
    const phrases = Object.values(PRIVATE_PHRASES).map((says) => says("App"));
    expect(new Set(phrases).size).toBe(phrases.length);
    for (const s of PRIVATE_SCOPES) expect(connectWords("private", "App", [s]), s).toContain(PRIVATE_PHRASES[s]?.("<strong>App</strong>") ?? "no phrase");
  });
});
