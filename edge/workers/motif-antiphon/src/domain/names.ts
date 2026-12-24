// The Owner's Tools by name, and the closed sets their arguments take
// (ANT-0006). It imports nothing: Cadence's tests read the manifest from its
// source, without Antiphon's own packages.
export const TOOL_INBOX = "antiphon.inbox";
export const TOOL_MESSAGE = "antiphon.message";
export const TOOL_SENDERS = "antiphon.senders";
export const TOOL_VOCABULARY = "antiphon.vocabulary";
export const TOOL_VOCABULARY_SET = "antiphon.vocabulary_set";

/** Every Priority, lowest first: its place is the rank SQL sorts by (migrations/0003_inbox.sql). */
export const PRIORITIES = ["spam", "low", "normal", "high", "urgent"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const STATES = ["received", "read", "handled"] as const;
export type State = (typeof STATES)[number];
