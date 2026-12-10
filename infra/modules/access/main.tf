# Staging behind Cloudflare Access (D-46, D-47; INFRA-0005). One self-hosted
# application over the whole staging host, an Allow policy for the Owner,
# and a Service Auth policy for the CI, owner and agents' service tokens
# (D-285, INFRA-0008) and a disabled canary that proves revocation. Only the staging root calls this
# module; the gate's static checks refuse it anywhere else.
#
# Renewal is a replacement: bump a token's entry in `generations` and the
# token is replaced, create before destroy. infra-apply.sh lets a token
# replace through only when the same plan changes that token's generation.
# Rotation keeps the client id: bump `secret_versions`.
#
# Managed OAuth (`oauth_configuration`) is never set: it would answer
# Polyphony's own OAuth metadata and 401s (OQ-14). No policy bypasses,
# admits everyone, or admits any valid service token.
terraform {
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
  }
}

variable "account_id" {
  description = "The account's id, from an environment secret (D-06)."
  type        = string
  sensitive   = true
}

variable "component" {
  description = "The name's component part (D-46)."
  type        = string
  default     = "access"
  validation {
    condition     = can(regex("^[a-z][a-z0-9]*$", var.component))
    error_message = "component must be lower-case letters and digits, starting with a letter, with no hyphen."
  }
}

variable "environment" {
  description = "Only staging is behind Access (D-46)."
  type        = string
  validation {
    condition     = var.environment == "staging"
    error_message = "only staging is behind Access (D-46)."
  }
}

variable "host" {
  description = "The staging host the application covers, whole (D-46)."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.host))
    error_message = "host must be a lower-case hostname."
  }
}

variable "production_host" {
  description = "Production's host: no Access application may cover it."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.production_host))
    error_message = "production_host must be a lower-case hostname."
  }
}

variable "owner_emails" {
  description = "Who the Allow policy admits, from an environment secret (D-104, D-06)."
  type        = list(string)
  sensitive   = true
  validation {
    condition     = length(var.owner_emails) > 0
    error_message = "the Allow policy needs at least one owner identity."
  }
}

variable "alert_emails" {
  description = "Where Cloudflare's expiry alert goes, from an environment secret (D-06)."
  type        = list(string)
  sensitive   = true
  validation {
    condition     = length(var.alert_emails) > 0
    error_message = "the expiry alert needs at least one destination."
  }
}

variable "token_duration" {
  description = "How long a service token lives; never forever."
  type        = string
  default     = "2160h"
  validation {
    condition     = can(regex("^[0-9]+h$", var.token_duration)) && var.token_duration != "0h"
    error_message = "token_duration must be a whole number of hours (for example 2160h); forever is refused."
  }
}

variable "agent_token_duration" {
  description = "How long the coding agents' token lives (D-285): shorter than the others, never forever."
  type        = string
  default     = "720h"
  validation {
    condition     = can(regex("^[0-9]+h$", var.agent_token_duration)) && var.agent_token_duration != "0h"
    error_message = "agent_token_duration must be a whole number of hours (for example 720h); forever is refused."
  }
  validation {
    condition     = !can(regex("^[0-9]+h$", var.token_duration)) || !can(regex("^[0-9]+h$", var.agent_token_duration)) || tonumber(trimsuffix(var.agent_token_duration, "h")) <= tonumber(trimsuffix(var.token_duration, "h"))
    error_message = "agent_token_duration may not be longer than token_duration."
  }
}

variable "secret_versions" {
  description = "Each live token's client_secret_version; a bump rotates its secret and keeps its client id (access-rotate.sh)."
  type        = map(number)
  default     = {}
  validation {
    condition     = alltrue([for k in keys(var.secret_versions) : contains(["ci", "owner", "agent"], k)])
    error_message = "secret_versions has entries for ci, owner and agent only."
  }
}

variable "previous_secret_expires_at" {
  description = "After a rotation, until when the previous secret still works (RFC 3339); absent means it stops at once."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for k in keys(var.previous_secret_expires_at) : contains(["ci", "owner", "agent"], k)])
    error_message = "previous_secret_expires_at has entries for ci, owner and agent only."
  }
}

variable "generations" {
  description = "Each token's generation; a bump replaces that token (renewal, access-rotate.sh --renew)."
  type        = map(number)
  validation {
    condition     = length(var.generations) == 4 && alltrue([for k in ["ci", "owner", "agent", "canary"] : contains(keys(var.generations), k)])
    error_message = "generations has exactly ci, owner, agent and canary."
  }
}

variable "disabled" {
  description = "Live tokens switched off without rotating them (for example the owner token while unused); the canary is always off."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for k in var.disabled : contains(["ci", "owner", "agent"], k)])
    error_message = "disabled lists ci, owner and agent only."
  }
}

