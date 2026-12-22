// Tonic's answer about its invented person (OVT-0010), in the shape
// `tonic.profile` gives. test/domain/panel-profile.test.ts checks it against
// Tonic's own code, so it can't drift.
const PROFILE_LINK = { label: "Robin's professional profile", url: "https://profiles.example.com/robin-example" };
const OWN = { kind: "owner", attribution: "Robin Example's own statement" };

export const SAMPLE_PROFILE = {
  profile: {
    name: "Robin Example",
    headline: { text: "Software engineer who builds small, careful web services", sources: [{ kind: "public", link: PROFILE_LINK }, OWN] },
    summary: { text: "Robin Example is an invented person used to test Tonic. Robin writes backend services, cares about accessible pages and likes tidy test suites.", sources: [OWN] },
    region: "Somewhere in Exampleland",
    links: [
      { label: "Robin's code on Example Forge", url: "https://forge.example.org/robin" },
      { label: "Robin's writing", url: "https://blog.example.net/" },
    ],
  },
  version: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  as_of: "2026-11-30",
  about: "The owner's profile.",
  source: "https://code.example.com/example-site",
};
