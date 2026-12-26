//! The Release file (KIT-0001, D-406): what a Motif from another repository
//! asks for, as one static file, and the one judge of it. The author's tools
//! and Polyphony read it with the same code.
//!
//! The judge refuses anything it doesn't fully understand, and its answer
//! names the first broken rule and where it is. The order of checks is one
//! list, and [`Release::read`] is that list.

mod access;
mod files;
mod json;
mod reach;
mod reader;

use std::fmt;

use schemars::JsonSchema;
use serde::Serialize;

use crate::digest::Sha256Digest;
use crate::error::CounterpointError;
use crate::ids::MotifId;
use crate::manifest::{MAX_SCHEMA_DEPTH, ToolManifest, scan_nesting};
use crate::version::ContractVersion;

pub use access::{MAX_RELEASE_SCOPES, MAX_SCOPE_SAYS_CHARS, MAX_SCOPE_TITLE_CHARS, ReleaseScope};
pub use files::{
    MAX_PACKAGE_NAME_CHARS, MAX_PACKAGE_VERSION_CHARS, MAX_RELEASE_FILE_BYTES, MAX_RELEASE_FILES,
    MAX_RELEASE_PACKAGES, ReleaseFile, ReleasePackage,
};
use json::Json;
pub use reach::{
    MAX_ADDRESS_CHARS, MAX_RELEASE_ADDRESSES, MAX_RELEASE_LINKS, MAX_RELEASE_TIMERS,
    MAX_TIMER_HOURS, ReleaseAddress, ReleaseHost, ReleaseStorage, ReleaseTimer,
};
use reader::Spot;

/// The one Release file format this build reads.
pub const RELEASE_FORMAT: u64 = 1;

/// The longest Release file [`Release::read`] reads, in bytes (256 KiB).
pub const MAX_RELEASE_BYTES: usize = 256 * 1024;

/// The most characters in a Motif's display name.
pub const MAX_RELEASE_NAME_CHARS: usize = 40;

/// The deepest a Release file may nest: an input schema at its deepest, and
/// the four levels above it (the file, the manifest, the Tools, the Tool).
const MAX_RELEASE_DEPTH: usize = MAX_SCHEMA_DEPTH + 4;

/// The top object's fields after `format`, in the order they are judged.
const FIELDS: &[&str] = &[
    "kit",
    "version",
    "name",
    "manifest",
    "scopes",
    "storage",
    "timers",
    "addresses",
    "links",
    "packages",
    "files",
];

