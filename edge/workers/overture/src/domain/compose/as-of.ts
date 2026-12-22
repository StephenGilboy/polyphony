// How old a stale Copy is, in words (D-384): "As of 14:05 UTC, 3 hours ago."
// Pure. The time is there beside the age because a page, or its Markdown
// twin, may be read long after it was made.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A day in UTC, in words: "12 December 2026". */
export const dayOf = (d: Date): string => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** A month in words: "October 2026". */
export const monthOf = (d: Date): string => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** `madeAt` and `now` in Unix seconds, `madeAt` no later than `now`. The date is given when it isn't today's in UTC, and the year when it isn't this year's. */
export function asOf(madeAt: number, now: number): string {
  const [made, today] = [new Date(madeAt * 1000), new Date(now * 1000)];
  const sameYear = made.getUTCFullYear() === today.getUTCFullYear();
  const sameDay = sameYear && made.getUTCMonth() === today.getUTCMonth() && made.getUTCDate() === today.getUTCDate();
  const date = sameDay ? "" : `${made.getUTCDate()} ${MONTHS[made.getUTCMonth()]}${sameYear ? "" : ` ${made.getUTCFullYear()}`}, `;
  return `As of ${date}${made.toISOString().slice(11, 16)} UTC, ${ago(now - madeAt)}.`;
}

function ago(seconds: number): string {
  if (seconds < 60) return "less than a minute ago";
  const [n, unit] = seconds < 3_600 ? [Math.floor(seconds / 60), "minute"] : seconds < 86_400 ? [Math.floor(seconds / 3_600), "hour"] : [Math.floor(seconds / 86_400), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}
