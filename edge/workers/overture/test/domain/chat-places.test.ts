// Where a chat answer may link (OVT-0006, D-375): the places the site config
// already names, derived purely.
import { describe, expect, it } from "vitest";
import { linkPlaces } from "../../src/domain/chat/places.ts";
import { sampleConfig } from "../fixtures/site.ts";

describe("given the site config", () => {
  it("then the site's origin is a whole place, and each absolute https link a path-prefix place without its query or fragment", () => {
    const places = linkPlaces(
      sampleConfig({
        links: [
          { label: "Code", href: "https://code.example/someone?tab=repos#top" },
          { label: "Root", href: "https://root.example" },
        ],
        contactHref: "https://contact.example/me/",
        showcase: { heading: "h", text: "t", facts: [], links: [{ label: "Source", href: "https://code.example/someone/project" }] },
      }),
    );
    expect(places).toEqual([
      { origin: "https://example.com", prefix: null },
      { origin: "https://code.example", prefix: "/someone" },
      { origin: "https://root.example", prefix: "/", exact: true },
      { origin: "https://code.example", prefix: "/someone/project" },
      { origin: "https://contact.example", prefix: "/me" },
    ]);
  });

  it("security: then a link that isn't absolute https without credentials names no place", () => {
    const hrefs = ["/relative", "http://plain.example/x", "mailto:a@b.example", "https://user:pw@creds.example/x", "https://user@creds.example/x", "javascript:alert(1)", "data:text/html,x", "//proto-relative.example/x", "not a url", ""];
    const places = linkPlaces(sampleConfig({ links: hrefs.map((href) => ({ label: "x", href })), showcase: null, contactHref: "https://example.com/contact" }));
    expect(places).toEqual([{ origin: "https://example.com", prefix: null }]);
  });

  it("then duplicates go, and a link on the site's own origin adds nothing to it", () => {
    const places = linkPlaces(
      sampleConfig({
        links: [
          { label: "a", href: "https://code.example/x" },
          { label: "b", href: "https://code.example/x#again" },
          { label: "c", href: "https://example.com/blog" },
        ],
        showcase: null,
        contactHref: "https://example.com/contact",
      }),
    );
    expect(places).toEqual([
      { origin: "https://example.com", prefix: null },
      { origin: "https://code.example", prefix: "/x" },
    ]);
  });

  it("security: then a link to a foreign origin's root is that one page, never the whole origin, and a trailing slash is dropped (FU-784)", () => {
    const places = linkPlaces(
      sampleConfig({
        links: [
          { label: "Root", href: "https://root.example/" },
          { label: "Slash", href: "https://code.example/someone/" },
          { label: "Bare", href: "https://code.example/someone" },
        ],
        showcase: null,
        contactHref: "https://example.com/contact",
      }),
    );
    expect(places).toEqual([
      { origin: "https://example.com", prefix: null },
      { origin: "https://root.example", prefix: "/", exact: true },
      { origin: "https://code.example", prefix: "/someone" },
    ]);
  });

  it("security: then a foreign link whose path is only slashes is that origin's root page, never the whole origin (FU-784)", () => {
    for (const href of ["https://root.example//", "https://root.example///"]) {
      const places = linkPlaces(sampleConfig({ links: [{ label: "Root", href }], showcase: null, contactHref: "https://example.com/contact" }));
      expect(places).toEqual([
        { origin: "https://example.com", prefix: null },
        { origin: "https://root.example", prefix: "/", exact: true },
      ]);
    }
  });
});
