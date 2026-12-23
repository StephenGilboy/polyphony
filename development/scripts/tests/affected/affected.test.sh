#!/usr/bin/env bash
# PLAT-0010 scenarios for the affected-only pull request gate (D-270):
# development/scripts/affected.py's path classes, graph and plan, and
# check.sh's reading of a plan (--explain). Security scenarios first (D-35).
# The scenarios live in cases.py beside this file (Python stdlib only).
# Usage: affected.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
HERE="$ROOT/development/scripts/tests/affected"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export SCRATCH

passed=0
failed=0
failures=()

scenarios=(
    security_given_a_pull_request_that_edits_the_rules_the_gate_scripts_or_the_workflows_then_everything_runs
    security_given_a_plan_that_is_not_exactly_the_expected_shape_when_check_sh_reads_it_then_it_fails_before_any_step
    security_given_a_change_that_also_touches_what_needs_everything_or_a_gate_that_cant_read_suites_then_everything_runs
    security_given_a_suite_or_member_that_starts_to_read_an_area_that_would_not_select_it_then_the_drift_test_names_it
    security_given_an_affected_run_then_only_plannable_steps_are_narrowed_or_skipped_and_only_full_runs_join_the_offline_record
    security_given_a_crate_cargo_toml_that_turns_on_counterpoints_edge_feature_then_the_features_check_still_runs
    given_a_change_to_one_crate_then_it_and_every_crate_and_package_downstream_are_affected
    given_a_change_to_a_leaf_crate_or_package_then_only_it_is_affected
    given_files_that_name_another_members_path_then_the_reader_depends_on_it_both_ways
    given_only_crate_or_edge_source_changes_then_infra_shellcheck_and_the_suites_are_not_affected
    given_a_docs_only_change_then_no_rust_edge_infra_or_suites_work_runs
    given_a_change_that_reaches_the_whole_workspace_then_everything_runs
    given_a_doc_a_members_tests_read_then_that_member_is_checked
    given_no_base_an_all_zero_base_or_a_base_not_in_the_repository_then_everything_runs
    given_a_new_or_deleted_crate_or_edge_package_then_everything_runs
    given_a_wasm_crate_without_its_edge_package_named_then_everything_runs
    given_an_affected_run_then_the_summary_lists_each_path_and_why
    given_mode_only_then_the_plan_needs_no_cargo_and_carries_no_lists
    security_given_a_member_file_a_script_reads_then_a_suites_leg_plans_the_same_suites_as_the_gate_job
    given_a_change_to_one_area_or_two_then_it_runs_the_suites_that_read_them_and_the_members_that_read_the_file
    given_a_wrangler_config_or_a_member_file_release_scripts_read_then_its_member_and_the_release_suites_run
    security_given_a_change_that_deletes_or_renames_a_file_a_script_reads_then_both_plans_run_what_a_change_to_it_would
    security_given_a_member_folder_a_script_lists_when_a_file_in_it_changes_then_both_plans_run_what_a_named_file_would
    security_given_a_file_a_suite_names_in_a_copy_of_the_repository_when_it_changes_then_both_plans_run_everything
    given_a_folder_of_documents_a_suite_lists_when_one_changes_then_that_suite_runs_and_no_other
    security_given_this_repository_when_a_folder_or_copy_its_suites_read_changes_then_those_suites_run_and_every_listing_call_is_placed
    given_a_plan_that_names_suites_when_check_sh_reads_it_then_it_runs_them_and_a_release_plan_adds_infra_shellcheck_and_the_wasm
    given_the_real_repository_then_discovery_finds_the_known_cross_package_reads
    given_a_plan_in_the_environment_when_a_step_starts_a_gate_of_its_own_then_that_gate_does_not_inherit_it
    given_random_change_sets_then_the_affected_set_holds_every_changed_member_and_is_closed_under_dependents
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    mkdir -p "$SCRATCH/$s"
    if python3 -I "$HERE/cases.py" "$s" "$SCRATCH/$s"; then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
    rm -rf "${SCRATCH:?}/$s"
done

echo
echo "affected: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
