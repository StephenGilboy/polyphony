# Staging's mail capture (INFRA-0007, D-280): the rule that hands mail for
# the capture address to polyphony-mail-capture-staging, made only once the
# account lists that Worker (the first staging run after this lands deploys
# the Worker; the next one makes the rule: FU-531). Email Routing's DNS on
# staging's host and the Email Sending subdomain are made once by the
# bootstrap with the Owner's token, not here: CI's token can't write zone
# settings on the shared zone. The production root has none of this.

locals {
  # A fixed word (the plan's Q3): senders are authenticated anyway.
  mail_capture_local_part = "capture"
  mail_capture_worker     = "polyphony-mail-capture-staging"
}

data "cloudflare_workers_scripts" "account" {
  account_id = var.account_id
}

module "mail_capture" {
  source = "../../modules/mail-capture"

  zone_id         = var.zone_id
  component       = "mailcapture"
  environment     = "staging"
  host            = var.host
  local_part      = local.mail_capture_local_part
  worker_name     = local.mail_capture_worker
  worker_deployed = contains([for s in data.cloudflare_workers_scripts.account.result : s.id], local.mail_capture_worker)
}

output "mail_capture_address" {
  description = "The capture address, for the capture Worker's deploy ({{mail-capture-address}}) and Fermata's staging allowlist (FU-530)."
  value       = module.mail_capture.address
  sensitive   = true
}

output "mail_sending_domain" {
  description = "The domain staging sends mail from: its own host (FU-530)."
  value       = var.host
}
