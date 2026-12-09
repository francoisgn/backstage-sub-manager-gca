# Security

## Supported versions

The project is **pre-alpha**: no version is released yet. Once releases exist, the latest tagged version and the
`master` branch are supported; earlier versions get no fix and the answer is to move to the latest.

## Reporting a vulnerability

**In private, never in an issue, a PR or a public discussion.**

- [Open a private report](https://github.com/gcp-backstage-plugins/backstage-gca-license-manager/security/advisories/new) (the
  repository's Security tab, "Report a vulnerability";
  [GitHub docs](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).
- Include: the version or the commit, the file concerned, the steps to reproduce, the effect (what an attacker
  gets), and a fix if you have one. No real secret, billing account, order id, project id, e-mail or hostname of your
  company in the report.

## What to expect

- Acknowledgement within **7 days**.
- Then: confirmation or a reasoned refusal, a fix in a new version and a published advisory, with your name if you
  wish. The project is maintained in spare time: no guaranteed delay for the fix.
- Please disclose nothing before the fix is published.

## Scope

| In scope | Examples |
|---|---|
| Backend plugin | A license assigned or revoked without the permission of spec §3.4; a write to Google that bypasses shadow mode; a credential, a token or a directory payload logged or returned to the browser; request forgery toward Google APIs; SQL injection; CSV formula injection |
| Frontend plugin | Cross-site scripting through directory data, form answers, escalation reasons or link registry values |
| Templates and playbook | A template that grants more than least privilege, uses a long-lived key where federation is possible, or an unpinned action; a step of `HOW_TO_INTEGRATE.md` that makes an adopter or an agent leak a secret or widen access |
| Workflows of this repository | Injection through a title, a body or a comment; a token too broad |

Out of scope: your own billing account, Cloud Identity, Backstage instance or IAM setup (report those to your
security team), Google Cloud and Backstage themselves (report them to their vendors), and reports from automatic
tools without an exploitation scenario.
