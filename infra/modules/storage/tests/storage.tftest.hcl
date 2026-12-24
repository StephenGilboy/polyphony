mock_provider "cloudflare" {}

variables {
  account_id  = format("%032d", 1)
  environment = "staging"
  components = {
    tonic    = { kv = true }
    arpeggio = { d1 = true, r2 = true, queue = true }
  }
}

run "names_every_resource_for_its_component_and_environment" {
  command = plan

  assert {
    condition     = alltrue([for n in output.names : can(regex("^polyphony-[a-z][a-z0-9]*-(staging|production|shared)$", n))])
    error_message = "every name matches the naming rule"
  }
  assert {
    condition     = toset(output.names) == toset(["polyphony-tonic-staging", "polyphony-arpeggio-staging", "polyphony-arpeggio-staging", "polyphony-arpeggio-staging"])
    error_message = "names are polyphony-<component>-<environment>"
  }
  assert {
    condition     = length(output.names) == 4
    error_message = "one resource per kind asked for"
  }
  assert {
    condition     = keys(output.r2) == ["arpeggio"] && output.r2["arpeggio"] == "polyphony-arpeggio-staging"
    error_message = "outputs are keyed by component"
  }
}

# Cloudflare reports every database's read replication. Left unset, the
# provider plans an update on every run, so no plan is ever clean and the
# staging state rotation refuses (OPS-0009).
run "states_read_replication_so_an_unchanged_database_plans_no_update" {
  command = plan

  assert {
    condition     = alltrue([for d in cloudflare_d1_database.this : d.read_replication.mode == "disabled"])
    error_message = "every D1 database sets read_replication to disabled, the mode Cloudflare reports"
  }
}

run "creates_nothing_for_an_empty_map" {
  command = plan
  variables {
    components = {}
  }
  assert {
    condition     = length(output.names) == 0
    error_message = "empty map, no storage"
  }
}

run "refuses_a_component_name_that_would_not_parse" {
  command = plan
  variables {
    components = { "ca-dence" = { kv = true } }
  }
  expect_failures = [var.components]
}

run "refuses_a_shortened_environment" {
  command = plan
  variables {
    environment = "prod"
  }
  expect_failures = [var.environment]
}

# OPS-0005 (D-396): the backup bucket's rules.
run "locks_each_set_and_deletes_everything_in_the_end" {
  command = plan
  variables {
    components = {
      backup = { r2 = true, keep = { lock_days = 30, delete_days = 90 } }
      fugue  = { r2 = true }
    }
  }
  assert {
    condition     = keys(cloudflare_r2_bucket_lock.this) == ["backup"] && keys(cloudflare_r2_bucket_lifecycle.this) == ["backup"]
    error_message = "only the component that asks for them gets a lock and a lifecycle rule"
  }
  assert {
    condition     = cloudflare_r2_bucket_lock.this["backup"].bucket_name == "polyphony-backup-staging" && cloudflare_r2_bucket_lifecycle.this["backup"].bucket_name == "polyphony-backup-staging"
    error_message = "the rules are on the component's own bucket"
  }
  assert {
    condition     = one(cloudflare_r2_bucket_lock.this["backup"].rules).enabled && one(cloudflare_r2_bucket_lock.this["backup"].rules).prefix == "sets/" && one(cloudflare_r2_bucket_lock.this["backup"].rules).condition.max_age_seconds == 2592000
    error_message = "a set is locked for lock_days"
  }
  assert {
    condition     = one(cloudflare_r2_bucket_lifecycle.this["backup"].rules).enabled && one(cloudflare_r2_bucket_lifecycle.this["backup"].rules).conditions.prefix == "" && one(cloudflare_r2_bucket_lifecycle.this["backup"].rules).delete_objects_transition.condition.max_age == 7776000
    error_message = "every object, whatever its prefix, goes after delete_days"
  }
}

# OPS-0005 (D-398): the safety log's entries go, and it has no lock.
run "deletes_without_a_lock_where_none_is_asked_for" {
  command = plan
  variables {
    components = { fermata = { r2 = true, keep = { delete_days = 90 } } }
  }
  assert {
    condition     = length(cloudflare_r2_bucket_lock.this) == 0
    error_message = "no lock_days, no lock"
  }
  assert {
    condition     = one(cloudflare_r2_bucket_lifecycle.this["fermata"].rules).enabled && one(cloudflare_r2_bucket_lifecycle.this["fermata"].rules).delete_objects_transition.condition.max_age == 7776000
    error_message = "every object goes after delete_days"
  }
}

run "refuses_a_deletion_at_once" {
  command = plan
  variables {
    components = { fermata = { r2 = true, keep = { delete_days = 0 } } }
  }
  expect_failures = [var.components]
}

run "refuses_a_lock_that_outlives_the_deletion" {
  command = plan
  variables {
    components = { backup = { r2 = true, keep = { lock_days = 90, delete_days = 90 } } }
  }
  expect_failures = [var.components]
}

run "refuses_rules_without_a_bucket" {
  command = plan
  variables {
    components = { backup = { kv = true, keep = { lock_days = 1, delete_days = 90 } } }
  }
  expect_failures = [var.components]
}
