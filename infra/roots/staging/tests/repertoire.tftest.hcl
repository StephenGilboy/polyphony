# REP-0007 PR 2: staging declares Repertoire's D1 database, the name
# Repertoire's wrangler.jsonc binds, and nothing else for it. Mock provider;
# plan only.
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
run "declares_repertoires_database_alone" {
  command = plan
  assert {
    condition     = contains(keys(module.storage.d1), "repertoire") && contains(module.storage.names, "polyphony-repertoire-staging")
    error_message = "the root declares Repertoire's D1 database, polyphony-repertoire-staging (REP-0007)"
  }
  assert {
    condition     = !contains(keys(module.storage.kv), "repertoire") && !contains(keys(module.storage.r2), "repertoire") && !contains(keys(module.storage.queues), "repertoire")
    error_message = "Repertoire's storage is its D1 database alone: no KV namespace, bucket or Queue (REP-0007)"
  }
}
