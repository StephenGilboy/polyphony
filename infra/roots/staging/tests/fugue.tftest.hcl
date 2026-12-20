# FUG-0011 PR 3: the root declares Fugue's D1 database, R2 bucket and Queue
# (FU-360), each polyphony-fugue-staging, the names Fugue's wrangler.jsonc
# binds. Mock provider; plan only.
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
  access_generations                = { ci = 0, owner = 0, canary = 0 }
  access_disabled_tokens            = []
  access_expiry_warning_days        = 30
}

run "declares_fugues_database_bucket_and_queue" {
  command = plan
  assert {
    condition     = length([for n in module.storage.names : n if n == "polyphony-fugue-staging"]) == 3
    error_message = "the root declares polyphony-fugue-staging three times: Fugue's D1 database, R2 bucket and Queue (FUG-0011)"
  }
  assert {
    condition     = module.storage.r2["fugue"] == "polyphony-fugue-staging"
    error_message = "Fugue's R2 bucket is polyphony-fugue-staging, the POSTS binding's bucket_name (FUG-0011)"
  }
  assert {
    condition     = contains(keys(module.storage.queues), "fugue") && !contains(keys(module.storage.kv), "fugue")
    error_message = "Fugue gets a Queue (the MODERATION producer) and no KV namespace (FUG-0011)"
  }
}
