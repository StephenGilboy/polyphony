// Giving notice of a call that can change the public blog (FER-0027, D-467).
// Fermata stores the notice before Fugue is called and is told afterwards
// how the call ended. One promise covers all of it and goes to waitUntil
// before anything is sent, so a client that hangs up leaves no notice open
// that could have been settled. One whose end nobody could tell stays open,
// and Fermata mails it as "may have".
import type { NoticeEnd } from "../domain/owner_notice.ts";
import { AUTHORITY_TIMEOUT_MS } from "../domain/limits.ts";
import type { TokenAuthority } from "./authority.ts";
import type { WaitUntil } from "./mcp.ts";
import { within } from "./within.ts";

/** What a door gives notice with: whose connection it is, and who keeps the notices. */
export type NoticeWith = {
  readonly grant: string;
  readonly keeper: Pick<TokenAuthority, "openNotice" | "settleNotice">;
  /** How long to wait for Fermata each time (tests shorten it); AUTHORITY_TIMEOUT_MS otherwise. */
  readonly waitMs?: number | undefined;
  /** Told when Fermata didn't take a notice's end, so the log has a line. */
  readonly unsettled: () => void;
};

export type GivenNotice = {
  /** Whether the notice was stored in time. On false the call isn't made. */
  readonly stored: Promise<boolean>;
  /** Says how the call ended, once; null when it isn't known. */
  readonly ended: (end: NoticeEnd | null) => void;
};

/** 128 random bits, as Fermata takes a notice's id. */
function newId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function giveNotice(execution: WaitUntil, n: NoticeWith, tool: string, slug: string | null): GivenNotice {
  const id = newId();
  const waitMs = n.waitMs ?? AUTHORITY_TIMEOUT_MS;
  let ended: GivenNotice["ended"] = () => undefined;
  const told = new Promise<NoticeEnd | null>((resolve) => (ended = resolve));
  let send: (opening: Promise<boolean>) => void = () => undefined;
  const opening = new Promise<boolean>((resolve) => (send = resolve));
  const settled = async () => {
    const end = await told;
    // Not before the opening itself is over, however long Cadence waited for
    // it: a row stored after its settle would stay open for a false mail.
    await opening;
    if (end === null) return;
    const taken = await within(n.keeper.settleNotice(id, end), waitMs, "owner notice").catch(() => false);
    if (!taken) n.unsettled();
  };
  execution.waitUntil(settled().catch(() => undefined));
  send(
    Promise.resolve()
      .then(async () => (await n.keeper.openNotice(id, n.grant, tool, slug)) === true)
      .catch(() => false),
  );
  return { stored: within(opening, waitMs, "owner notice").catch(() => false), ended };
}