/// Why a value in a Release file was refused: a fixed reason, never any of
/// the file's text. Printed, each is a sentence an author can act on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema, thiserror::Error)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum ReleaseRefusal {
    /// The file starts with a byte order mark.
    #[error("the file starts with a byte order mark; save it without one")]
    ByteOrderMark,
    /// The file's bytes are not UTF-8.
    #[error("the file is not UTF-8")]
    NotUtf8,
    /// The file nests deeper than an input schema may go.
    #[error("it is nested too deep")]
    TooDeep,
    /// A field the format requires is not there.
    #[error("it is missing")]
    Missing,
    /// `format` is not a whole number above zero.
    #[error("it must be a whole number above zero, written plainly")]
    NotAFormat,
    /// Not a JSON object.
    #[error("it must be an object")]
    NotAnObject,
    /// Not a JSON array.
    #[error("it must be a list; an empty list says none")]
    NotAList,
    /// Not a JSON string.
    #[error("it must be text")]
    NotText,
    /// Not a JSON boolean.
    #[error("it must be true or false")]
    NotTrueOrFalse,
    /// A list holds more items than its bound.
    #[error("the list has too many items")]
    TooMany,
    /// A list is not in strictly ascending order.
    #[error("the list must be in ascending order, with nothing in it twice")]
    OutOfOrder,
    /// Text is empty.
    #[error("it is empty")]
    Empty,
    /// Text has more characters than its field allows.
    #[error("it is too long")]
    TooLong,
    /// Text starts or ends with a space.
    #[error("it starts or ends with a space")]
    SpaceAtAnEdge,
    /// Text holds a character of the refused table: a control (a new line
    /// too), an invisible or a direction-changing one.
    #[error("it holds a line break, or a control, invisible or direction-changing character")]
    RefusedCharacter,
    /// Not a version of three plain numbers.
    #[error("it must be three plain numbers, such as 1.4.0")]
    NotAVersion,
    /// The Motif id is reserved, a built-in Motif's, or the name of one of
    /// Polyphony's own parts.
    #[error("this Motif id belongs to Polyphony itself; choose another")]
    TakenMotif,
    /// The manifest names a Motif view, which this format has no place for.
    #[error("a Motif from another repository can't have views; leave this out")]
    NoViews,
    /// An input schema has the same key twice in one object.
    #[error("an object in it has the same key twice")]
    RepeatedSchemaKey,
    /// A Tool doesn't say whether it only reads.
    #[error("every Tool must say here whether it only reads, true or false")]
    NoReadOnlyMark,
    /// Not a Scope, `<motif>:<verb>`.
    #[error("it must be a Scope, such as garden:read")]
    NotAScope,
    /// Neither `read` nor `write`.
    #[error("it must be \"read\" or \"write\"")]
    NotAnEffect,
    /// A listed Scope belongs to another Motif than the manifest's.
    #[error("this Scope belongs to another Motif")]
    ScopeOfAnotherMotif,
    /// A Tool needs a Scope that `scopes` doesn't list.
    #[error("this Scope is not in the file's list of Scopes")]
    ScopeNotListed,
    /// `scopes` lists a Scope no Tool needs.
    #[error("no Tool needs this Scope; leave it out")]
    ScopeUnused,
    /// A Tool marked read-only needs a Scope whose effect is `write`.
    #[error("this Tool says it only reads, but its Scope's effect is write")]
    ReadsUnderAWriteScope,
    /// A Tool not marked read-only needs a Scope whose effect is `read`.
    #[error("this Tool may write, but its Scope's effect is read")]
    WritesUnderAReadScope,
    /// Storage the format doesn't have.
    #[error("the only storage to ask for is \"database\"")]
    NotAStorage,
    /// Not a timer's name.
    #[error("it must be 1 to 32 lower-case letters, digits and _, starting with a letter")]
    NotATimerName,
    /// Not a whole number of hours within a week.
    #[error("it must be a whole number of hours, 1 to 168")]
    NotHours,
    /// An address or link starts with a scheme.
    #[error("it is always https; leave out everything before the host")]
    HasAScheme,
    /// An address doesn't end in a slash.
    #[error("it must end in a slash, so that /v1/ can't also mean /v10")]
    NoClosingSlash,
    /// A host is an address in numbers, a single label, or holds something a
    /// plain name doesn't: a port, a user name, a wildcard, a capital, a
    /// character outside ASCII or its `xn--` form.
    #[error(
        "the host must be a plain public name in lower case, such as api.example.com, with no port"
    )]
    NotAHost,
    /// A host's last label is one only local and private networks use.
    #[error("the host is a name for local or private networks")]
    PrivateHost,
    /// An address's path could be read in more than one way.
    #[error("the path may hold only letters, digits, -, ., _ and ~, with no empty, . or .. part")]
    NotAPath,
    /// Not a package's name on npm.
    #[error("it must be a package's name on npm, such as example or @scope/example")]
    NotAPackageName,
    /// Not one exact version of a package: a range, a tag or a link.
    #[error("it must be one exact version, such as 1.2.3 or 1.2.3-rc.1")]
    NotAPackageVersion,
    /// A path the fixed layout of a release doesn't have.
    #[error(
        "a release holds only motif.js and table files such as sql/0001_beds.sql, \
         named in lower-case letters, digits and _"
    )]
    NotAReleasePath,
    /// No file is `motif.js`.
    #[error("motif.js, the Motif's code, is not in the list")]
    NoMotifJs,
    /// The table files don't count up from 0001 one by one.
    #[error("table files are numbered 0001, 0002 and on, with none left out and none twice")]
    TableFileGap,
    /// Not a file's size within the bound.
    #[error(
        "it must be the file's size in bytes, a whole number from 1 to {MAX_RELEASE_FILE_BYTES}"
    )]
    NotAFileSize,
    /// Not a SHA-256 in its one form.
    #[error("it must be the file's SHA-256, 64 lower-case hex characters")]
    NotADigest,
    /// Table files are listed, but `storage` doesn't ask for a database.
    #[error("table files need \"database\" in the file's storage")]
    TablesWithoutADatabase,
}

