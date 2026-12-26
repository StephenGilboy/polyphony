//! What a Motif reaches beyond its Tools: storage, timers, the addresses it
//! may call and the sites it may link to.
//!
//! An address is never normalised. One that passes has a single reading, so
//! the text the Owner approves is the prefix that is enforced.

use schemars::JsonSchema;
use serde::Serialize;

use super::ReleaseRefusal;
use super::json::Json;
use super::reader::Spot;
use crate::error::CounterpointError;
use crate::ids::is_name;

/// The most timers a Release may list.
pub const MAX_RELEASE_TIMERS: usize = 8;

/// The most addresses a Release may list.
pub const MAX_RELEASE_ADDRESSES: usize = 32;

/// The most sites a Release may list to link to.
pub const MAX_RELEASE_LINKS: usize = 32;

/// The most characters in one address.
pub const MAX_ADDRESS_CHARS: usize = 512;

/// The longest a timer may wait between two runs, in hours: a week.
pub const MAX_TIMER_HOURS: u8 = 168;

/// The most characters in a host name, and in one of its labels (RFC 1035).
const MAX_HOST_CHARS: usize = 253;
const MAX_LABEL_CHARS: usize = 63;

/// The last labels no public host has: IANA's special-use names, and those
/// common on private networks. ICANN keeps `corp`, `home` and `mail` out of
/// the public DNS for that reason (resolution 2018.02.04.12), and
/// `localhost.localdomain` is a common name for a machine itself.
/// `PRIVATE_ENDINGS` in `repertoire-core`'s `site_rules.rs` has the sources of
/// the others, and `example`, which made-up Motifs need here. FU-1042 makes
/// the two one list.
const PRIVATE_ENDINGS: &[&str] = &[
    "alt",
    "arpa",
    "corp",
    "home",
    "internal",
    "intranet",
    "invalid",
    "lan",
    "local",
    "localdomain",
    "localhost",
    "mail",
    "onion",
    "private",
    "test",
];

/// Storage a Motif may ask for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum ReleaseStorage {
    /// A database of its own.
    Database,
}

/// One timer: a name, and how often it runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ReleaseTimer {
    /// Its name, in a Motif id's characters and length.
    pub(crate) name: String,
    /// The hours between two runs, 1 to 168.
    pub(crate) every_hours: u8,
}

impl ReleaseTimer {
    /// Its name, in a Motif id's characters and length.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The hours between two runs, 1 to [`MAX_TIMER_HOURS`].
    pub fn every_hours(&self) -> u8 {
        self.every_hours
    }
}

/// A site's host: a public name, in lower-case ASCII.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
pub struct ReleaseHost(String);

