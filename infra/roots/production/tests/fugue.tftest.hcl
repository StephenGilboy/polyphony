# FUG-0011 PR 3: the root declares Fugue's D1 database, R2 bucket and Queue
# (FU-360), each polyphony-fugue-production, the names Fugue's wrangler.jsonc
# binds. Mock provider; plan only.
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
}

run "declares_fugues_database_bucket_and_queue" {
  command = plan
  assert {
    condition     = length([for n in module.storage.names : n if n == "polyphony-fugue-production"]) == 3
    error_message = "the root declares polyphony-fugue-production three times: Fugue's D1 database, R2 bucket and Queue (FUG-0011)"
  }
  assert {
    condition     = module.storage.r2["fugue"] == "polyphony-fugue-production"
    error_message = "Fugue's R2 bucket is polyphony-fugue-production, the POSTS binding's bucket_name (FUG-0011)"
  }
  assert {
    condition     = contains(keys(module.storage.queues), "fugue") && !contains(keys(module.storage.kv), "fugue")
    error_message = "Fugue gets a Queue (the MODERATION producer) and no KV namespace (FUG-0011)"
  }
}
