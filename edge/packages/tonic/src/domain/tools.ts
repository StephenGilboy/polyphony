// Tonic's names (TON-0001): the Motif, its one Scope and its Tools: the six
// section Tools and tonic.search (TON-0004).

export const MOTIF = "tonic";
export const SCOPE = "tonic:read";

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
