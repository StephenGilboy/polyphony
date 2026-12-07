# Identical in every root apart from the root's name; the infra gate step
# checks that (D-47). The endpoint (the account's R2 S3 endpoint) and the
# root's R2 credential come from the environment (AWS_ENDPOINT_URL_S3,
# AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY), never from this file (D-06).
terraform {
  required_version = "1.13.11"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
  }

  backend "s3" {
    bucket                      = "polyphony-tfstate-production"
    key                         = "production.tfstate"
    region                      = "auto"
    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
    skip_metadata_api_check     = true
  }

  encryption {
    key_provider "pbkdf2" "state" {
      passphrase = var.state_passphrase
    }

    method "aes_gcm" "state" {
      keys = key_provider.pbkdf2.state
    }

    state {
      method   = method.aes_gcm.state
      enforced = true
    }

    plan {
      method   = method.aes_gcm.state
      enforced = true
    }
  }
}

variable "state_passphrase" {
  description = "This root's state passphrase, from an environment secret (TF_VAR_state_passphrase)."
  type        = string
  sensitive   = true
  validation {
    condition     = length(var.state_passphrase) >= 16
    error_message = "the state passphrase must be at least 16 characters."
  }
}

variable "account_id" {
  description = "The account's id, from an environment secret (D-06)."
  type        = string
  sensitive   = true
}

provider "cloudflare" {}
