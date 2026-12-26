//! Attacker scenarios at a Release file's packages and files (KIT-0001,
//! D-406, B27): what a bundle is made of, and what a release may hold.

#[cfg(test)]
mod common;

#[cfg(test)]
mod security {
    use counterpoint::{
        CounterpointError, MAX_PACKAGE_NAME_CHARS, MAX_PACKAGE_VERSION_CHARS,
        MAX_RELEASE_FILE_BYTES, MAX_RELEASE_FILES, MAX_RELEASE_PACKAGES, Release,
        ReleaseFieldProblem, ReleaseRefusal,
    };
    use serde_json::{Value, json};

    use super::common::{adding, at, garden, refused, with, without};

    fn passes(text: &str) {
        Release::read(text.as_bytes()).unwrap();
    }

    // ------------------------------------------------------ packages

    fn package(name: &str, version: &str) -> Value {
        json!({"name": name, "version": version})
    }

    fn packages(list: &[Value]) -> String {
        with("/packages", json!(list))
    }

    #[test]
    fn given_a_name_npm_does_not_have_when_checked_then_it_is_refused() {
        for name in [
            "",
            ".hidden",
            "_private",
            "-flag",
            "has space",
            "example ",
            "example\n",
            "ex\u{430}mple",
            "ex\u{200b}ample",
            "example%2f",
            "a/b",
            "@scope",
            "@scope/",
            "@/name",
            "@scope/.name",
            "@.scope/name",
            "@scope/a/b",
            "@@scope/name",
            "../example",
            "example@1.0.0",
            "https://example.com/x.tgz",
            "a:b",
            "a\\b",
            "a~b",
            "a*",
            "node_modules",
            "Node_Modules",
            "favicon.ico",
        ] {
            assert_eq!(
                refused(&packages(&[package(name, "1.0.0")])),
                at("$.packages[0].name", ReleaseRefusal::NotAPackageName),
                "{name:?}"
            );
        }
        for name in [
            "JSONStream",
            "a",
            "@a/node_modules",
            "3d-view",
            "lodash.get",
            "@_a/-b",
            "x_y",
        ] {
            passes(&packages(&[package(name, "1.0.0")]));
        }
    }

    #[test]
    fn given_a_version_that_is_a_range_a_tag_or_not_exact_when_checked_then_it_is_refused() {
        for version in [
            "",
            "latest",
            "*",
            "1",
            "1.2",
            "1.2.x",
            "^1.2.3",
            "~1.2.3",
            ">=1.2.3",
            "1.2.3 || 2.0.0",
            "=1.2.3",
            "v1.2.3",
            " 1.2.3",
            "1.2.3\n",
            "1.2.3.4",
            "01.2.3",
            "1.02.3",
            "1..3",
            "-1.2.3",
            "+1.2.3",
            "1.2.\u{0663}",
            "1.2.3-",
            "1.2.3+",
            "1.2.3-a..b",
            "1.2.3-01",
            "1.2.3-a_b",
            "1.2.3-a+b+c",
            "1.2.3+a..b",
            "1.2.3-r\u{441}.1",
            "1.2.3+r\u{441}",
            "9007199254740992.0.0",
            "0.0.99999999999999999999",
            "file:../example",
            "git+https://example.com/x.git",
            "npm:other@1.0.0",
        ] {
            assert_eq!(
                refused(&packages(&[package("example", version)])),
                at("$.packages[0].version", ReleaseRefusal::NotAPackageVersion),
                "{version:?}"
            );
        }
        for version in [
            "0.0.0",
            "10.20.30",
            "1.2.70000",
            "0.0.9007199254740991",
            "1.2.3-rc.1",
            "1.2.3--",
            "1.2.3-0a.x-y",
            "1.2.3+001",
            "1.2.3-0.a+b-c.01",
        ] {
            passes(&packages(&[package("example", version)]));
        }
    }

    #[test]
    fn given_a_package_at_its_longest_when_checked_then_one_more_character_is_refused() {
        let name = "a".repeat(MAX_PACKAGE_NAME_CHARS);
        let version = format!("1.0.0-{}", "a".repeat(MAX_PACKAGE_VERSION_CHARS - 6));
        passes(&packages(&[package(&name, &version)]));
        assert_eq!(
            refused(&packages(&[package(&format!("{name}a"), "1.0.0")])),
            at("$.packages[0].name", ReleaseRefusal::NotAPackageName)
        );
        assert_eq!(
            refused(&packages(&[package("a", &format!("{version}a"))])),
            at("$.packages[0].version", ReleaseRefusal::NotAPackageVersion)
        );
    }

