// Every Panel kind Overture can show (OVT-0010), by Counterpoint's name for
// it. A kind that isn't here shows nothing, even if a plan keeps it.
import type { LinkPlace } from "../../chat/places.ts";
import type { PanelKind } from "../page.ts";
import { latestKind } from "./latest.ts";
import { profileKind } from "./profile.ts";
import { readKind } from "./read.ts";

/** `places`: where a link in a Motif's text may go (D-375). `posts`: whether the reading pages are offered, so that a Post has a page to link to (FUG-0010). */
export const panelKinds = (places: readonly LinkPlace[], posts = false): ReadonlyMap<string, PanelKind> =>
  new Map([
    ["fugue.latest", latestKind(places, posts)],
    ["fugue.read", readKind(places)],
    ["tonic.profile", profileKind(places)],
  ]);
