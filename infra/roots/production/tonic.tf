# Tonic's publish verifying keys (TON-0003, D-231): the public JWK Set the
# bootstrap writes as this root's environment variable
# TF_VAR_tonic_publish_keys. The root only checks and outputs it; TON-0005's
# deploy sets it as Tonic's PUBLISH_VERIFYING_KEYS (FU-421). Identical in
# staging and production. Until the bootstrap has run, the set is empty and
# Tonic stays held from deploys.

variable "tonic_publish_keys" {
  description = "Tonic's publish verifying keys: a JWK Set of Ed25519 public keys, never a private member (TF_VAR_tonic_publish_keys, written by the bootstrap)."
  type        = string
  default     = "{\"keys\":[]}"
  validation {
    condition = can(jsondecode(var.tonic_publish_keys).keys) && try(alltrue([
      for k in jsondecode(var.tonic_publish_keys).keys :
      length(setsubtract(keys(k), ["kty", "crv", "kid", "x"])) == 0 &&
      k.kty == "OKP" && k.crv == "Ed25519" &&
      can(regex("^[a-z0-9-]{1,32}$", k.kid)) &&
      can(regex("^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$", k.x))
      ]) && length(distinct([for k in jsondecode(var.tonic_publish_keys).keys : k.kid])) == length(jsondecode(var.tonic_publish_keys).keys),
    false)
    error_message = "tonic_publish_keys must be a JWK Set of Ed25519 public keys (kty OKP, crv Ed25519, a kid, x; no other member, so never d), each kid once."
  }
}

output "tonic_publish_keys" {
  description = "Tonic's publish verifying keys, for TON-0005's deploy (FU-421)."
  value       = var.tonic_publish_keys
}
