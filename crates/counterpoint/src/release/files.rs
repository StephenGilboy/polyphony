//! What a Release is made of: the packages inside its code, and its files
//! with their hashes, in one fixed layout.
//!
//! Neither list is proof. That a file is there and has its hash is for
//! whoever fetches it to check; that the packages are the ones inside the
//! code stays the author's word.

use schemars::JsonSchema;
use serde::Serialize;

use super::json::Json;
use super::reader::Spot;
use super::{ReleaseRefusal, ReleaseStorage};
use crate::digest::Sha256Digest;
use crate::error::CounterpointError;

/// The most packages a Release may list.
pub const MAX_RELEASE_PACKAGES: usize = 512;

/// The most files a Release may list, its code included.
pub const MAX_RELEASE_FILES: usize = 256;

/// The most characters in a package's name (npm's own limit).
pub const MAX_PACKAGE_NAME_CHARS: usize = 214;

/// The most characters in a package's version.
pub const MAX_PACKAGE_VERSION_CHARS: usize = 64;

/// The largest one file may be, in bytes (64 MiB): the most Cloudflare lets
/// a Worker be.
pub const MAX_RELEASE_FILE_BYTES: u32 = 64 * 1024 * 1024;

/// The most characters in a table file's own name, after its number.
const MAX_TABLE_NAME_CHARS: usize = 64;

/// The largest number npm reads in a version: JavaScript's largest exact one.
const MAX_VERSION_NUMBER: u64 = 9_007_199_254_740_991;

/// Names npm gives to no package, in any case.
const NOT_PACKAGES: &[&str] = &["node_modules", "favicon.ico"];

/// The Motif's code, the one file every Release has.
const CODE_PATH: &str = "motif.js";

/// One npm package inside the Motif's code, as its author lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ReleasePackage {
    /// Its name on npm.
    pub(crate) name: String,
    /// Its one exact version.
    pub(crate) version: String,
}

impl ReleasePackage {
    /// Its name on npm.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Its one exact version.
    pub fn version(&self) -> &str {
        &self.version
    }
}

/// One file of the release: `motif.js`, or a table file such as
/// `sql/0001_beds.sql`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct ReleaseFile {
    /// Its path within the release.
    pub(crate) path: String,
    /// Its size in bytes.
    pub(crate) bytes: u32,
    /// The SHA-256 of its bytes.
    pub(crate) sha256: Sha256Digest,
}

impl ReleaseFile {
    /// Its path within the release.
    pub fn path(&self) -> &str {
        &self.path
    }

    /// Its size in bytes, 1 to [`MAX_RELEASE_FILE_BYTES`].
    pub fn bytes(&self) -> u32 {
        self.bytes
    }

    /// The SHA-256 of its bytes.
    pub fn sha256(&self) -> &Sha256Digest {
        &self.sha256
    }
}

pub(super) fn read_packages(
    (value, at): (&Json, Spot),
) -> Result<Vec<ReleasePackage>, CounterpointError> {
    at.ascending(value, MAX_RELEASE_PACKAGES, read_package, |package| {
        (package.name.clone(), package.version.clone())
    })
}

fn read_package(value: &Json, at: &Spot) -> Result<ReleasePackage, CounterpointError> {
    let package = at.object(value, &["name", "version"], &[])?;
    let (name, at) = package.required("name")?;
    let name = at.text(name)?;
    if !is_package_name(name) {
        return Err(at.refuse(ReleaseRefusal::NotAPackageName));
    }
    let (version, at) = package.required("version")?;
    let version = at.text(version)?;
    if !is_exact_version(version) {
        return Err(at.refuse(ReleaseRefusal::NotAPackageVersion));
    }
    Ok(ReleasePackage {
        name: name.to_owned(),
        version: version.to_owned(),
    })
}

/// The files, each alone, then as a set: the code is there, and the table
/// files count up from 1.
pub(super) fn read_files(value: &Json, at: &Spot) -> Result<Vec<ReleaseFile>, CounterpointError> {
    let files = at.ascending(value, MAX_RELEASE_FILES, read_file, |file| {
        file.path.clone()
    })?;
    // In ascending order the code comes before any table file.
    if files.first().is_none_or(|first| first.path != CODE_PATH) {
        return Err(at.refuse(ReleaseRefusal::NoMotifJs));
    }
    for (i, file) in files.iter().enumerate().skip(1) {
        if table_number(&file.path) != Some(i) {
            return Err(at_path(at, i).refuse(ReleaseRefusal::TableFileGap));
        }
    }
    Ok(files)
}