    #[test]
    fn given_packages_repeated_or_out_of_order_when_checked_then_they_are_refused() {
        for (one, two) in [
            (package("a", "1.0.0"), package("a", "1.0.0")),
            (package("b", "1.0.0"), package("a", "2.0.0")),
            (package("a", "2.0.0"), package("a", "1.0.0")),
            // As text: a capital comes first, and 10 before 9.
            (package("a", "1.0.0"), package("B", "1.0.0")),
            (package("a", "9.0.0"), package("a", "10.0.0")),
        ] {
            assert_eq!(
                refused(&packages(&[one, two])),
                at("$.packages[1]", ReleaseRefusal::OutOfOrder)
            );
        }
        // A bundle can hold two versions of one package.
        passes(&packages(&[package("a", "1.0.0"), package("a", "2.0.0")]));
    }

    #[test]
    fn given_the_most_packages_and_files_when_checked_then_they_pass() {
        let mut file = garden();
        file["packages"] = (0..MAX_RELEASE_PACKAGES)
            .map(|n| package(&format!("p{n:04}"), "1.0.0"))
            .collect();
        file["files"] = (0..MAX_RELEASE_FILES)
            .map(|n| match n {
                0 => entry("motif.js"),
                n => entry(&format!("sql/{n:04}_t.sql")),
            })
            .collect();
        passes(&file.to_string());
    }

    // --------------------------------------------------------- files

    fn entry(path: &str) -> Value {
        json!({"path": path, "bytes": 1, "sha256": "0".repeat(64)})
    }

    fn files(paths: &[&str]) -> String {
        with(
            "/files",
            paths.iter().map(|path| entry(path)).collect::<Value>(),
        )
    }

    #[test]
    fn given_a_path_outside_the_fixed_layout_when_checked_then_it_is_refused() {
        let long = format!("sql/0001_{}.sql", "a".repeat(65));
        for path in [
            "",
            "../motif.js",
            "/motif.js",
            "./motif.js",
            "motif.js/",
            "Motif.js",
            "motif.mjs",
            "motif.js\0",
            "m\u{43e}tif.js",
            "release.json",
            "package.json",
            "index.html",
            "sql/",
            "sql/beds.sql",
            "sql/1_beds.sql",
            "sql/+001_beds.sql",
            "sql/00001_beds.sql",
            "sql/0001.sql",
            "sql/0001_.sql",
            "sql/0001-beds.sql",
            "sql/0001_Beds.sql",
            "sql/0001_be-ds.sql",
            "sql/0001_beds.SQL",
            "sql/0001_beds.sql.js",
            "sql/0001_beds",
            "sql/0001_../x.sql",
            "sql/0001_a/b.sql",
            "sql/0001_..sql",
            "sql/../sql/0001_beds.sql",
            "sql//0001_beds.sql",
            "sql/sql/0001_beds.sql",
            "sql/0001_b\u{435}ds.sql",
            "sql\\0001_beds.sql",
            "sql/0001_beds%2e.sql",
            "sql/\u{0660}001_beds.sql",
            "sql/00\u{e9}1_beds.sql",
            "SQL/0001_beds.sql",
            "x/sql/0001_beds.sql",
            &long,
        ] {
            assert_eq!(
                refused(&files(&["motif.js", path])),
                at("$.files[1].path", ReleaseRefusal::NotAReleasePath),
                "{path:?}"
            );
        }
        let longest = format!("sql/0001_{}.sql", "a".repeat(64));
        for path in [longest.as_str(), "sql/0001_1.sql", "sql/0001__.sql"] {
            passes(&files(&["motif.js", path]));
        }
    }

    #[test]
    fn given_no_motif_js_when_checked_then_it_is_refused() {
        for paths in [&[][..], &["sql/0001_beds.sql"]] {
            assert_eq!(
                refused(&files(paths)),
                at("$.files", ReleaseRefusal::NoMotifJs)
            );
        }
    }

    #[test]
    fn given_a_file_repeated_or_out_of_order_when_checked_then_it_is_refused() {
        for (paths, place) in [
            (&["motif.js", "motif.js"][..], "$.files[1]"),
            (&["sql/0001_a.sql", "motif.js"], "$.files[1]"),
            (
                &["motif.js", "sql/0001_a.sql", "sql/0001_a.sql"],
                "$.files[2]",
            ),
            (
                &["motif.js", "sql/0002_a.sql", "sql/0001_a.sql"],
                "$.files[2]",
            ),
        ] {
            assert_eq!(
                refused(&files(paths)),
                at(place, ReleaseRefusal::OutOfOrder),
                "{paths:?}"
            );
        }
    }