variable "agent_expiry_warning_days" {
  description = "The drift check fails when the agents' token expires within this many days (its own window: it lives 30 days)."
  type        = number
  default     = 7
  validation {
    condition     = var.agent_expiry_warning_days > 0
    error_message = "agent_expiry_warning_days must be positive."
  }
}

variable "expiry_warning_days" {
  description = "The drift check fails when the CI or owner token expires within this many days."
  type        = number
  validation {
    condition     = var.expiry_warning_days > 0
    error_message = "expiry_warning_days must be positive."
  }
}

locals {
  tokens = toset(["ci", "owner", "agent", "canary"])
  # The tokens anything uses: the canary is disabled, never output, never
  # alerted on and never checked for expiry.
  live = ["ci", "owner", "agent"]
  # The tokens a deploy or Worker config may learn the client id of (CAD-0010
  # maps them). The agents' token is never here, so no Worker can map it to
  # a Subject, Grant or Scope (D-285).
  mapped = ["ci", "owner"]
  tag    = { key = "environment", value = var.environment }
}

resource "terraform_data" "generation" {
  for_each = local.tokens

  input = var.generations[each.key]
}

resource "cloudflare_zero_trust_access_service_token" "this" {
  for_each = local.tokens

  account_id                        = var.account_id
  name                              = "polyphony-${each.key}-${var.environment}"
  duration                          = each.key == "agent" ? var.agent_token_duration : var.token_duration
  tags                              = { (local.tag.key) = local.tag.value }
  enabled                           = each.key != "canary" && !contains(var.disabled, each.key)
  client_secret_version             = lookup(var.secret_versions, each.key, null)
  previous_client_secret_expires_at = lookup(var.previous_secret_expires_at, each.key, null)

  lifecycle {
    create_before_destroy = true
    replace_triggered_by  = [terraform_data.generation[each.key]]
  }
}

# Reusable policies, not inline ones: provider 5.30.0's inline policy has no
# service_token_tag selector.
resource "cloudflare_zero_trust_access_policy" "owner" {
  account_id       = var.account_id
  name             = "polyphony-${var.component}owner-${var.environment}"
  decision         = "allow"
  include          = [for e in var.owner_emails : { email = { email = e } }]
  session_duration = "24h"
}

resource "cloudflare_zero_trust_access_policy" "tokens" {
  account_id = var.account_id
  name       = "polyphony-${var.component}tokens-${var.environment}"
  decision   = "non_identity"
  include    = [for k in ["ci", "owner", "agent", "canary"] : { service_token = { token_id = cloudflare_zero_trust_access_service_token.this[k].id } }]
  require    = [{ service_token_tag = { key = local.tag.key, value = local.tag.value } }]
}

resource "cloudflare_zero_trust_access_application" "this" {
  account_id           = var.account_id
  name                 = "polyphony-${var.component}-${var.environment}"
  type                 = "self_hosted"
  destinations         = [{ type = "public", uri = var.host }]
  session_duration     = "24h"
  app_launcher_visible = false

  policies = [
    { id = cloudflare_zero_trust_access_policy.owner.id, precedence = 1 },
    { id = cloudflare_zero_trust_access_policy.tokens.id, precedence = 2 },
  ]

  lifecycle {
    # The audience tag the Workers check is stable only while the
    # application is (FU-152).
    prevent_destroy = true
  }
}

resource "cloudflare_notification_policy" "expiry" {
  account_id  = var.account_id
  name        = "polyphony-${var.component}expiry-${var.environment}"
  description = "A Polyphony staging service token expires soon (INFRA-0005)."
  alert_type  = "expiring_service_token_alert"
  enabled     = true
  filters     = { token_id = [for k in local.live : cloudflare_zero_trust_access_service_token.this[k].id] }
  mechanisms  = { email = [for e in var.alert_emails : { id = e }] }
}

# ---------------------------------------------------------------- reads
# What the Access check (development/scripts/infra/lib/access-assert.mjs)
# needs, read on every plan: every Access application, group and service
# token on the account, and the organization's team domain and strict mode.

data "cloudflare_zero_trust_organization" "this" {
  account_id = var.account_id

  lifecycle {
    postcondition {
      condition     = self.auth_domain != null
      error_message = "The Zero Trust organization is unreadable; the token needs Access: Organizations, Identity Providers, and Groups Read."
    }
  }
}

data "cloudflare_zero_trust_access_applications" "all" {
  account_id = var.account_id

  lifecycle {
    postcondition {
      condition     = self.result != null
      error_message = "The account's Access applications are unreadable; the token needs Access: Apps and Policies Read."
    }
  }
}

data "cloudflare_zero_trust_access_policies" "all" {
  account_id = var.account_id

  lifecycle {
    postcondition {
      condition     = self.result != null
      error_message = "The account's Access policies are unreadable; the token needs Access: Apps and Policies Read."
    }
  }
}

