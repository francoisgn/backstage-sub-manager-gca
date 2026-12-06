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

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
yarn npm audit --all --recursive --environment production --severity high >"$out" 2>&1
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
