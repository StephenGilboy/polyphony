mock_provider "cloudflare" {}

variables {
  zone_id     = format("%032d", 2)
  environment = "staging"
  records = {
    host = { name = "staging.example.test", type = "AAAA", content = "100::", proxied = true }
  }
}

run "manages_only_the_records_it_is_given" {
  command = plan

  assert {
    condition     = length(cloudflare_dns_record.this) == 1
    error_message = "one record expected"
  }
  assert {
    condition     = cloudflare_dns_record.this["host"].comment == "polyphony-dns-staging"
    error_message = "records carry polyphony-dns-<environment> as their comment"
  }
  assert {
    condition     = cloudflare_dns_record.this["host"].proxied
    error_message = "the host record is proxied"
  }
}

run "refuses_an_unknown_environment" {
  command = plan
  variables {
    environment = "prod"
  }
  expect_failures = [var.environment]
}

run "refuses_a_record_type_it_does_not_manage" {
  command = plan
  variables {
    records = { mx = { name = "staging.example.test", type = "MX", content = "mx.example.test", proxied = false } }
  }
  expect_failures = [var.records]
}
