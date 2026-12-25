// Types for guard.mjs, for the TypeScript tests that import it (CAD-0002).
import type { Hosts } from "../../../../edge/packages/testkit/src/environments.ts";

export type AccessFacts = { readonly teamDomain: string; readonly aud: string; readonly ciClientId?: string };
export const PROVISIONING_OFF: readonly string[];
export const ACCESS_VARS: { readonly teamDomain: string; readonly aud: string; readonly ciClientId: string };
export function generatedConfigPath(workerDir: string, env: string): string;
export function accessFactsFrom(
  processEnv: Record<string, string | undefined>,
): { ok: true; value: AccessFacts | undefined } | { ok: false; reason: string };
export type StorageFacts = { readonly d1: Readonly<Record<string, string>>; readonly kv: Readonly<Record<string, string>> };
export const STORAGE_IDS_VAR: string;
export const LIFETIMES_VAR: string;
export function storageFactsFrom(
  processEnv: Record<string, string | undefined>,
): { ok: true; value: StorageFacts | undefined } | { ok: false; reason: string };
export function planWranglerCall(
  argv: readonly string[],
  processEnv: Record<string, string | undefined>,
  facts: { workerDir: string },
):
  | {
      ok: true;
      env: "staging" | "production";
      args: string[];
      configPath: string;
      command: string;
      holds: "upload" | "secrets" | undefined;
      hosts: Hosts;
      access: AccessFacts | undefined;
      ownerSubjectId: string;
      lifetimes: string | undefined;
      signInLimits: string | undefined;
      grantLimit: string | undefined;
      pageLimit: string | undefined;
      healthPolicy: string | undefined;
      oauthLimit: string | undefined;
      tonicFrame: string | undefined;
      serverName: string | undefined;
      siteName: string | undefined;
      turnstileSitekey: string | undefined;
      licenceRequestPointer: string;
      fugueConfig: string | undefined;
      storage: StorageFacts | undefined;
      backupRecipients: string | undefined;
      backupVerifyingKeys: string | undefined;
      commit: string | undefined;
    }
  | { ok: false; reason: string };