impl ReleaseHost {
    /// The host as text.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// An address a Motif may call: `<host>/` or `<host>/<path>/`, always over
/// https. It covers everything that starts with it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
pub struct ReleaseAddress(String);

impl ReleaseAddress {
    /// The address as the author wrote it.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Its host.
    pub fn host(&self) -> &str {
        self.0.split('/').next().unwrap_or_default()
    }
}

pub(super) fn read_storage(
    (value, at): (&Json, Spot),
) -> Result<Vec<ReleaseStorage>, CounterpointError> {
    let one = |item: &Json, at: &Spot| match item {
        Json::Text(storage) if storage == "database" => Ok(ReleaseStorage::Database),
        _ => Err(at.refuse(ReleaseRefusal::NotAStorage)),
    };
    // Every kind once at most, so its order bounds the list.
    at.ascending(value, usize::MAX, one, |storage| *storage)
}

pub(super) fn read_timers(
    (value, at): (&Json, Spot),
) -> Result<Vec<ReleaseTimer>, CounterpointError> {
    at.ascending(value, MAX_RELEASE_TIMERS, read_timer, |timer| {
        timer.name.clone()
    })
}

fn read_timer(value: &Json, at: &Spot) -> Result<ReleaseTimer, CounterpointError> {
    let timer = at.object(value, &["name", "every_hours"], &[])?;
    let (name, at) = timer.required("name")?;
    let name = at.text(name)?;
    if !is_name(name) {
        return Err(at.refuse(ReleaseRefusal::NotATimerName));
    }
    let (hours, at) = timer.required("every_hours")?;
    let hours = match hours {
        Json::Number(n) => n.as_u64().and_then(|n| u8::try_from(n).ok()),
        _ => None,
    };
    match hours {
        Some(every_hours @ 1..=MAX_TIMER_HOURS) => Ok(ReleaseTimer {
            name: name.to_owned(),
            every_hours,
        }),
        _ => Err(at.refuse(ReleaseRefusal::NotHours)),
    }
}

pub(super) fn read_addresses(
    (value, at): (&Json, Spot),
) -> Result<Vec<ReleaseAddress>, CounterpointError> {
    at.ascending(value, MAX_RELEASE_ADDRESSES, read_address, Clone::clone)
}

fn read_address(value: &Json, at: &Spot) -> Result<ReleaseAddress, CounterpointError> {
    let text = at.text(value)?;
    check_address(text).map_err(|why| at.refuse(why))?;
    Ok(ReleaseAddress(text.to_owned()))
}

pub(super) fn read_links(
    (value, at): (&Json, Spot),
) -> Result<Vec<ReleaseHost>, CounterpointError> {
    at.ascending(value, MAX_RELEASE_LINKS, read_link, Clone::clone)
}

fn read_link(value: &Json, at: &Spot) -> Result<ReleaseHost, CounterpointError> {
    let text = at.text(value)?;
    check_start(text)
        .and_then(|()| check_host(text))
        .map_err(|why| at.refuse(why))?;
    Ok(ReleaseHost(text.to_owned()))
}

fn check_address(text: &str) -> Result<(), ReleaseRefusal> {
    check_start(text)?;
    if text.chars().count() > MAX_ADDRESS_CHARS {
        return Err(ReleaseRefusal::TooLong);
    }
    let Some((host, path)) = text
        .strip_suffix('/')
        .map(|text| text.split_once('/').unwrap_or((text, "")))
    else {
        return Err(ReleaseRefusal::NoClosingSlash);
    };
    check_host(host)?;
    // `<host>/` alone has no path. `<host>//` has an empty segment.
    if host.len() + 1 == text.len() || path.split('/').all(is_segment) {
        Ok(())
    } else {
        Err(ReleaseRefusal::NotAPath)
    }
}

/// What an address and a link are both told first.
fn check_start(text: &str) -> Result<(), ReleaseRefusal> {
    if text.is_empty() {
        Err(ReleaseRefusal::Empty)
    } else if text.starts_with("//") || text.contains("://") {
        Err(ReleaseRefusal::HasAScheme)
    } else {
        Ok(())
    }
}

/// At least two labels, the last starting with a letter: a host whose last
/// label is a number is read as an IPv4 address (URL Standard, 3.5).
fn check_host(host: &str) -> Result<(), ReleaseRefusal> {
    let last = host.rsplit('.').next().unwrap_or_default();
    if host.len() > MAX_HOST_CHARS
        || !host.contains('.')
        || !host.split('.').all(is_label)
        || !last.starts_with(|c: char| c.is_ascii_lowercase())
    {
        return Err(ReleaseRefusal::NotAHost);
    }
    if PRIVATE_ENDINGS.contains(&last) {
        return Err(ReleaseRefusal::PrivateHost);
    }
    Ok(())
}

fn is_label(label: &str) -> bool {
    (1..=MAX_LABEL_CHARS).contains(&label.len())
        && label
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !label.starts_with('-')
        && !label.ends_with('-')
        && !label.starts_with("xn--")
}

/// A path's segment, in the characters no URL parser rewrites or decodes.
fn is_segment(segment: &str) -> bool {
    !matches!(segment, "" | "." | "..")
        && segment
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._~".contains(&c))
}