data "cloudflare_zero_trust_access_groups" "all" {
  account_id = var.account_id

  lifecycle {
    postcondition {
      condition     = self.result != null
      error_message = "The account's Access groups are unreadable; the token needs Access: Organizations, Identity Providers, and Groups Read."
    }
  }
}

data "cloudflare_zero_trust_access_service_tokens" "all" {
  account_id = var.account_id

  lifecycle {
    postcondition {
      condition     = self.result != null
      error_message = "The account's service tokens are unreadable; the token needs Access: Service Tokens Read."
    }
  }
}

output "aud" {
  description = "The application's audience tag, for the staging Workers' JWT check (FU-152)."
  value       = cloudflare_zero_trust_access_application.this.aud
}

output "team_domain" {
  description = "The issuer of Access's JWTs, for the staging Workers' JWT check (FU-152)."
  value       = "https://${data.cloudflare_zero_trust_organization.this.auth_domain}"
}

output "strict_service_token_auth" {
  description = "The account-wide strict service token setting (reported, not required; Q3)."
  value       = data.cloudflare_zero_trust_organization.this.strict_service_token_auth
}

output "tokens" {
  description = "The CI and owner tokens' ids, client ids and expiry: account-specific, passed on by the deploy, never committed. CAD-0010 maps the client ids. Never the agents' token (D-285)."
  value = { for k in local.mapped : k => {
    id         = cloudflare_zero_trust_access_service_token.this[k].id
    client_id  = cloudflare_zero_trust_access_service_token.this[k].client_id
    expires_at = cloudflare_zero_trust_access_service_token.this[k].expires_at
  } }
}

output "secrets" {
  description = "Read only through development/scripts/infra/access-token.sh: CI's into masked environment variables, the owner's, the agents' and the canary's to a terminal."
  sensitive   = true
  value = { for k in local.tokens : k => {
    client_id     = cloudflare_zero_trust_access_service_token.this[k].client_id
    client_secret = cloudflare_zero_trust_access_service_token.this[k].client_secret
  } }
}

output "facts" {
  description = "Read by development/scripts/infra/lib/access-assert.mjs: every Access application, group and service token on the account, reduced to what can admit a token, and the names and hosts that are Polyphony's."
  value = {
    host                      = var.host
    production_host           = var.production_host
    tag                       = local.tag
    expiry_warning_days       = var.expiry_warning_days
    agent_expiry_warning_days = var.agent_expiry_warning_days
    disabled                  = var.disabled
    strict_service_token_auth = data.cloudflare_zero_trust_organization.this.strict_service_token_auth
    names = {
      application = "polyphony-${var.component}-${var.environment}"
      tokens      = { for k in local.tokens : k => "polyphony-${k}-${var.environment}" }
    }
    applications = [for a in data.cloudflare_zero_trust_access_applications.all.result : {
      id      = a.id
      name    = a.name
      domains = distinct(compact(concat([a.domain], [for d in coalesce(a.destinations, []) : d.uri], coalesce(a.self_hosted_domains, []))))
      policies = [for p in coalesce(a.policies, []) : {
        id       = p.id
        name     = p.name
        decision = p.decision
        include = [for r in coalesce(p.include, []) : {
          any_valid_service_token = r.any_valid_service_token != null
          everyone                = r.everyone != null
          service_token           = try(r.service_token.token_id, null)
          group                   = try(r.group.id, null)
        }]
      }]
    }]
    # Reusable policies, with their tag selectors (an application's own
    # view of a policy carries none in provider 5.30.0).
    policies = [for p in data.cloudflare_zero_trust_access_policies.all.result : {
      id       = p.id
      name     = p.name
      decision = p.decision
      include = [for r in coalesce(p.include, []) : {
        any_valid_service_token = r.any_valid_service_token != null
        everyone                = r.everyone != null
        service_token           = try(r.service_token.token_id, null)
        service_token_tag       = try({ key = r.service_token_tag.key, value = r.service_token_tag.value }, null)
        group                   = try(r.group.id, null)
      }]
    }]
    groups = [for g in data.cloudflare_zero_trust_access_groups.all.result : {
      id   = g.id
      name = g.name
      include = [for r in coalesce(g.include, []) : {
        any_valid_service_token = r.any_valid_service_token != null
        everyone                = r.everyone != null
        service_token           = try(r.service_token.token_id, null)
        service_token_tag       = try({ key = r.service_token_tag.key, value = r.service_token_tag.value }, null)
        group                   = try(r.group.id, null)
      }]
    }]
    tokens = [for t in data.cloudflare_zero_trust_access_service_tokens.all.result : {
      id         = t.id
      name       = t.name
      expires_at = t.expires_at
      tags       = coalesce(t.tags, {})
    }]
  }
}
