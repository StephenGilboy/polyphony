# OPS-0005 (D-396): the root declares the backup bucket, with a set locked for
# 30 days and nothing kept past 90. Mock provider; plan only.
mock_provider "cloudflare" {}

# The zone's facts are INFRA-0002's, checked by its own tests.
override_module {
  target = module.zone_facts
  outputs = {
    facts   = {}
    zone_id = "zone"
  }
}

variables {
  account_id             = format("%032d", 1)
  zone_id                = format("%032d", 2)
  state_passphrase       = "a-test-passphrase-that-is-long-enough"
  host                   = "polyphony.example.com"
  cadence_mcp_rate_limit = 100
}

run "declares_the_backup_bucket_and_how_long_it_keeps_a_copy" {
  command = plan
  assert {
    condition     = module.storage.r2["backup"] == "polyphony-backup-production"
    error_message = "the bucket is polyphony-backup-production"
  }
  assert {
    condition     = var.storage["backup"].keep.lock_days == 30 && var.storage["backup"].keep.delete_days == 90
    error_message = "a set is locked for 30 day(s) and gone after 90 (D-396)"
  }
}

run "declares_the_safety_log_and_how_long_it_keeps_an_entry" {
  command = plan
  assert {
    condition     = module.storage.r2["fermata"] == "polyphony-fermata-production"
    error_message = "the bucket is polyphony-fermata-production"
  }
  assert {
    condition     = !can(var.storage["fermata"].keep.lock_days) && var.storage["fermata"].keep.delete_days == 90
    error_message = "an entry goes after 90 days, as the oldest copy does, and has no lock (D-398)"
  }
}
