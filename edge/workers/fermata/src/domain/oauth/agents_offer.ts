// What the consent page asks the Owner (FER-0017, D-449): give the app the
// agents' Scopes in place of what it asked for, or not. Pure: whether there
// is anything to ask, and what the words beside each answer depend on.
import { canPublish, isOwnerAgents } from "@polyphony/counterpoint";
import { type Subject, decideAuthorization } from "./index.ts";

/** The question for one request. The wide answer's Scopes are what the page shows without it. */
export type AgentsOffer = {
  /** The agents' Scopes, each with whether the app asked for it. */
  readonly agents: readonly { readonly scope: string; readonly asked: boolean }[];
  /** What the app asked for can publish in the Owner's name. */
  readonly publishes: boolean;
  /** What the app asked for holds a Scope that isn't the agents'. */
  readonly beyond: boolean;
};

/**
 * The question, or null when both answers would come to the same or the
 * agents' Scopes can't be given at all: a Visitor, a request Refused by
 * itself, a Motif of the set that isn't live. The caller still has to know
 * that an authenticator is set up, because a yes always waits for its code.
 */
export function agentsOffer(subject: Subject, requestedScope: string | undefined, ownerSubjectId: string, liveMotifs: readonly string[]): AgentsOffer | null {
  const asked = decideAuthorization(subject, requestedScope, ownerSubjectId, liveMotifs, "asked");
  const agents = decideAuthorization(subject, requestedScope, ownerSubjectId, liveMotifs, "agents");
  if (asked.kind === "Refused" || agents.kind === "Refused") return null;
  const scope = asked.scopes.join(" ");
  const same = isOwnerAgents(scope);
  if (same.ok && same.value) return null;
  const publishes = canPublish(scope);
  return Object.freeze({
    agents: Object.freeze(agents.scopes.map((s) => Object.freeze({ scope: s, asked: asked.scopes.includes(s) }))),
    // An answer that can't be worked out is shown as the warning, never as its absence.
    publishes: !publishes.ok || publishes.value,
    beyond: asked.scopes.some((s) => !agents.scopes.includes(s)),
  });
}
