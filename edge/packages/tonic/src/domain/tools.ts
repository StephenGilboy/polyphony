// Tonic's names (TON-0001): the Motif, its one Scope and its six Tools.

export const MOTIF = "tonic";
export const SCOPE = "tonic:read";

export const TONIC_TOOLS = [
  "tonic.profile",
  "tonic.work_history",
  "tonic.skills",
  "tonic.projects",
  "tonic.review_findings",
  "tonic.contact",
] as const;
export type TonicTool = (typeof TONIC_TOOLS)[number];