    #[test]
    fn given_table_files_with_a_gap_or_one_number_twice_when_checked_then_they_are_refused() {
        for (paths, place) in [
            (&["motif.js", "sql/0000_a.sql"][..], "$.files[1].path"),
            (&["motif.js", "sql/0002_a.sql"], "$.files[1].path"),
            (
                &["motif.js", "sql/0001_a.sql", "sql/0003_a.sql"],
                "$.files[2].path",
            ),
            (
                &["motif.js", "sql/0001_a.sql", "sql/0001_b.sql"],
                "$.files[2].path",
            ),
        ] {
            assert_eq!(
                refused(&files(paths)),
                at(place, ReleaseRefusal::TableFileGap),
                "{paths:?}"
            );
        }
    }

    #[test]
    fn given_table_files_and_no_database_when_checked_then_they_are_refused() {
        assert_eq!(
            refused(&with("/storage", json!([]))),
            at("$.files[1].path", ReleaseRefusal::TablesWithoutADatabase)
        );
        // A database whose tables the first release doesn't make yet is fine.
        passes(&files(&["motif.js"]));
    }

    #[test]
    fn given_a_size_that_is_not_a_whole_number_in_bounds_when_checked_then_it_is_refused() {
        let sized = |bytes: Value| with("/files/0/bytes", bytes);
        for bytes in [
            json!(0),
            json!(-1),
            json!(1.0),
            json!(1.5),
            json!("1"),
            json!(null),
            json!(MAX_RELEASE_FILE_BYTES + 1),
            json!(u64::from(u32::MAX) + 2),
            json!(u64::MAX),
        ] {
            assert_eq!(
                refused(&sized(bytes.clone())),
                at("$.files[0].bytes", ReleaseRefusal::NotAFileSize),
                "{bytes}"
            );
        }
        for bytes in [1, MAX_RELEASE_FILE_BYTES] {
            passes(&sized(json!(bytes)));
        }
    }

    #[test]
    fn given_a_digest_not_in_its_one_form_when_checked_then_it_is_refused() {
        for sha256 in [
            String::new(),
            "a".repeat(63),
            "a".repeat(65),
            "A".repeat(64),
            "g".repeat(64),
            format!("0x{}", "a".repeat(62)),
            format!("{} ", "a".repeat(63)),
            format!("sha256-{}", "a".repeat(57)),
        ] {
            assert_eq!(
                refused(&with("/files/0/sha256", json!(sha256))),
                at("$.files[0].sha256", ReleaseRefusal::NotADigest),
                "{sha256}"
            );
        }
    }

    #[test]
    fn given_an_entry_that_says_more_or_less_than_the_format_when_checked_then_it_is_refused() {
        for (pointer, place, extra, needed) in [
            ("/packages/0", "$.packages[0]", "resolved", "version"),
            ("/files/0", "$.files[0]", "url", "sha256"),
        ] {
            assert_eq!(
                refused(&adding(pointer, extra, json!("https://example.com/x"))),
                CounterpointError::ReleaseField {
                    at: place.to_owned(),
                    field: extra.to_owned(),
                    why: ReleaseFieldProblem::Unknown
                }
            );
            assert_eq!(
                refused(&without(pointer, needed)),
                at(&format!("{place}.{needed}"), ReleaseRefusal::Missing)
            );
        }
    }

    #[test]
    fn given_a_refused_package_or_file_when_printed_then_the_answer_says_what_to_do() {
        let printed = |error: CounterpointError| error.to_string();
        assert_eq!(
            printed(refused(&files(&["motif.js", "sql/0002_a.sql"]))),
            "release file, at $.files[1].path: \
             table files are numbered 0001, 0002 and on, with none left out and none twice"
        );
        assert_eq!(
            printed(refused(&with("/files/0/bytes", json!(0)))),
            "release file, at $.files[0].bytes: \
             it must be the file's size in bytes, a whole number from 1 to 67108864"
        );
        assert_eq!(
            printed(refused(&packages(&[package("example", "^1.0.0")]))),
            "release file, at $.packages[0].version: \
             it must be one exact version, such as 1.2.3 or 1.2.3-rc.1"
        );
    }
}
