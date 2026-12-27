// workerd on this machine, for the restore drill
// (development/scripts/backup/drill/site.mjs). It is here, and not in the
// drill, because an npm package resolves only from the package that pins it.
import miniflare from "miniflare";

export const { Miniflare, Response, convertV4MiniflareOptions } = miniflare;
