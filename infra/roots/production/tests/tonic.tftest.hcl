# TON-0003: the root declares Tonic's KV namespace (D-230). Its publish
# verifying keys are the deploy's generated tonic-profile pair since
# TON-0007, not a root variable. Mock provider; plan only.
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

run "declares_the_tonic_namespace" {
  command = plan
  assert {
    condition     = contains(module.storage.names, "polyphony-tonic-production")
    error_message = "the root declares polyphony-tonic-production (D-230)"
  }
}
