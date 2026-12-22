// A backup set's id is the UTC time it was asked for, so ids sort by age and
// none can be made up without saying when.
import { BackupError } from "./error.ts";

const SET_ID = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/;
const NAME = /^[a-z][a-z0-9-]{0,31}$/;
/** How far a set id may be from the Worker's own clock. */
export const SET_CLOCK_SECONDS = 600;

export function setIdAt(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z").replaceAll(/[-:]/g, "");
}

/** The time a set id names, in Unix seconds, or null when it is no set id. */
export function setTime(id: string): number | null {
  const m = SET_ID.exec(id);
  if (m === null) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  return Number.isNaN(ms) || setIdAt(ms / 1000) !== id ? null : ms / 1000;
}

/** Whether a Worker whose clock says `now` makes a copy for this set: nobody can order one for another day. */
export function acceptsSet(id: string, now: number): boolean {
  const at = setTime(id);
  return at !== null && Math.abs(at - now) <= SET_CLOCK_SECONDS;
}

function name(value: string): string {
  if (!NAME.test(value)) throw new BackupError("a component or store name is malformed");
  return value;
}

export function partPath(set: string, component: string, order: number, store: string): string {
  if (setTime(set) === null) throw new BackupError("the set id is malformed");
  return `sets/${set}/${name(component)}/${order}-${name(store)}.age`;
}

export function indexPath(set: string, component: string): string {
  if (setTime(set) === null) throw new BackupError("the set id is malformed");
  return `sets/${set}/${name(component)}/index.json`;
}
