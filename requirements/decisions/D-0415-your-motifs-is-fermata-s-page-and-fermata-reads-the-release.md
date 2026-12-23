---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-415 Your Motifs is Fermata's page, and Fermata reads the Release file itself [PROPOSED 2026-12-23; written by FER-0020; an exception to D-381; extends D-87]
- **The pages are Fermata's**, under `/oauth/motifs`, in Overture's look, like the Grants page (D-87). The records, the Owner session and the code are all Fermata's, so what the Owner reads and the code they type are on one page made from Fermata's own records. No other Worker supplies a word of it.
- **D-381 still holds for everything a Motif serves.** These pages show no Motif's data, only what Fermata recorded about the Motif.
- **Fermata fetches `release.json` from GitHub itself**, and nothing else of the release. The part that later runs a Motif is told what is approved; it never tells Fermata.
- **How it fetches.** Only `api.github.com`, and one redirect for the file to a host under `githubusercontent.com`, without the token. A bounded size and time. The bytes are judged by Counterpoint (D-406) and stored exactly as they came.
- **A token that can only read.** GitHub allows few requests an hour without one, counted per address, and Workers share addresses. The token is fine-grained: read-only on the contents of the chosen private Motif repositories, and on public ones, which every such token can read. A token of any broader kind is refused. It is optional for a deploy. Without it, or once it has expired, looking up and updates say so, and approved Motifs carry on.
*Why:* the approval is worth as much as the least trusted part that touches it. Drawing the page in Overture would add Overture and Cadence to that list for no gain.
*Alternatives:* the page in Overture through Cadence (two more Workers between the record and the Owner's eyes, and CAD-0014 first); the host Worker fetches and reports (a taken-over host could show one file and run another); a GitHub App (nothing expires, but it brings a private key and an installation to look after, for one reader).
