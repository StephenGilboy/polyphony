# TON-0003: the root declares Tonic's KV namespace and checks the publish
# verifying key set it outputs (D-230, D-231). Mock provider; plan only.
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

run "outputs_a_valid_key_set" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-production-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"}]}"
  }
  assert {
    condition     = jsondecode(output.tonic_publish_keys).keys[0].kid == "tonic-production-1"
    error_message = "the set is output as given"
  }
}

run "refuses_a_private_member" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-production-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\",\"d\":\"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\"}]}"
  }
  expect_failures = [var.tonic_publish_keys]
}

run "refuses_a_key_that_is_not_ed25519" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"EC\",\"crv\":\"P-256\",\"kid\":\"tonic-production-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"}]}"
  }
  expect_failures = [var.tonic_publish_keys]
}

run "refuses_a_kid_twice" {
  command = plan
  variables {
    tonic_publish_keys = "{\"keys\":[{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-production-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"},{\"kty\":\"OKP\",\"crv\":\"Ed25519\",\"kid\":\"tonic-production-1\",\"x\":\"11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo\"}]}"
  }
  expect_failures = [var.tonic_publish_keys]
}
