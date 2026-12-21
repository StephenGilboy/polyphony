// Asks Fermata whether Lockdown is on (D-360, FU-728), for PublicChat's
// doors. The answer is whatever Fermata said; no binding, a throw or no
// answer in time is undefined. The caller treats anything but "off" as
// closed.
import { within } from "./within.ts";

export async function askLockdown(env: Readonly<Record<string, unknown>>, timeoutMs: number): Promise<unknown> {
  const fermata = env["FERMATA"] as { lockdownState?: unknown } | null | undefined;
  if (fermata === null || fermata === undefined || typeof fermata.lockdownState !== "function") return undefined;
  // Called as a method on the binding: an RPC stub turns any other property access (such as `.call`) into a remote path.
  const binding = fermata as { lockdownState(): Promise<unknown> };
  try {
    return await within(Promise.resolve().then(() => binding.lockdownState()), timeoutMs, "lockdown");
  } catch {
    return undefined;
  }
}
