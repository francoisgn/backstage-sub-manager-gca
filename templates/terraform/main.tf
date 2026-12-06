# Least-privilege IAM for the GCA license manager backend (docs/iam-permissions.md). Template: copy it into your
# landing-zone or platform IaC, fill the variables, review the plan. No key is created: the backend runs with its
# attached service account (Workload Identity on GKE, or the Cloud Run service identity).

terraform {
  required_providers {
    google = { source = "hashicorp/google" }
  }
}

variable "organization_id" {
  description = "Organization that hosts the custom role (custom roles cannot be created on a billing account)."
  type        = string
}

variable "billing_account_id" {
  description = "Billing account that holds the Gemini Code Assist orders (XXXXXX-XXXXXX-XXXXXX)."
  type        = string
}

variable "backend_service_account_email" {
  description = "Service account the Backstage backend runs as."
  type        = string
}

variable "gca_group_ids" {
  description = "Cloud Identity group resource names (groups/<id>) of the target groups the backend manages."
  type        = list(string)
  default     = []
}

variable "target_projects" {
  description = "Projects where the target groups receive the two roles GCA users need."
  type        = list(string)
  default     = []
}

variable "gca_group_emails" {
  description = "E-mail addresses of the target groups, in the same order as gca_group_ids."
  type        = list(string)
  default     = []
}

# Custom role: read the orders and pools, assign and unassign named seats (spec §7.1).
resource "google_organization_iam_custom_role" "gca_license_manager" {
  org_id      = var.organization_id
  role_id     = "gcaLicenseManager"
  title       = "GCA license manager"
  description = "Read Gemini Code Assist orders and license pools, assign and unassign licenses."
  permissions = [
    "billing.accounts.get",
    "consumerprocurement.orders.get",
    "consumerprocurement.orders.list",
    "consumerprocurement.licensePools.get",
    "consumerprocurement.licensePools.assign",
    "consumerprocurement.licensePools.unassign",
    "consumerprocurement.licensePools.enumerateLicensedUsers",
  ]
}

resource "google_billing_account_iam_member" "gca_license_manager" {
  billing_account_id = var.billing_account_id
  role               = google_organization_iam_custom_role.gca_license_manager.name
  member             = "serviceAccount:${var.backend_service_account_email}"
}

# The backend manages the members of the target groups as a group MANAGER (not a domain super-admin).
resource "google_cloud_identity_group_membership" "backend_manager" {
  for_each = toset(var.gca_group_ids)
  group    = each.value
  preferred_member_key {
    id = var.backend_service_account_email
  }
  roles {
    name = "MEMBER"
  }
  roles {
    name = "MANAGER"
  }
}

# The target groups carry the two roles a GCA user needs on each target project (spec §7.3).
locals {
  bindings = flatten([
    for p in var.target_projects : [
      for g in var.gca_group_emails : [
        for r in ["roles/cloudaicompanion.user", "roles/serviceusage.serviceUsageConsumer"] :
        { project = p, group = g, role = r }
      ]
    ]
  ])
}

resource "google_project_iam_member" "gca_users" {
  for_each = { for b in local.bindings : "${b.project}/${b.group}/${b.role}" => b }
  project  = each.value.project
  role     = each.value.role
  member   = "group:${each.value.group}"
}
