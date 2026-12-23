// What Cadence's PublicChat answers (OVT-0003), read for the chat turn
// (OVT-0005 PR 4). Pure. PublicChat answers JSON text: status() is
// {"open": true|false}, listTools() is {"tools": [...]} or {"error": ...}.
// Anything else is read as the safe answer: closed, or no list at all.
import type { McpTool } from "./loop.ts";

/** Whether PublicChat's status() answer opens the chat: only exactly {"open": true}. */
export function openOf(statusJson: unknown): boolean {
  if (typeof statusJson !== "string") return false;
  try {
    const o = JSON.parse(statusJson) as unknown;
    return o !== null && typeof o === "object" && (o as Record<string, unknown>)["open"] === true;
  } catch {
    return false;
  }
}

const NAME = /^[A-Za-z0-9_.-]{1,128}$/;

function toolOf(v: unknown): McpTool | null {
  if (v === null || typeof v !== "object") return null;
  const t = v as Record<string, unknown>;
  const schema = t["inputSchema"];
  if (typeof t["name"] !== "string" || !NAME.test(t["name"]) || schema === null || typeof schema !== "object" || Array.isArray(schema)) return null;
  const description = typeof t["description"] === "string" ? t["description"] : undefined;
  return { name: t["name"], ...(description === undefined ? {} : { description }), inputSchema: schema as Record<string, unknown> };
}

/** The Tools a listTools() answer lists, or null when it isn't a list (PublicChat refused, or answered something else). A malformed entry makes the whole answer null. */
export function toolsOf(listJson: unknown): McpTool[] | null {
  if (typeof listJson !== "string") return null;
  let o: unknown;
  try {
    o = JSON.parse(listJson);
  } catch {
    return null;
  }
  if (o === null || typeof o !== "object" || !Array.isArray((o as Record<string, unknown>)["tools"])) return null;
  const out: McpTool[] = [];
  for (const v of (o as { tools: unknown[] }).tools) {
    const t = toolOf(v);
    if (t === null) return null;
    out.push(t);
  }
  return out;
}

/** The text a turn answers when nothing is published (the plan's empty state); no model is called. */
export function emptyStateText(connect: string): string {
  return `Nothing is published here yet. Check back soon, or connect your own agent${connect}.`;
}

/** What a turn says when the model answered without looking anything up, twice: the chat never passes on what a model says from nowhere (FU-828). */
export function unlookedText(ownerName: string, connect: string): string {
  return `I couldn't look that up, so I won't guess. Try asking about ${ownerName}'s work, projects or skills, or connect your own agent${connect}.`;
}
