# Terraform IAM template

`main.tf` grants the backend of the GCA license manager what it needs and nothing more (see
[docs/iam-permissions.md](../../docs/iam-permissions.md)). Copy it into your own IaC repository, set the variables,
review the plan with your platform team, apply it from a protected branch (`templates/ci/`).

Stop and ask your operator before applying: which organization hosts the custom role, which billing account holds the
Gemini Code Assist orders, which service account the backend runs as, which groups and target projects.
