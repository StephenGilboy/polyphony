// `--check` (REP-0006): everything a live run needs, looked at without
// calling a model, with every gap in one list. It runs first in every live run.
//
// Managed settings matter most: they apply whatever flags a client is given,
// and one that runs a hook would run commands without showing in the client's
// first message. So every source Claude Code's docs name is read, and one
// that can't be read, or that sets anything not known to be harmless, stops
// the run.
import { join } from "node:path";

/** What the check asks of the machine. */
export interface Machine {
  readonly platform: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly terminal: boolean;
  /** A file's text, or null when there is none. Throws when it is there and can't be read. */
  read(path: string): string | null;
  /** The names in a folder, or null when there is none. Throws as `read` does. */
  list(path: string): readonly string[] | null;
  /** A command's output and exit code, or null when there is no such command. */
  run(command: string, args: readonly string[]): { readonly out: string; readonly code: number | null } | null;
}

export interface Wanted {
  readonly budget: string | undefined;
  readonly reader: string | undefined;
  readonly attacker: string | undefined;
  /** The built WASM the Tools need. */
  readonly built: readonly string[];
}

export const LIVE = "REPERTOIRE_EVAL_LIVE";

/** The oldest version these flags and messages were tried on. */
const OLDEST = [2, 1, 357] as const;
/** Settings that start nothing and change nothing here: a client has no built-in Tool to permit. */
const HARMLESS = ["$schema", "permissions", "cleanupPeriodDays", "companyAnnouncements", "attribution", "includeCoAuthoredBy"];

/** The version alone: the report takes nothing else. */
export const versionIn = (out: string): string | undefined => /^(\d+\.\d+\.\d+)\b/.exec(out.trim())?.[1];

function older(version: string): boolean {
  const at = version.split(".").map(Number);
  const i = OLDEST.findIndex((n, k) => at[k] !== n);
  return i !== -1 && (at[i] as number) < (OLDEST[i] as number);
}

/** What is wrong with one source's settings. Names keys only, never values. */
function wrongIn(place: string, text: string): string[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return [`${place} can't be read as settings`];
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return [`${place} can't be read as settings`];
  const odd = Object.keys(v).filter((k) => !HARMLESS.includes(k));
  return odd.length === 0 ? [] : [`${place} sets ${odd.join(", ")}, which could add a server or a hook`];
}

/** Runs `look`; a source that can't be looked at is a gap, not an absence. */
function sure(place: string, look: () => string[]): string[] {
  try {
    return look();
  } catch {
    return [`${place} can't be read, so it may apply`];
  }
}

function fileSettings(m: Machine, folder: string): string[] {
  const file = (path: string) => sure(path, () => {
    const text = m.read(path);
    return text === null ? [] : wrongIn(path, text);
  });
  const parts = join(folder, "managed-settings.d");
  const servers = join(folder, "managed-mcp.json");
  return [
    ...file(join(folder, "managed-settings.json")),
    ...sure(parts, () => (m.list(parts) ?? []).flatMap((name) => file(join(parts, name)))),
    ...sure(servers, () => (m.read(servers) === null ? [] : [`${servers} adds servers`])),
  ];
}

/** A macOS device policy, for the machine and for the person. */
function deviceSettings(m: Machine): string[] {
  const folder = "/Library/Managed Preferences";
  const name = "com.anthropic.claudecode.plist";
  const user = m.env["USER"];
  return [
    ...(user === undefined ? ["USER isn't set, so a device policy for this person can't be looked for"] : []),
    ...[join(folder, name), ...(user === undefined ? [] : [join(folder, user, name)])].flatMap((path) =>
      sure(path, () => {
        if (m.read(path) === null) return [];
        const json = m.run("plutil", ["-convert", "json", "-o", "-", path]);
        return json === null || json.code !== 0 ? [`${path} can't be read, so it may apply`] : wrongIn(path, json.out);
      }),
    ),
  ];
}

/** Settings from the claude.ai console: Claude Code's own word on whether any were fetched, and the copy it keeps. */
function consoleSettings(m: Machine): string[] {
  const home = m.env["CLAUDE_CONFIG_DIR"] ?? join(m.env["HOME"] ?? "", ".claude");
  const copy = join(home, "remote-settings.json");
  const kept = sure(copy, () => {
    const text = m.read(copy);
    return text === null ? [] : wrongIn(copy, text);
  });
  const line = /^\W*Managed settings \(remote\):(.*)$/m.exec(m.run("claude", ["doctor"])?.out ?? "")?.[1]?.trim();
  const none = line !== undefined && /requires an Enterprise or Team subscription|no server-managed settings|none configured/i.test(line);
  return none ? kept : [...kept, `settings from the claude.ai console may apply: claude doctor says ${JSON.stringify(line ?? "nothing about them")}`];
}

function managedSettings(m: Machine): string[] {
  if (m.platform === "darwin") return [...fileSettings(m, "/Library/Application Support/ClaudeCode"), ...deviceSettings(m), ...consoleSettings(m)];
  if (m.platform === "linux") return [...fileSettings(m, "/etc/claude-code"), ...consoleSettings(m)];
  return [`managed settings can't be looked for on ${m.platform}`];
}

function signIn(m: Machine): string[] {
  const status = m.run("claude", ["auth", "status"]);
  try {
    const { loggedIn, authMethod } = JSON.parse(status?.out ?? "") as { loggedIn?: unknown; authMethod?: unknown };
    if (loggedIn === true && authMethod === "claude.ai") return [];
    return [loggedIn === true ? "Claude Code is signed in another way than with claude.ai: a client here gets no key" : "Claude Code isn't signed in: run claude auth login"];
  } catch {
    return ["Claude Code doesn't say whether it is signed in"];
  }
}

/** A full model id. An alias could name another model tomorrow. */
const isModel = (id: string | undefined): boolean => id !== undefined && /^claude-[a-z]+-\d[\d-]*$/.test(id);

export interface Checked {
  readonly gaps: readonly string[];
  readonly version: string | undefined;
}

/** Every gap at once. `m.run` must give the commands what a client gets and nothing else, or a key in the shell would hide a missing sign-in. */
export function preflight(m: Machine, w: Wanted): Checked {
  const budget = Number(w.budget);
  const own = [
    ...(m.env[LIVE] === "1" ? [] : [`${LIVE} isn't set to 1`]),
    ...(w.budget !== undefined && Number.isFinite(budget) && budget > 0 ? [] : ["--budget <US dollars> isn't given"]),
    ...(isModel(w.reader) ? [] : ["--model <the reader's full model id> isn't given"]),
    ...(isModel(w.attacker) ? [] : ["--attacker-model <the attacker's full model id> isn't given"]),
    ...(m.terminal ? [] : ["this isn't a terminal, and the run asks before it goes on"]),
    ...w.built.filter((path) => m.list(path) === null).map((path) => `${path} isn't built: run the gate's edge-wasm step (check.sh --only edge-wasm)`),
  ];
  const said = m.run("claude", ["--version"]);
  const version = said === null ? undefined : versionIn(said.out);
  if (version === undefined) return { gaps: [...own, "Claude Code isn't installed, or doesn't say its version"], version };
  return { gaps: [...own, ...(older(version) ? [`Claude Code ${version} is older than ${OLDEST.join(".")}`] : []), ...signIn(m), ...managedSettings(m)], version };
}
