//! What an Evidence site must be before a Proposal may link to it (D-451,
//! B23). A site the config doesn't name is an agent's words: its name is
//! shown in the Owner's form, and wherever Evidence is once its Lesson is
//! published. So it goes through both nets, and one that is not known yet has
//! a closed shape too, so that its box can name it whole and it can't pass
//! for another in a different script.

use crate::config::RepertoireConfig;
use crate::error::{Problems, RepertoireError, Rule, field, index};
use crate::injection::injection_net;
use crate::lesson::{Evidence, NetInput};
use crate::limits::MAX_NEW_SITE_CHARS;
use crate::shareable::{Terms, marks_as_spaces, shareable_link_with, shareable_name};
use crate::sites::{Site, known_sites, linked_sites};

/// The last labels no new site may have, since no reader could open it and a
/// private machine's name would be published. First IANA's special-use names
/// (read 2026-12-24), then those common on private networks: RFC 6762,
/// Appendix G, and `internal`, which ICANN keeps for that use.
const PRIVATE_ENDINGS: [&str; 14] = [
    "alt",
    "arpa",
    "example",
    "invalid",
    "local",
    "localhost",
    "onion",
    "test",
    "corp",
    "home",
    "internal",
    "intranet",
    "lan",
    "private",
];

/// Whether a Proposal may link to the sites of `evidence`: a known one
/// ([`known_sites`], with `used` those published Lessons link to), whatever
/// its name. A new one's name is at most [`MAX_NEW_SITE_CHARS`] characters,
/// has no label that starts `xn--` and doesn't still start `www.`, and its
/// last label isn't one kept for special use or common on private networks.
/// Each other is `site_shape` at its link's place. [`crate::check_proposal`]
/// runs the nets.
pub fn new_sites_fit(
    config: &RepertoireConfig,
    evidence: &[Evidence],
    used: &[Site],
) -> Result<(), Vec<RepertoireError>> {
    let known = known_sites(config, used);
    let problems: Vec<RepertoireError> = linked_sites(evidence)
        .filter(|(_, site)| !known.contains(site) && !fits(site.as_str()))
        .map(|(position, _)| RepertoireError::new(link_at(position), Rule::SiteShape))
        .collect();
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems)
    }
}

fn fits(name: &str) -> bool {
    let ending = name.rsplit('.').next().unwrap_or_default();
    name.len() <= MAX_NEW_SITE_CHARS
        && !name.starts_with("www.")
        && !name.split('.').any(|label| label.starts_with("xn--"))
        && !PRIVATE_ENDINGS.contains(&ending)
}

/// The nets over each Evidence link: the shareable net's checks for a link
/// over the whole of it, then both nets over the name of its site, alone,
/// unless the config names that site. A name is read as written, for a Tool's
/// name, and with its marks as spaces, for a phrase. Each problem is named at
/// its link, at most one from each net.
pub(crate) fn link_nets(
    p: &mut Problems,
    evidence: &[Evidence],
    config: &RepertoireConfig,
    nets: &NetInput<'_>,
) {
    let terms: Vec<&str> = config.private_terms().iter().map(|t| t.as_str()).collect();
    let terms = Terms::new(&terms);
    let starting: Vec<Site> = config.evidence_hosts().iter().map(Site::of).collect();
    for (i, e) in evidence.iter().enumerate() {
        let Evidence::Link(link) = e else { continue };
        let site = Site::of_link(link);
        let ours = starting.contains(&site);
        let name = site.as_str();
        let instructs = if ours {
            Ok(())
        } else {
            injection_net(name, nets).and_then(|()| injection_net(&marks_as_spaces(name), nets))
        };
        let shares = shareable_link_with(link.as_str(), &terms).and_then(|()| {
            if ours {
                Ok(())
            } else {
                shareable_name(name, &terms)
            }
        });
        for found in [instructs, shares] {
            if let Err(rule) = found {
                p.push(RepertoireError::new(link_at(i + 1), rule));
            }
        }
    }
}

/// The path of the link at `position` among the Evidence, from 1.
fn link_at(position: usize) -> String {
    field(&index("$.evidence", position - 1), "link")
}
