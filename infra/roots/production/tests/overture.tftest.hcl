# OVT-0011: the root declares Overture's KV namespace (HOME_COPY, D-402), and
# no other environment's. Mock provider; plan only.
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

run "declares_the_overture_namespace" {
  command = plan
  assert {
    condition     = contains(keys(module.storage.kv), "overture") && contains(module.storage.names, "polyphony-overture-production")
    error_message = "the root declares polyphony-overture-production (D-402)"
  }
}

run "declares_no_other_environments_overture_namespace" {
  command = plan
  assert {
    condition     = !contains(module.storage.names, "polyphony-overture-staging") && !contains(module.storage.names, "polyphony-overture-local")
    error_message = "the production root declares only its own Overture namespace (D-46)"
  }
}
