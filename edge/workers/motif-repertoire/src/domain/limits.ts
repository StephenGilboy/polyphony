// Repertoire's own numbers (D-451): the same for every Owner, so they are code
// and not settings. None is a D-06 limit while only the Owner's client can
// import or open a form; agents' own caps come with REP-0004 and stay in config.

/** The most Proposals open at once, in total: an import that would pass it is refused whole. */
export const MAX_OPEN_PROPOSALS = 200;

/** The most Proposals one import takes. Within the core's own ceiling (MAX_IMPORT_BATCH). */
export const MAX_IMPORT_PROPOSALS = 25;

/** Minutes an approval or widening form stays open: after them its answer is refused. */
export const FORM_OPEN_MINUTES = 15;
