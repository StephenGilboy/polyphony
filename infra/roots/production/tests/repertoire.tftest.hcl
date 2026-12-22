# REP-0010 PR 3: production declares Repertoire's D1 database, the name
# Repertoire's wrangler.jsonc binds, and nothing else for it. Mock provider;
# plan only.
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
  account_id       = format("%032d", 1)
  zone_id          = format("%032d", 2)
  state_passphrase = "a-test-passphrase-that-is-long-enough"
  host             = "polyphony.example.com"

  cadence_mcp_rate_limit = 100
}

run "declares_repertoires_database_alone" {
  command = plan
  assert {
    condition     = contains(keys(module.storage.d1), "repertoire") && contains(module.storage.names, "polyphony-repertoire-production")
    error_message = "the root declares Repertoire's D1 database, polyphony-repertoire-production (REP-0010)"
  }
  assert {
    condition     = !contains(keys(module.storage.kv), "repertoire") && !contains(keys(module.storage.r2), "repertoire") && !contains(keys(module.storage.queues), "repertoire")
    error_message = "Repertoire's storage is its D1 database alone: no KV namespace, bucket or Queue (REP-0010)"
  }
}
