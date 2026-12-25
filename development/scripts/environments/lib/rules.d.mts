// Types for rules.mjs, for the TypeScript tests that import it (CAD-0002).
import type { Hosts } from "../../../../edge/packages/testkit/src/environments.ts";
import type { AccessFacts } from "./guard.d.mts";

export type Finding = { path: string; rule: string; message: string };
export const VAR_PLACEHOLDERS: Readonly<Record<string, readonly string[]>>;
export const UNFILLED_LIMIT: Readonly<{ limit: 1; period: 60 }>;
export const RATELIMIT_FILLS: Readonly<Record<string, { readonly placeholder: string; readonly envs: readonly string[] }>>;
export function ratelimitFill(component: string, name: string, env: string): { readonly placeholder: string; readonly envs: readonly string[] } | undefined;
export const ACCESS_TEAM_RE: RegExp;
export const ACCESS_AUD_RE: RegExp;
export const STORAGE_ID_RE: { readonly d1: RegExp; readonly kv: RegExp };
export function idPlaceholder(component: string, kind: "d1" | "kv", env: string): string;
export function lifetimesProblem(raw: string | undefined): string | null;
export const ACCESS_CLIENT_ID_RE: RegExp;
/** stagingOnly: the components staging-only.json keeps off production; a binding to one may be left out there (REP-0007). */
export function checkWorker(component: string, config: unknown, stagingOnly?: readonly string[]): { findings: Finding[]; refs: unknown[]; namespaces: unknown[] };
export function checkAll(workers: { file: string; component: string; config: unknown }[], stagingOnly?: readonly string[]): (Finding & { file: string })[];
export function deployConfigFor(
  component: string,
  env: string,
  config: unknown,
  hosts: Hosts,
  facts?: {
    access?: AccessFacts | undefined;
    ownerSubjectId?: string | undefined;
    lifetimes?: string | undefined;
    signInLimits?: string | undefined;
    grantLimit?: string | undefined;
    pageLimit?: string | undefined;
    healthPolicy?: string | undefined;
    oauthLimit?: string | undefined;
    tonicFrame?: string | undefined;
    serverName?: string | undefined;
    siteName?: string | undefined;
    turnstileSitekey?: string | undefined;
    storage?: { d1?: Record<string, string>; kv?: Record<string, string> } | undefined;
    backupRecipients?: string | undefined;
    backupVerifyingKeys?: string | undefined;
    commit?: string | undefined;
  },
): { ok: true; value: Record<string, unknown> } | { ok: false; reason: string };