fn read_file(value: &Json, at: &Spot) -> Result<ReleaseFile, CounterpointError> {
    let file = at.object(value, &["path", "bytes", "sha256"], &[])?;
    let (path, at) = file.required("path")?;
    let path = at.text(path)?;
    if path != CODE_PATH && table_number(path).is_none() {
        return Err(at.refuse(ReleaseRefusal::NotAReleasePath));
    }
    let (bytes, at) = file.required("bytes")?;
    let bytes = match bytes {
        Json::Number(n) => n.as_u64().and_then(|n| u32::try_from(n).ok()),
        _ => None,
    };
    let Some(bytes @ 1..=MAX_RELEASE_FILE_BYTES) = bytes else {
        return Err(at.refuse(ReleaseRefusal::NotAFileSize));
    };
    let (sha256, at) = file.required("sha256")?;
    let sha256 = Sha256Digest::try_from(at.text(sha256)?)
        .map_err(|_| at.refuse(ReleaseRefusal::NotADigest))?;
    Ok(ReleaseFile {
        path: path.to_owned(),
        bytes,
        sha256,
    })
}

/// Table files need a database to run in. A database with no table files is
/// allowed: it says only that one is asked for.
pub(super) fn check_tables(
    files: &[ReleaseFile],
    at_files: &Spot,
    storage: &[ReleaseStorage],
) -> Result<(), CounterpointError> {
    let first_table = files.iter().position(|file| file.path != CODE_PATH);
    match first_table {
        Some(i) if !storage.contains(&ReleaseStorage::Database) => {
            Err(at_path(at_files, i).refuse(ReleaseRefusal::TablesWithoutADatabase))
        }
        _ => Ok(()),
    }
}

/// Where the path of the file at `i` is.
fn at_path(files: &Spot, i: usize) -> Spot {
    files.item(i).field("path")
}

/// The number of a table file's path, `sql/<4 digits>_<name>.sql`. None for
/// any other path.
fn table_number(path: &str) -> Option<usize> {
    let (number, name) = path
        .strip_prefix("sql/")?
        .strip_suffix(".sql")?
        .split_once('_')?;
    let is_number = number.len() == 4 && number.bytes().all(|c| c.is_ascii_digit());
    let is_name = (1..=MAX_TABLE_NAME_CHARS).contains(&name.len())
        && name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_');
    if is_number && is_name {
        number.parse().ok()
    } else {
        None
    }
}

/// An npm name, `<name>` or `@<scope>/<name>`, by npm's rules for the
/// packages it already serves, so capitals pass. The marks `~'!()*`, which
/// npm takes in no new name, don't.
fn is_package_name(name: &str) -> bool {
    let is_part = |part: &str| {
        !part.is_empty()
            && !part.starts_with('.')
            && part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
    };
    name.len() <= MAX_PACKAGE_NAME_CHARS
        && match name.strip_prefix('@') {
            Some(scoped) => scoped
                .split_once('/')
                .is_some_and(|(scope, name)| is_part(scope) && is_part(name)),
            None => {
                is_part(name)
                    && !name.starts_with(['-', '_'])
                    && !NOT_PACKAGES
                        .iter()
                        .any(|not| name.eq_ignore_ascii_case(not))
            }
        }
}

/// One exact version in semver's grammar (semver.org, 2.0.0): three plain
/// numbers, none above [`MAX_VERSION_NUMBER`], then a pre-release and a build
/// part if there are any.
fn is_exact_version(version: &str) -> bool {
    let is_plain_number = |part: &str| {
        !part.is_empty()
            && part.bytes().all(|c| c.is_ascii_digit())
            && (part == "0" || !part.starts_with('0'))
    };
    let is_word = |part: &str| {
        !part.is_empty() && part.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    };
    let (rest, build) = match version.split_once('+') {
        Some((rest, build)) => (rest, Some(build)),
        None => (version, None),
    };
    let (core, pre_release) = match rest.split_once('-') {
        Some((core, pre_release)) => (core, Some(pre_release)),
        None => (rest, None),
    };
    version.len() <= MAX_PACKAGE_VERSION_CHARS
        && core.split('.').count() == 3
        && core.split('.').all(|part| {
            is_plain_number(part) && part.parse().is_ok_and(|n: u64| n <= MAX_VERSION_NUMBER)
        })
        && pre_release.is_none_or(|part| {
            part.split('.').all(|word| {
                is_word(word)
                    && (is_plain_number(word) || !word.bytes().all(|c| c.is_ascii_digit()))
            })
        })
        && build.is_none_or(|part| part.split('.').all(is_word))
}
