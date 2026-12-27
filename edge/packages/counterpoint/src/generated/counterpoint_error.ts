// Generated from crates/counterpoint/schema/counterpoint_error.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Why a value was refused. Every check in Counterpoint reports one of these.
 *
 * Errors echo input only for names we choose (Motif ids, Tool names,
 * Verbs, Scopes, key ids, Contract versions), cut to the first
 * [`MAX_ECHO_CHARS`] characters and shown with Rust's debug escaping, so a
 * newline or terminal escape in the input appears escaped. Opaque ids
 * (Subject, Grant, request), descriptions and input schemas are never echoed:
 * a token or a slice of one must not reach a log. A Release file's refusals
 * echo one word of its author's, an unknown field's name, cut the same way
 * and with every refused character replaced. Scope-claim refusals never
 * carry claim content beyond Motif ids, Scopes and vetted key ids, nor any
 * payload or key bytes.
 *
 * On the wire (CTR-0003: the WASM wrapper hands errors to TypeScript) each
 * error is `{"type": "<Variant>", "detail": ...}`, the detail being what
 * the variant already holds and nothing more; a variant with nothing has
 * no detail.
 */
export type CounterpointError =
  | {
      detail: {
        /**
         * Which kind of name was refused.
         */
        kind: string;
        /**
         * The first [`MAX_ECHO_CHARS`] characters of the refused input.
         */
        value: string;
      };
      type: "InvalidName";
    }
  | {
      detail: {
        /**
         * Which kind of id was refused.
         */
        kind: string;
        /**
         * The refused input's length in bytes.
         */
        len: number;
      };
      type: "InvalidOpaqueId";
    }
  | {
      detail: {
        /**
         * The manifest's Motif.
         */
        motif: string;
        /**
         * The Tool.
         */
        tool: string;
      };
      type: "ToolOutsideMotif";
    }
  | {
      detail: {
        /**
         * The Scope it requires.
         */
        scope: string;
        /**
         * The Tool.
         */
        tool: string;
      };
      type: "ScopeOutsideMotif";
    }
  | {
      detail: ToolName;
      type: "DuplicateTool";
    }
  | {
      detail: Scope;
      type: "DuplicateScope";
    }
  | {
      type: "UnsortedScopeSet";
    }
  | {
      detail: string;
      type: "InvalidDescription";
    }
  | {
      detail: string;
      type: "InvalidInputSchema";
    }
  | {
      type: "DuplicateSchemaKey";
    }
  | {
      detail: {
        /**
         * The manifest's length in bytes.
         */
        len: number;
      };
      type: "ManifestTooLarge";
    }
  | {
      type: "NestingTooDeep";
    }
  | {
      detail: {
        /**
         * What kind of JSON error it was.
         */
        category: "Syntax" | "Data" | "Eof";
        /**
         * Column of the error, from 1.
         */
        column: number;
        /**
         * Line of the error, from 1.
         */
        line: number;
      };
      type: "MalformedManifest";
    }
  | {
      detail: string;
      type: "MalformedClaims";
    }
  | {
      detail: {
        /**
         * The length in bytes.
         */
        len: number;
      };
      type: "ClaimsTooLarge";
    }
  | {
      detail: {
        /**
         * The refused input's length in bytes.
         */
        len: number;
      };
      type: "InvalidIssuer";
    }
  | {
      detail: KeyId;
      type: "UnknownKey";
    }
  | {
      type: "BadSignature";
    }
  | {
      type: "WrongIssuer";
    }
  | {
      detail: {
        /**
         * The Motif that is checking.
         */
        expected: string;
        /**
         * The claims' audience.
         */
        got: string;
      };
      type: "WrongAudience";
    }
  | {
      type: "WrongCall";
    }
  | {
      detail: {
        /**
         * Their length in bytes, together.
         */
        len: number;
      };
      type: "CallTextsTooLarge";
    }
  | {
      type: "Expired";
    }
  | {
      type: "IssuedInFuture";
    }
  | {
      type: "LifetimeTooLong";
    }
  | {
      type: "EmptyLifetime";
    }
  | {
      type: "NoScopes";
    }
  | {
      detail: Scope;
      type: "ScopeOutsideAudience";
    }
  | {
      detail: Scope;
      type: "ScopeNotGranted";
    }
  | {
      detail: KeyId;
      type: "WeakVerifyingKey";
    }
  | {
      detail: KeyId;
      type: "DuplicateKey";
    }
  | {
      type: "EmptyKeySet";
    }
  | {
      type: "TimeOutOfRange";
    }
  | {
      detail: ToolName;
      type: "UnknownTool";
    }
  | {
      detail: {
        /**
         * The Motif id of the binding.
         */
        binding: string;
        /**
         * The Motif id the manifest names.
         */
        manifest: string;
      };
      type: "ManifestMotifMismatch";
    }
  | {
      detail: {
        /**
         * The Motif.
         */
        motif: string;
        /**
         * This build's Contract version.
         */
        ours: string;
        /**
         * The manifest's Contract version.
         */
        theirs: string;
      };
      type: "IncompatibleContract";
    }
  | {
      detail: MotifId;
      type: "MotifAlreadyBound";
    }
  | {
      detail: MotifId;
      type: "ReservedMotif";
    }
  | {
      detail: string;
      type: "InvalidEmail";
    }
  | {
      detail: {
        /**
         * The input's length in bytes.
         */
        len: number;
      };
      type: "EmailTooLong";
    }
  | {
      detail: {
        /**
         * The request's length in bytes.
         */
        len: number;
      };
      type: "ScopeRequestTooLarge";
    }
  | {
      detail: Scope;
      type: "ScopesNotGrantable";
    }
  | {
      detail: string;
      type: "InvalidHealthPolicy";
    }
  | {
      detail: string;
      type: "MalformedHealthValue";
    }
  | {
      type: "LockedDown";
    }
  | {
      type: "RegistryUnavailable";
    }
  | {
      type: "MotifUnavailable";
    }
  | {
      detail: {
        /**
         * The manifest's Motif.
         */
        motif: string;
        /**
         * The View URI.
         */
        view: string;
      };
      type: "ViewOutsideMotif";
    }
  | {
      detail: ViewUri;
      type: "DuplicateView";
    }
  | {
      detail: {
        /**
         * The Tool.
         */
        tool: string;
        /**
         * A view's URI: ui://<motif>/<view>, both parts 1 to 32 lower-case ASCII letters, digits and _, starting with a letter.
         */
        view: string;
      };
      type: "UnknownViewReference";
    }
  | {
      detail: ViewUri;
      type: "UnreferencedView";
    }
  | {
      type: "UnknownView";
    }
  | {
      detail: {
        /**
         * The resource's length in bytes.
         */
        len: number;
      };
      type: "UiResourceTooLarge";
    }
  | {
      detail: {
        /**
         * What kind of JSON error it was.
         */
        category: "Syntax" | "Data" | "Eof";
        /**
         * Column of the error, from 1.
         */
        column: number;
        /**
         * Line of the error, from 1.
         */
        line: number;
      };
      type: "MalformedUiResource";
    }
  | {
      detail: string;
      type: "InvalidUiResource";
    }
  | {
      detail: ViewUri;
      type: "ViewDigestMismatch";
    }
  | {
      detail: string;
      type: "InvalidAnnotations";
    }
  | {
      detail: {
        /**
         * The assertion's length in bytes.
         */
        len: number;
      };
      type: "AccessAssertionTooLarge";
    }
  | {
      detail: {
        /**
         * The key set's length in bytes.
         */
        len: number;
      };
      type: "AccessKeysTooLarge";
    }
  | {
      detail: AccessRefusal;
      type: "AccessAssertionRefused";
    }
  | {
      detail: {
        /**
         * Why it was refused.
         */
        reason: "Malformed" | "Missing" | "NotWhole" | "BelowFloor" | "AboveCeiling" | "Order";
        /**
         * The setting: `sign_in_link`, `access_token`, `grant_visitor`,
         * `grant_owner`, or `lifetimes`.
         */
        setting: string;
      };
      type: "InvalidLifetime";
    }
  | {
      detail: {
        /**
         * The kind's name, cut, if the entry was read.
         */
        kind?: string | null;
        /**
         * Why it was refused.
         */
        why: string;
      };
      type: "InvalidPanelVocabulary";
    }
  | {
      detail: {
        /**
         * The Block's position, from 0.
         */
        at: number;
        /**
         * Why it was refused.
         */
        why:
          | "UnknownKind"
          | "SourceKind"
          | "ArgsNotObject"
          | "UnknownArg"
          | "MissingArg"
          | "WrongArgType"
          | "ArgTooLong"
          | "ArgOutsideCharset"
          | "ArgOutOfRange";
      };
      type: "InvalidPanelBlock";
    }
  | {
      detail: {
        /**
         * How many Blocks it has.
         */
        count: number;
      };
      type: "TooManyPageBlocks";
    }
  | {
      detail: {
        /**
         * The text's length in bytes.
         */
        len: number;
      };
      type: "PageBlocksTooLarge";
    }
  | {
      detail: {
        /**
         * What kind of JSON error it was.
         */
        category: "Syntax" | "Data" | "Eof";
        /**
         * Column of the error, from 1.
         */
        column: number;
        /**
         * Line of the error, from 1.
         */
        line: number;
      };
      type: "MalformedPageBlocks";
    }
  | {
      detail: {
        /**
         * Why it was refused.
         */
        why:
          | "UnknownKind"
          | "SourceKind"
          | "ArgsNotObject"
          | "UnknownArg"
          | "MissingArg"
          | "WrongArgType"
          | "ArgTooLong"
          | "ArgOutsideCharset"
          | "ArgOutOfRange";
      };
      type: "InvalidPanel";
    }
  | {
      type: "InvalidViewerTier";
    }
  | {
      detail: string;
      type: "InvalidPanelPolicy";
    }
  | {
      detail: string;
      type: "MalformedPanelValue";
    }
  | {
      detail: {
        /**
         * Why it was refused.
         */
        why:
          | "request_count"
          | "bad_name"
          | "empty_message"
          | "message_too_long"
          | "field_count"
          | "bad_title"
          | "description_too_long"
          | "link"
          | "control_character"
          | "string_bounds"
          | "integer_bounds"
          | "default_out_of_range"
          | "option_count"
          | "duplicate_option"
          | "default_not_an_option"
          | "unknown_required"
          | "bad_request_state"
          | "too_large";
      };
      type: "InvalidForm";
    }
  | {
      detail: {
        /**
         * The text's length in bytes.
         */
        len: number;
      };
      type: "InputRequiredTooLarge";
    }
  | {
      detail: {
        /**
         * What kind of JSON error it was.
         */
        category: "Syntax" | "Data" | "Eof";
        /**
         * Column of the error, from 1.
         */
        column: number;
        /**
         * Line of the error, from 1.
         */
        line: number;
      };
      type: "MalformedToolResult";
    }
  | {
      type: "NotInputRequired";
    }
  | {
      detail: {
        /**
         * Why it was refused.
         */
        why: "bad_request_state" | "not_json" | "not_object";
      };
      type: "InvalidRetry";
    }
  | {
      detail: {
        /**
         * The text's length in bytes.
         */
        len: number;
      };
      type: "RetryTooLarge";
    }
  | {
      detail: string;
      type: "InvalidConfirmation";
    }
  | {
      detail: {
        /**
         * The file's length in bytes.
         */
        len: number;
      };
      type: "ReleaseTooLarge";
    }
  | {
      detail: {
        /**
         * The format the file names.
         */
        format: number;
      };
      type: "ReleaseFormatTooNew";
    }
  | {
      detail: {
        /**
         * What kind of JSON error it was.
         */
        category: "Syntax" | "Data" | "Eof";
        /**
         * Column of the error, from 1.
         */
        column: number;
        /**
         * Line of the error, from 1.
         */
        line: number;
      };
      type: "MalformedRelease";
    }
  | {
      detail: {
        /**
         * Where: field names of the format and positions from 0, such as
         * `$.scopes[2].effect`.
         */
        at: string;
        /**
         * Why it was refused.
         */
        why:
          | "byte_order_mark"
          | "not_utf8"
          | "too_deep"
          | "missing"
          | "not_a_format"
          | "not_an_object"
          | "not_a_list"
          | "not_text"
          | "not_true_or_false"
          | "too_many"
          | "out_of_order"
          | "empty"
          | "too_long"
          | "space_at_an_edge"
          | "refused_character"
          | "not_a_version"
          | "taken_motif"
          | "no_views"
          | "repeated_schema_key"
          | "no_read_only_mark"
          | "not_a_scope"
          | "not_an_effect"
          | "scope_of_another_motif"
          | "scope_not_listed"
          | "scope_unused"
          | "reads_under_a_write_scope"
          | "writes_under_a_read_scope"
          | "not_a_storage"
          | "not_a_timer_name"
          | "not_hours"
          | "has_a_scheme"
          | "no_closing_slash"
          | "not_a_host"
          | "private_host"
          | "not_a_path"
          | "not_a_package_name"
          | "not_a_package_version"
          | "not_a_release_path"
          | "no_motif_js"
          | "table_file_gap"
          | "not_a_file_size"
          | "not_a_digest"
          | "tables_without_a_database";
      };
      type: "InvalidRelease";
    }
  | {
      detail: {
        /**
         * Where the object is.
         */
        at: string;
        /**
         * The field's name, cut to [`MAX_ECHO_CHARS`] characters, each
         * refused character replaced by U+FFFD.
         */
        field: string;
        /**
         * What is wrong with it.
         */
        why: "unknown" | "repeated";
      };
      type: "ReleaseField";
    }
  | {
      detail: {
        /**
         * Where: a part of the manifest, or the whole.
         */
        at: string;
        /**
         * That judge's error, printed: a name it echoes is debug-escaped,
         * so no refused character is in it.
         */
        reason: string;
      };
      type: "ReleaseManifest";
    };
export type ToolName = string;
export type Scope = string;
export type KeyId = string;
export type MotifId = string;
/**
 * A view's URI: ui://<motif>/<view>, both parts 1 to 32 lower-case ASCII letters, digits and _, starting with a letter.
 */
export type ViewUri = string;
/**
 * Why an Access assertion was refused. A reason, never a value.
 */
export type AccessRefusal =
  | "Malformed"
  | "Algorithm"
  | "MalformedKeys"
  | "UnknownKey"
  | "AmbiguousKey"
  | "BadKey"
  | "BadSignature"
  | "WrongIssuer"
  | "WrongAudience"
  | "Expired"
  | "NotYetValid"
  | "IssuedInFuture"
  | "NoIdentity";
