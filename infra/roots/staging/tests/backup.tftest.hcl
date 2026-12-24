# OPS-0005 (D-396): the root declares the backup bucket, with a set locked for
# one day and nothing kept past 90. Mock provider; plan only.
mock_provider "cloudflare" {}

# The zone's facts, the host record and Access are INFRA-0002's and
# INFRA-0005's, checked by their own tests.
override_module {
  target = module.zone_facts
  outputs = {
    facts   = {}
    zone_id = "zone"
  }
}

override_module {
  target = module.dns
  outputs = {
    hostnames = []
  }
}

override_module {
  target = module.access
  outputs = {
    aud                       = "aud"
    team_domain               = "team.example.com"
    strict_service_token_auth = false
    tokens                    = {}
    secrets                   = {}
    facts                     = {}
  }
}

variables {
  account_id       = format("%032d", 1)
  zone_id          = format("%032d", 2)
  state_passphrase = "a-test-passphrase-that-is-long-enough"
  host             = "staging.polyphony.example.com"

  production_host                   = "polyphony.example.com"
  access_owner_emails               = [format("%s@%s", "owner", "example.test")]
  alert_emails                      = [format("%s@%s", "alerts", "example.test")]
  access_secret_versions            = {}
  access_previous_secret_expires_at = {}
  access_generations                = { ci = 0, owner = 0, agent = 0, canary = 0 }
  access_disabled_tokens            = []
  access_expiry_warning_days        = 30
}

run "declares_the_backup_bucket_and_how_long_it_keeps_a_copy" {
  command = plan
  assert {
    condition     = module.storage.r2["backup"] == "polyphony-backup-staging"
    error_message = "the bucket is polyphony-backup-staging"
  }
  assert {
    condition     = var.storage["backup"].keep.lock_days == 1 && var.storage["backup"].keep.delete_days == 90
    error_message = "a set is locked for 1 day(s) and gone after 90 (D-396)"
  }
}

run "declares_the_safety_log_and_how_long_it_keeps_an_entry" {
  command = plan
  assert {
    condition     = module.storage.r2["fermata"] == "polyphony-fermata-staging"
    error_message = "the bucket is polyphony-fermata-staging"
  }
  assert {
    condition     = !can(var.storage["fermata"].keep.lock_days) && var.storage["fermata"].keep.delete_days == 90
    error_message = "an entry goes after 90 days, as the oldest copy does, and has no lock (D-398)"
  }
}
