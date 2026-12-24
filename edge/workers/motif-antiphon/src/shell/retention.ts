// How long Antiphon keeps things (ANT-0007, D-99, D-448), read here in the
// shell: antiphon-core's committed periods and its cutoffs. No period and no
// date arithmetic is written in this Worker.
import { type RetentionCutoffs, retentionCutoffs } from "@polyphony/antiphon";
import periods from "../../../../../crates/antiphon-core/data/retention.json" with { type: "json" };

/** How long Spam is kept, in minutes: the shortest period, so also a sender's own list and the longest duplicate window (D-447). */
export const SPAM_MINUTES = periods.spam_days * 24 * 60;

/** What is due at `now` (seconds). Throws on a clock antiphon-core refuses, so nothing is shown or deleted by a wrong date. */
export function cutoffsAt(now: number): RetentionCutoffs {
  const cutoffs = retentionCutoffs(Math.floor(now / 86_400));
  if (!cutoffs.ok) throw new RangeError("cutoffs");
  return cutoffs.value;
}
