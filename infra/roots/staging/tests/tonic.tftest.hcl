# TON-0003: the root declares Tonic's KV namespace and checks the publish
# verifying key set it outputs (D-230, D-231). Mock provider; plan only.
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

run "declares_the_tonic_namespace" {
  command = plan
  assert {
    condition     = contains(module.storage.names, "polyphony-tonic-staging")
    error_message = "the root declares polyphony-tonic-staging (D-230)"
  }
}

run "outputs_a_valid_key_set" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-staging-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"}]}"
  }
  assert {
    condition     = jsondecode(output.tonic_publish_keys).keys[0].kid == "tonic-staging-1"
    error_message = "the set is output as given"
  }
}

run "refuses_a_private_member" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-staging-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\",\"d\":\"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\"}]}"
  }
  expect_failures = [var.tonic_publish_keys]
}

run "refuses_a_key_that_is_not_ed25519" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"EC\",\"crv\":\"P-256\",\"kid\":\"tonic-staging-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"}]}"
  }
  expect_failures = [var.tonic_publish_keys]
}

run "refuses_a_kid_twice" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-staging-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"},{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-staging-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"}]}"
  }
  expect_failures = [var.tonic_publish_keys]
}
