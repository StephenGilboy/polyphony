// NVDA's stream listener (ACC-0003, plan Approach 4): a listen-only second
// client on the local relay that Guidepup's NVDA build runs on
// 127.0.0.1:6837. It writes only its join and protocol messages, then keeps
// every speak message as one phrase (string parts joined with ", "). The
// relay's certificate is the one Guidepup's NVDA install ships; it is pinned
// as the only CA, and the host name is not checked because the relay is
// always this machine.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import type { Heard } from "../stream.ts";

export const RELAY_PORT = 6837;
export const RELAY_CHANNEL = "guidepup";
const JOIN_TIMEOUT_MS = 15_000;

/** Newline-framed relay messages: whole lines out, a partial line kept for the next chunk. */
export class RelayLines {
  #rest = "";

  push(chunk: string): string[] {
    const lines = (this.#rest + chunk).split("\n");
    this.#rest = lines.pop() ?? "";
    return lines.filter((l) => l.trim() !== "");
  }
}

export interface NvdaListener {
  /** Phrases heard since the listener started or was last cleared. */
  readonly heard: readonly Heard[];
  /** Drops what was heard so far (the baseline before Enter). */
  clear(): void;
  stop(): void;
  /** The relay closed the connection after the join, before stop(): what was heard is incomplete. */
  readonly closedEarly: boolean;
}

export interface ListenOptions {
  readonly connect?: () => Socket;
  readonly now?: () => number;
}

function relayCa(): Buffer {
  const require = createRequire(import.meta.url);
  const { getGuidepupNVDAInstallationPath } = require("@guidepup/guidepup/lib/windows/NVDA/getGuidepupNVDAInstallationPath.js") as { getGuidepupNVDAInstallationPath: () => string | null };
  const exe = getGuidepupNVDAInstallationPath();
  if (!exe) throw new Error("Guidepup's NVDA is not installed");
  return readFileSync(join(dirname(exe), "userConfig", "remoteAccess", "localRelay", "NvdaRemoteRelay.pem"));
}

const defaultConnect = (): Socket => tlsConnect(RELAY_PORT, "127.0.0.1", { ca: [relayCa()], checkServerIdentity: () => undefined });

function phraseOf(sequence: unknown): string {
  if (!Array.isArray(sequence)) return "";
  return sequence
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.trim().replace(/\s\s+/g, " "))
    .filter((s) => s !== "")
    .join(", ");
}

/** Joins the relay as a listener; resolves once the relay says the channel is joined. */
export function listenNvda(opts: ListenOptions = {}): Promise<NvdaListener> {
  const now = opts.now ?? (() => performance.now());
  const t0 = now();
  let heard: Heard[] = [];
  const lines = new RelayLines();
  const sock = (opts.connect ?? defaultConnect)();
  let joined = false;
  let stopped = false;
  let closedEarly = false;
  const listener: NvdaListener = {
    get heard() {
      return heard;
    },
    clear: () => {
      heard = [];
    },
    stop: () => {
      stopped = true;
      sock.destroy();
    },
    get closedEarly() {
      return closedEarly;
    },
  };
  sock.on("close", () => {
    if (joined && !stopped) closedEarly = true;
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sock.destroy();
      reject(new Error(`the NVDA relay did not answer the join within ${JOIN_TIMEOUT_MS} ms`));
    }, JOIN_TIMEOUT_MS);
    sock.setEncoding("utf8");
    sock.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    sock.on("data", (chunk: string) => {
      for (const line of lines.push(chunk)) {
        let m: unknown;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof m !== "object" || m === null) continue;
        const msg = m as { type?: unknown; sequence?: unknown };
        if (msg.type === "speak") {
          const text = phraseOf(msg.sequence);
          if (text) heard.push({ at: Math.round(now() - t0), text });
        } else if (msg.type === "channel_joined") {
          joined = true;
          clearTimeout(timer);
          resolve(listener);
        }
      }
    });
    sock.write(`${JSON.stringify({ type: "join", connection_type: "master", channel: RELAY_CHANNEL })}\n`);
    sock.write(`${JSON.stringify({ type: "protocol_version", version: 2 })}\n`);
  });
}
