# FER-0002, FER-0004: the root declares Fermata's D1 database and its OAuth
# KV namespace (OAUTH_KV), polyphony-fermata-staging
# (D-245, D-47), and no other environment's. Mock provider; plan only.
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
  access_alert_emails               = [format("%s@%s", "alerts", "example.test")]
  access_secret_versions            = {}
  access_previous_secret_expires_at = {}
  access_generations                = { ci = 0, owner = 0, canary = 0 }
  access_disabled_tokens            = []
  access_expiry_warning_days        = 30
}

run "declares_the_fermata_database" {
  command = plan
  assert {
    condition     = contains(module.storage.names, "polyphony-fermata-staging")
    error_message = "the root declares polyphony-fermata-staging (FER-0002)"
  }
}

run "declares_no_other_environments_fermata_database" {
  command = plan
  assert {
    condition     = !contains(module.storage.names, "polyphony-fermata-production") && !contains(module.storage.names, "polyphony-fermata-local")
    error_message = "the staging root declares only its own Fermata database (D-46)"
  }
}

run "declares_the_fermata_oauth_namespace" {
  command = plan
  assert {
    condition     = contains(keys(module.storage.kv), "fermata") && length([for n in module.storage.names : n if n == "polyphony-fermata-staging"]) == 2
    error_message = "the root declares Fermata's KV namespace, polyphony-fermata-staging, beside its database (FER-0004)"
  }
}
