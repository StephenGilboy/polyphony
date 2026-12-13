// Tonic's names (TON-0001): the Motif, its Scopes and its Tools: the six
// section Tools and tonic.search (TON-0004) under tonic:read, and the
// Owner's Tools under tonic:write (TON-0007).

export const MOTIF = "tonic";
export const SCOPE = "tonic:read";
/** The Owner's Scope: Private, a write (D-351). */
export const WRITE_SCOPE = "tonic:write";

export const TONIC_TOOLS = [
  "tonic.profile",
  "tonic.work_history",
  "tonic.skills",
  "tonic.projects",
  "tonic.review_findings",
  "tonic.contact",
  "tonic.search",
] as const;
export type TonicTool = (typeof TONIC_TOOLS)[number];

/** The Owner's Tools (TON-0007): never served under tonic:read. */
export const OWNER_TOOLS = [
  "tonic.draft_profile",
  "tonic.show_draft",
  "tonic.profile_versions",
  "tonic.publish_profile",
  "tonic.rollback_profile",
  "tonic.withdraw_version",
] as const;
export type OwnerTool = (typeof OWNER_TOOLS)[number];

export function isOwnerTool(tool: unknown): tool is OwnerTool {
  return typeof tool === "string" && (OWNER_TOOLS as readonly string[]).includes(tool);
}
