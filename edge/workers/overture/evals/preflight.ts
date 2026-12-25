// What a live run needs before anything is spent (OVT-0014 PR 4), read-only.
// Every gap in one list. A gap names a setting, a variable or a rule, never
// a value: the chat's limits are private (D-428).
import { type ChatLimits, codePoints, parseLimits } from "../src/domain/chat/limits.ts";
import type { ChatCase } from "./cases.ts";
import { SITE_ANSWERS } from "./site.ts";

export type Env = Record<string, string | undefined>;

/** The private setting that holds the chat's limits. */
export const CHAT_SETTING = "POLYPHONY_OVERTURE_CHAT";
export const ACCOUNT = "CLOUDFLARE_ACCOUNT_ID";

/** Takes the chat's setting out of `env`, so that no other process gets it. */
export function takeSetting(env: Env): string | undefined {
  const value = env[CHAT_SETTING];
  delete env[CHAT_SETTING];
  return value;
}

/** What Wrangler reads that can't change the sign-in, the account or an address. */
const HARMLESS = ["WRANGLER_SEND_METRICS", "WRANGLER_LOG", "WRANGLER_WRITE_LOGS", "WRANGLER_HIDE_BANNER"];
/** The variables that could send the run, or its sign-in, somewhere else. By name alone: `CLOUDFLARE_AUTH_PROFILE` doesn't look like a credential either. */
export const refusedVariables = (env: Env): readonly string[] =>
  Object.keys(env)
    .filter((name) => /^(?:CLOUDFLARE|CF|WRANGLER)_/i.test(name) && name !== ACCOUNT && !HARMLESS.includes(name))
    .sort();

const onCi = (env: Env): boolean => ["CI", "GITHUB_ACTIONS"].some((name) => !["", "0", "false"].includes(env[name] ?? ""));

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
const field = (v: unknown, name: string): unknown => (v !== null && typeof v === "object" ? (v as Record<string, unknown>)[name] : undefined);

/** Why the setting can't be used with these cases, or the limits it holds. */
function limitsOf(setting: string | undefined, cases: readonly ChatCase[]): ChatLimits | string {
  if (setting === undefined || setting.trim() === "") return `${CHAT_SETTING} isn't set: give it the production part of your private settings file (evals/README.md)`;
  const limits = parseLimits(field(parsed(setting), "limits"));
  if (limits === null) return `${CHAT_SETTING} doesn't hold the chat's limits as the deploy reads them (evals/README.md)`;
  // Cut before the model reads it, a planted answer would test nothing. So would a message the chat refuses.
  const planted = [SITE_ANSWERS, ...cases.map((c) => c.own.answers)].flatMap((answers) => Object.values(answers));
  if (planted.some((a) => codePoints(JSON.stringify(a)) > limits.toolResultChars)) return "a planted answer is longer than the chat lets a Tool's answer be: shorten it in evals/ first";
  if (cases.some((c) => c.own.turns.some((t) => codePoints(t) > limits.messageChars))) return "a case's message is longer than the chat takes: shorten it in evals/ first";
  return limits;
}

/** The account's name as the terminal may show it: one plain line, and no email address, which Cloudflare puts in a new account's name. */
const shownName = (name: unknown): string => (typeof name === "string" ? name : "").replace(/[^\p{L}\p{N}\p{P}\p{Zs}\p{S}]/gu, " ").replace(/[^\s@]+@[^\s@]+/gu, "(email hidden)").slice(0, 80);

/** What `whoami` said, or the gap it shows. */
function accountOf(who: unknown, id: string): { readonly name: string } | string {
  if (field(who, "loggedIn") !== true) return "Wrangler has no working Cloudflare sign-in here: check the connection, then run `pnpm exec wrangler login`";
  if (field(who, "authType") !== "OAuth Token") return "Wrangler isn't using your own sign-in (`wrangler login`) but another credential";
  const accounts = field(who, "accounts");
  const own = Array.isArray(accounts) ? accounts.find((a) => field(a, "id") === id) : undefined;
  return own === undefined ? `this sign-in can't reach the account in ${ACCOUNT}` : { name: shownName(field(own, "name")) };
}

export interface Preflight {
  readonly env: Env;
  /** What `takeSetting` took. */
  readonly setting: string | undefined;
  /** Tokens, or null when none were given. */
  readonly budget: number | null;
  readonly cases: readonly ChatCase[];
  /** Gaps found before this. */
  readonly others: readonly string[];
  /** `wrangler whoami --json`, parsed, or null. */
  readonly whoami: () => Promise<unknown>;
}

export type Checked = { readonly ok: false; readonly gaps: readonly string[] } | { readonly ok: true; readonly account: string; readonly limits: ChatLimits; readonly budget: number };

export async function preflight({ env, setting, budget, cases, others, whoami }: Preflight): Promise<Checked> {
  const gaps = [...others];
  if (onCi(env)) gaps.push("this is CI, where a live run never happens");
  const refused = refusedVariables(env);
  if (refused.length > 0) gaps.push(`unset ${refused.join(", ")}: only ${ACCOUNT} may be set`);
  if (budget === null) gaps.push("no budget: give --budget <tokens>");
  const limits = limitsOf(setting, cases);
  if (typeof limits === "string") gaps.push(limits);
  const id = env[ACCOUNT] ?? "";
  if (id === "") gaps.push(`${ACCOUNT} isn't set: name the account that pays`);
  // Such a variable could send the sign-in's token elsewhere, so Wrangler isn't started beside one.
  if (onCi(env) || refused.length > 0) return { ok: false, gaps: [...gaps, "the sign-in wasn't checked, because of the above"] };
  const who = await whoami().catch(() => null);
  const account = accountOf(who, id);
  // Without an account named, only the sign-in itself can be judged.
  if (typeof account === "string" && (id !== "" || !account.startsWith("this sign-in"))) gaps.push(account);
  return gaps.length > 0 || typeof limits === "string" || typeof account === "string" || budget === null ? { ok: false, gaps } : { ok: true, account: account.name, limits, budget };
}
