# OVT-0011: the root declares Overture's KV namespace (HOME_COPY, D-402), and
# no other environment's. Mock provider; plan only.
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

run "declares_the_overture_namespace" {
  command = plan
  assert {
    condition     = contains(keys(module.storage.kv), "overture") && contains(module.storage.names, "polyphony-overture-staging")
    error_message = "the root declares polyphony-overture-staging (D-402)"
  }
}

run "declares_no_other_environments_overture_namespace" {
  command = plan
  assert {
    condition     = !contains(module.storage.names, "polyphony-overture-production") && !contains(module.storage.names, "polyphony-overture-local")
    error_message = "the staging root declares only its own Overture namespace (D-46)"
  }
}
