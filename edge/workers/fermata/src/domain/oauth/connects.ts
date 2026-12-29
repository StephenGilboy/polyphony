// What connecting an app gives it (FER-0026, D-464). Pure. An app on
// AGENT_APPS gets the agents' Scopes in place of the Public ones it asks
// for; every other request gets what it asked for and no more. Nobody is
// asked which, and what the screen says follows from the same answer.
import { publicScopes, splitScopeRequest } from "@polyphony/counterpoint";
import { type Decision, type Subject, agentsScopes, decideAuthorization, tokenScopes } from "./index.ts";

/**
 * The agent apps, each by its exact return address: the code goes there, so
 * an app that only calls itself one gets nothing by it. claude.ai uses this
 * one on the web, the desktop and phones. A new entry is a decision (D-464).
 */
export const AGENT_APPS: readonly string[] = Object.freeze(["https://claude.ai/api/mcp/auth_callback"]);

/** The whole address as the app sent it, never its host alone. */
const isAgentApp = (redirectUri: string): boolean => AGENT_APPS.includes(redirectUri);

/** An authorization request, as far as what it gets depends on it. */
export type Asks = {
  readonly scope: string | undefined;
  readonly redirectUri: string;
  /** Every `resource` in the request's own query. The library fills in a missing one, so its parsed request can't tell. */
  readonly resources: readonly string[];
};

/** What the environment is: its Owner, its one resource and its live Motifs. */
export type Here = { readonly ownerSubjectId: string; readonly resource: string; readonly liveMotifs: readonly string[] };

/**
 * What an authorization gives. The agents' set, Held, when the app is an
 * agent app, the request names our own resource exactly once, everything it
 * asks for is Public or in the set, every Motif of the set is live and an
 * authenticator is set up. In every other case what the app asked for
 * (decideAuthorization). A Visitor always gets the latter.
 */
export function connects(subject: Subject, asks: Asks, here: Here, authenticator: boolean): Decision {
  const asked = decideAuthorization(subject, asks.scope, here.ownerSubjectId, here.liveMotifs);
  if (asked.kind === "Refused" || !authenticator || !isAgentApp(asks.redirectUri)) return asked;
  if (asks.resources.length !== 1 || asks.resources[0] !== here.resource) return asked;
  const set = agentsScopes(subject, here.ownerSubjectId, here.liveMotifs);
  const pub = publicScopes();
  const named = splitScopeRequest(asks.scope);
  if (set === null || !pub.ok || !named.ok) return asked;
  // The request's own words, so a Private Scope outside the set counts also while its Motif isn't live.
  if (named.value.scopes.some((s) => !pub.value.includes(s) && !set.includes(s))) return asked;
  return Object.freeze({ kind: "Held" as const, scopes: set });
}

/**
 * What the Owner's screen says about a request: the agents' set, the private
 * things the app asked for, or what any visitor's app gets. The form names
 * it, and the Scopes the screen spoke of, so an approval counts only for the
 * screen that was shown (`fitsScreen` in ../sign_in/links.ts).
 */
export type ScreenKind = "agents" | "private" | "plain";

/** Which of the three `scopes` are, for an app that returns to `redirectUri` (null when it isn't known). */
export function screenKind(scopes: readonly string[], redirectUri: string | null): ScreenKind {
  const pub = publicScopes();
  if (pub.ok && scopes.every((s) => pub.value.includes(s))) return "plain";
  return redirectUri !== null && isAgentApp(redirectUri) && tokenScopes(scopes.join(" ")) !== null ? "agents" : "private";
}

/** The Owner's screen for `scopes`, or null for a Visitor, whose page is another. */
export function screenFor(subject: Subject, scopes: readonly string[], redirectUri: string): ScreenKind | null {
  return subject.kind === "Visitor" ? null : screenKind(scopes, redirectUri);
}
