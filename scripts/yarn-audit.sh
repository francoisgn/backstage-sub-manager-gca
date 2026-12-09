#!/usr/bin/env bash
# Dependency audit of the full mode of scripts/local-check.sh (issue #9, ADR 0006): a second opinion next to the weekly
# Trivy scan of harness.yml, run before a release. Needs the registry: when it cannot be reached the step must be
# INCOMPLETE, never OK, so this exits 75 (local-check.sh turns 75 into INCOMPLETE) instead of 1 (a finding).
# Command: https://yarnpkg.com/cli/npm/audit (`--all` every workspace, `--recursive` transitive dependencies,
# `--environment production` no devDependencies, `--severity` minimum severity reported; the command exits non-zero on
# a finding at or above it). `--severity high` matches the Trivy gate (HIGH, CRITICAL): without it the audit also
# lists moderate advisories and deprecation notices of the build tooling, which no PR can clear.
# Exit codes: 0 no advisory; 1 an advisory or another failure; 75 the registry could not be reached.
set -uo pipefail

# Dated exception, added 2026-12-07: risk accepted by the operator, suite rule G5 (backstage-gcp-core
# `docs/DECISIONS.md` › `deps.audit`, operator decision of 2026-12-06; this repository's `docs/DECISIONS.md`
# › `deps.audit`). These node-tar advisories are fixed only in tar >= 8, whose stream API breaks Backstage's URL reader
# (@backstage/backend-defaults <= 0.20.0-next.1 requires tar ^7). tar stays on ^7.5.24 (root `resolutions`). Only
# these advisory IDs are ignored (1251785 and 1251786 added on 2026-12-08, same advisory class), the list identical to
# gcp-core's: any other advisory, tar's included, still fails.
# Remove at the Backstage bump to tar 8.
tar_accepted=(
  1251052 1251100 1251101 1251102 1251103 1251104 1251105 1251106 1251107 1251110
  1251111 1251112 1251113 1251114 1251115 1251116 1251117 1251319 1251320 1251643
  1251785 1251786
)
ignore=()
for id in "${tar_accepted[@]}"; do ignore+=(--ignore "$id"); done

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
yarn npm audit --all --recursive --environment production --severity high "${ignore[@]}" >"$out" 2>&1
rc=$?
cat "$out"
if [ "$rc" = 0 ]; then
  exit 0
fi
# Network errors as Yarn 4 prints them: an unhandled `[RequestError]` with the Node error code, the handled stack
# (`RequestError: read ECONNRESET`, no code line), or YN0035.
if grep -Eq "As \[RequestError\]|RequestError: |code: 'E(CONN[A-Z]*|NOTFOUND|AI_AGAIN|TIMEDOUT|HOSTUNREACH|NETUNREACH)'|YN0035" "$out"; then
  echo "yarn-audit: the registry could not be reached: audit not done (INCOMPLETE, not OK)" >&2
  exit 75
fi
exit 1