/// Why a field's name was refused in a Release file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, JsonSchema, thiserror::Error)]
#[serde(rename_all = "snake_case")]
pub enum ReleaseFieldProblem {
    /// The format has no such field there.
    #[error("is not one this format has")]
    Unknown,
    /// The object has the field twice.
    #[error("is there twice")]
    Repeated,
}

/// A Motif's own version, or the kit's: `MAJOR.MINOR.PATCH`, three plain
/// numbers up to 65535, written as a [`ContractVersion`] is. Another type, so
/// that neither is ever compared with a Contract version.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, JsonSchema)]
pub struct ReleaseVersion(ContractVersion);

impl fmt::Display for ReleaseVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

/// A checked Release file. [`Release::read`] is the only way to hold one: it
/// can be written as JSON, for whoever shows it, but never read back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct Release {
    /// The SHA-256 of the file's exact bytes: what an approval is of.
    pub(crate) fingerprint: Sha256Digest,
    /// The version of the Motif kit the file was made with.
    pub(crate) kit: ReleaseVersion,
    /// The Motif's own version.
    pub(crate) version: ReleaseVersion,
    /// The Motif's display name: the author's text, on one line.
    pub(crate) name: String,
    /// The Tool manifest, which also says the Motif's id.
    pub(crate) manifest: ToolManifest,
    /// The Scopes, exactly those the Tools need, in ascending order.
    pub(crate) scopes: Vec<ReleaseScope>,
    /// The storage it asks for.
    pub(crate) storage: Vec<ReleaseStorage>,
    /// Its timers, in ascending order of name.
    pub(crate) timers: Vec<ReleaseTimer>,
    /// The addresses it may call, always over https, in ascending order.
    pub(crate) addresses: Vec<ReleaseAddress>,
    /// The sites it may link to, in ascending order.
    pub(crate) links: Vec<ReleaseHost>,
    /// The npm packages its author says are inside its code.
    pub(crate) packages: Vec<ReleasePackage>,
    /// Its files: `motif.js` first, then the table files by number.
    pub(crate) files: Vec<ReleaseFile>,
}

impl Release {
    /// Reads a Release file from its exact bytes. The first failure of this
    /// one order is the answer:
    ///
    /// 1. the size ([`MAX_RELEASE_BYTES`]), UTF-8 with no byte order mark,
    ///    nesting, JSON syntax, and an object at the top;
    /// 2. `format`: there once, a whole number above zero, and not above
    ///    [`RELEASE_FORMAT`]. No other field is looked at first, so a newer
    ///    file is never called malformed;
    /// 3. the top object's fields: an unknown or repeated one, in the file's
    ///    order, then a missing one;
    /// 4. each field alone: `kit`, `version`, `name`, `manifest`, `scopes`,
    ///    `storage`, `timers`, `addresses`, `links`, `packages`, `files`.
    ///    Item by item in a list; in an object unknown or repeated, then
    ///    missing, then wrong;
    /// 5. the rules that compare two fields: the Scopes' own Motif, then the
    ///    Tools against the Scopes, then the table files against `storage`.
    ///
    /// Whether this build's Contract accepts the manifest's version is not
    /// asked here: Cadence decides that when it binds a Motif.
    pub fn read(bytes: &[u8]) -> Result<Self, CounterpointError> {
        if bytes.len() > MAX_RELEASE_BYTES {
            return Err(CounterpointError::ReleaseTooLarge { len: bytes.len() });
        }
        let root = Spot::root();
        if bytes.starts_with(b"\xef\xbb\xbf") {
            return Err(root.refuse(ReleaseRefusal::ByteOrderMark));
        }
        let Ok(text) = std::str::from_utf8(bytes) else {
            return Err(root.refuse(ReleaseRefusal::NotUtf8));
        };
        if scan_nesting(bytes, MAX_RELEASE_DEPTH).is_none() {
            return Err(root.refuse(ReleaseRefusal::TooDeep));
        }
        let file: Json =
            serde_json::from_str(text).map_err(|e| CounterpointError::malformed_release(&e))?;
        let members = root.members(&file)?;
        check_format(&root, members)?;
        let top = root.object(&file, FIELDS, &["format"])?;

        let kit = read_version(top.required("kit")?)?;
        let version = read_version(top.required("version")?)?;
        let (name, at_name) = top.required("name")?;
        let name = at_name.line(name, MAX_RELEASE_NAME_CHARS)?.to_owned();
        let (manifest, at_manifest) = top.required("manifest")?;
        let manifest_text = members
            .iter()
            .position(|(key, _)| key == "manifest")
            .and_then(|i| json::member_texts(text).get(i).copied())
            .unwrap_or_default();
        let manifest = access::read_manifest(manifest, &at_manifest, manifest_text)?;
        let (scopes, at_scopes) = top.required("scopes")?;
        let scopes = access::read_scopes(scopes, &at_scopes)?;
        let storage = reach::read_storage(top.required("storage")?)?;
        let timers = reach::read_timers(top.required("timers")?)?;
        let addresses = reach::read_addresses(top.required("addresses")?)?;
        let links = reach::read_links(top.required("links")?)?;
        let packages = files::read_packages(top.required("packages")?)?;
        let (files, at_files) = top.required("files")?;
        let files = files::read_files(files, &at_files)?;

        access::check_scopes(&manifest, &at_manifest, &scopes, &at_scopes)?;
        files::check_tables(&files, &at_files, &storage)?;
        Ok(Self {
            fingerprint: Sha256Digest::of(bytes),
            kit,
            version,
            name,
            manifest,
            scopes,
            storage,
            timers,
            addresses,
            links,
            packages,
            files,
        })
    }

