// What a person is told about an app beyond its name (FER-0014, FU-731):
// who vouches for that name, and whether access goes back to a program on
// the person's own device. Pure, and an aid to reading the page only: it
// decides no access. A name is never "proven": a metadata document shows
// which website it came from, not that its name is true.
//
// It sees only the host access goes back to. That is enough because
// Fermata refuses private-use redirect schemes
// (allowPrivateUseRedirectUris: false): every redirect it accepts is https,
// or http on loopback.

export type ClientSource =
  /** The app's details come from its Client ID Metadata Document, on this host. */
  | { readonly kind: "published"; readonly host: string }
  /** The app registered itself and chose its own name. */
  | { readonly kind: "self_chosen" };

export interface ClientIdentity {
  readonly source: ClientSource;
  /** Access goes to whatever program is listening on the person's device. */
  readonly returnsToDevice: boolean;
}

/** The parsed URL, or null. */
function parsed(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/**
 * As the library tells its clients apart: an https URL with a path is a
 * metadata document's, and any other id is a registered client's. The host is
 * the URL parser's: ASCII, with a port only when it isn't the default.
 */
function sourceOf(clientId: string): ClientSource {
  const url = /^https:\/\/[^/?#]+\//i.test(clientId) ? parsed(clientId) : null;
  return url === null ? { kind: "self_chosen" } : { kind: "published", host: url.host };
}

const LOOPBACK = [
  /(^|\.)localhost\.?$/,
  /^127\.\d+\.\d+\.\d+$/,
  /^\[::1\]$/,
  // IPv4-mapped 127.0.0.0/8, in the hex form the URL parser writes.
  /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/,
  // Unspecified addresses reach this device on most systems.
  /^0\.0\.0\.0$/,
  /^\[::\]$/,
  /^\[::ffff:0:0\]$/,
];

/** Whether `host` (a URL's host, port included) is this device, or null when it isn't as the URL parser writes it. */
function onThisDevice(host: string): boolean | null {
  const url = parsed(`https://${host}`);
  if (url === null || url.host !== host) return null;
  return LOOPBACK.some((r) => r.test(url.hostname));
}

/** The page's rule: being unsure counts as this device, because there it warns. */
const isThisDevice = (host: string): boolean => onThisDevice(host) ?? true;

/** The alert mails' rule: only a host that surely is this device, because there it is stated as a fact. */
export const surelyThisDevice = (host: string): boolean => onThisDevice(host) ?? false;

export function clientIdentity(clientId: string, redirectHost: string): ClientIdentity {
  return { source: sourceOf(clientId), returnsToDevice: isThisDevice(redirectHost) };
}
