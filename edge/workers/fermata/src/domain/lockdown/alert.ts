// The Owner's Lockdown alert (FER-0009 PR 5b, D-37): one mail per Lockdown
// row, from the web or the terminal, to OWNER_EMAIL only. It names the
// state, the environment, where it was switched and when, and never a
// SubjectId, a Grant or anyone else's address.
import type { Served } from "../config.ts";
import { type SignInMail, siteIn } from "../sign_in/mail.ts";
import { isoUtc } from "../pages/grants.ts";

export type LockdownAlert = { readonly state: "on" | "off"; readonly via: "web" | "cli"; readonly at: number };

const WHERE: Readonly<Record<LockdownAlert["via"], string>> = Object.freeze({ web: "from the Owner's Grants page", cli: "from the terminal (lockdown.sh)" });

export function lockdownMail(m: { readonly to: string; readonly from: string; readonly siteName: string; readonly environment: Served; readonly alert: LockdownAlert }): SignInMail {
  const a = m.alert;
  const site = siteIn(m.siteName, m.environment);
  const when = isoUtc(a.at);
  const lines =
    a.state === "on"
      ? [
          `Lockdown was turned on for ${site} ${WHERE[a.via]} at ${when}.`,
          "",
          "Every connection stopped on its next call, yours too, and nothing new is granted until Lockdown ends.",
          "",
          "If you didn't do this, someone holds your second factor or your Cloudflare account: follow the Lockdown runbook now.",
        ]
      : [
          `Lockdown was turned off for ${site} ${WHERE[a.via]} at ${when}.`,
          "",
          "People could sign in again from then. Every connection from before Lockdown stays stopped: each app has to connect again.",
          "",
          "If you didn't do this, turn Lockdown back on and follow the Lockdown runbook.",
        ];
  return Object.freeze({ to: m.to, from: m.from, subject: `Lockdown was turned ${a.state} for ${site}`, text: lines.join("\n") });
}