    /// The SHA-256 of the file's exact bytes: what an approval is of.
    pub fn fingerprint(&self) -> &Sha256Digest {
        &self.fingerprint
    }

    /// The Motif's id, which the file says once, in its manifest.
    pub fn motif(&self) -> &MotifId {
        self.manifest.motif()
    }

    /// The version of the Motif kit the file was made with.
    pub fn kit(&self) -> ReleaseVersion {
        self.kit
    }

    /// The Motif's own version.
    pub fn version(&self) -> ReleaseVersion {
        self.version
    }

    /// The Motif's display name: the author's text, on one line.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The Tool manifest, as [`ToolManifest::from_json`] reads the author's
    /// own text of it.
    pub fn manifest(&self) -> &ToolManifest {
        &self.manifest
    }

    /// The Scopes, exactly those the Tools need, in ascending order.
    pub fn scopes(&self) -> &[ReleaseScope] {
        &self.scopes
    }

    /// The storage it asks for.
    pub fn storage(&self) -> &[ReleaseStorage] {
        &self.storage
    }

    /// Its timers, in ascending order of name.
    pub fn timers(&self) -> &[ReleaseTimer] {
        &self.timers
    }

    /// The addresses it may call, in ascending order. A public name can
    /// still lead to a private place, today or later: whoever makes the call
    /// checks where it goes.
    pub fn addresses(&self) -> &[ReleaseAddress] {
        &self.addresses
    }

    /// The sites it may link to, in ascending order.
    pub fn links(&self) -> &[ReleaseHost] {
        &self.links
    }

    /// The npm packages inside its code, by name and then version, as text.
    /// The author's list: nothing here shows that the code holds these.
    pub fn packages(&self) -> &[ReleasePackage] {
        &self.packages
    }

    /// Its files: `motif.js` first, then the table files by number.
    pub fn files(&self) -> &[ReleaseFile] {
        &self.files
    }
}

/// `format`, before any other field.
fn check_format(root: &Spot, members: &[(String, Json)]) -> Result<(), CounterpointError> {
    let at = root.field("format");
    let mut found = members.iter().filter(|(key, _)| key == "format");
    let Some((_, format)) = found.next() else {
        return Err(at.refuse(ReleaseRefusal::Missing));
    };
    if found.next().is_some() {
        return Err(root.refuse_field("format", ReleaseFieldProblem::Repeated));
    }
    match format {
        Json::Number(n) => match n.as_u64() {
            Some(0) | None => Err(at.refuse(ReleaseRefusal::NotAFormat)),
            Some(format) if format > RELEASE_FORMAT => {
                Err(CounterpointError::ReleaseFormatTooNew { format })
            }
            Some(_) => Ok(()),
        },
        _ => Err(at.refuse(ReleaseRefusal::NotAFormat)),
    }
}

fn read_version((value, at): (&Json, Spot)) -> Result<ReleaseVersion, CounterpointError> {
    ContractVersion::try_from(at.text(value)?)
        .map(ReleaseVersion)
        .map_err(|_| at.refuse(ReleaseRefusal::NotAVersion))
}
