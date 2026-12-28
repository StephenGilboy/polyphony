// Every Private Scope of Counterpoint's policy table, asked of the policy
// itself: the Owner may hold every Public and Private Scope, a Visitor only
// the Public ones. So a Private Scope added there reaches these tests.
import { grantableScopes } from "@polyphony/counterpoint";
import { identityOf } from "./config.ts";

function grantable(subjectId: string): readonly string[] {
  const g = grantableScopes(subjectId, identityOf("staging").ownerSubjectId);
  if (!g.ok) throw new Error("no grantable scopes");
  return g.value;
}

const visitors = grantable("FixtureVisitor".padEnd(43, "A"));
export const PRIVATE_SCOPES: readonly string[] = grantable(identityOf("staging").ownerSubjectId).filter((s) => !visitors.includes(s));
