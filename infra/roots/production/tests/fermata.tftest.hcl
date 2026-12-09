# FER-0002: the root declares Fermata's D1 database, polyphony-fermata-production
# (D-245, D-47), and no other environment's. Mock provider; plan only.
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

run "declares_the_fermata_database" {
  command = plan
  assert {
    condition     = contains(module.storage.names, "polyphony-fermata-production")
    error_message = "the root declares polyphony-fermata-production (FER-0002)"
  }
}

run "declares_no_other_environments_fermata_database" {
  command = plan
  assert {
    condition     = !contains(module.storage.names, "polyphony-fermata-staging") && !contains(module.storage.names, "polyphony-fermata-local")
    error_message = "the production root declares only its own Fermata database (D-46)"
  }
}
