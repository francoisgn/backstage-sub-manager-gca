"""Tests of scripts/genericity-check.py (standard library only: `python3 -m unittest discover -s scripts/tests`).

Each rule has a failing and a passing sample. The forbidden samples are assembled at run time from fragments, so this
file never holds one literally (the guard scans it too): nothing here is a real account, project, host or address.
"""
import pathlib
import subprocess
import sys
import tempfile
import textwrap
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "genericity-check.py"

AT = "@"
SA_DOMAIN = ".iam." + "gserviceaccount.com"
SAMPLE_PROJECT = "zq" + "lab-" + "proj-4821"          # matches the documented project-id format
SAMPLE_SA = "ci-" + "deployer" + AT + SAMPLE_PROJECT + SA_DOMAIN
SAMPLE_COMPUTE_SA = "4821" + "93017" + "-compute" + AT + "developer." + "gserviceaccount.com"
SAMPLE_EMAIL = "jane" + ".roe" + AT + "corp-" + "mail.net"
SAMPLE_HOST = "portal" + ".intranet-" + "zq.net"
SAMPLE_NUMBER = "4821" + "93017" + "55"
SAMPLE_ORG = "zq" + "-apis"
COMPANY = "zq" + "corp"                                  # a made-up company token
COMPANY_DOMAIN = COMPANY + ".net"


def url(authority, path=""):
    """A URL assembled at run time, so this file never holds the scheme and a literal host together."""
    return "https:" + "/" + "/" + authority + path


class GuardCase(unittest.TestCase):
    """Runs the guard on a temporary tree (not a git repository: every file is scanned)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self._tmp.name)
        self.allowlist = self.root / "allow.txt"
        self.allowlist.write_text("", encoding="utf-8")

    def tearDown(self):
        self._tmp.cleanup()

    def write(self, rel, content, raw=False):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        if raw:
            path.write_bytes(content)
        else:
            path.write_text(textwrap.dedent(content), encoding="utf-8")
        return path

    def run_guard(self):
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--root", str(self.root), "--allowlist", str(self.allowlist)],
            capture_output=True, text=True, check=False)
        return proc.returncode, proc.stdout + proc.stderr

    def assert_fails(self, rule, placeholder=None):
        code, out = self.run_guard()
        self.assertEqual(code, 1, out)
        self.assertIn(f"[{rule}]", out)
        if placeholder:
            self.assertIn(placeholder, out)
        return out

    def assert_passes(self):
        code, out = self.run_guard()
        self.assertEqual(code, 0, out)
        return out


class ServiceAccountEmail(GuardCase):
    def test_literal_account_and_project_fails_with_placeholder_hint(self):
        self.write("docs/setup.md", f"Grant the role to {SAMPLE_SA}.\n")
        out = self.assert_fails("sa-email", "<service-account-email>")
        self.assertIn("docs/setup.md:1", out)
        self.assertIn(SAMPLE_SA, out)  # identities are shown, the finding must be actionable

    def test_other_google_service_account_domains_fail(self):
        self.write("docs/setup.md", f"Default compute identity: {SAMPLE_COMPUTE_SA}\n")
        self.assert_fails("sa-email", "<service-account-email>")

    def test_placeholders_pass(self):
        self.write("docs/setup.md", """\
            member: <service-account>@<gcp-project-id>.iam.gserviceaccount.com
            member: ${{ vars.SA_NAME }}@${{ vars.GCP_PROJECT_ID }}.iam.gserviceaccount.com
            member: <service-account-email>
            """)
        self.assert_passes()


class Email(GuardCase):
    def test_literal_email_fails(self):
        self.write("README.md", f"Contact {SAMPLE_EMAIL} for access.\n")
        self.assert_fails("email", "<email>")

    def test_reserved_domains_and_package_scopes_pass(self):
        self.write("README.md", """\
            Contact someone@example.com, ops@example.org, a@b.example, x@y.test, z@w.invalid.
            Install @backstage/plugin-catalog and read @AGENTS.md.
            """)
        self.assert_passes()


class GcpProjectId(GuardCase):
    def test_literal_project_flag_fails_in_workflow_doc_and_test(self):
        for rel in (".github/workflows/deploy.yml", "docs/howto.md", "plugins/x/src/a.test.ts"):
            with self.subTest(rel=rel):
                for f in self.root.rglob("*"):
                    if f.is_file() and f != self.allowlist:
                        f.unlink()
                self.write(rel, f"run: gcloud apigee apis list --project={SAMPLE_PROJECT}\n")
                self.assert_fails("gcp-project-id", "<gcp-project-id>")

    def test_literal_project_key_and_resource_name_fail(self):
        self.write("docs/a.md", f"CLOUDSDK_CORE_PROJECT={SAMPLE_PROJECT}\n")
        self.write("docs/c.yml", f"with:\n  project_id: '{SAMPLE_PROJECT}'\n")
        self.write("docs/b.md", f"GET /v1/projects/{SAMPLE_PROJECT}/locations\n")
        out = self.assert_fails("gcp-project-id")
        self.assertIn("docs/a.md:1", out)
        self.assertIn("docs/b.md:1", out)
        self.assertIn("docs/c.yml:2", out)

    def test_placeholders_pass(self):
        self.write(".github/workflows/deploy.yml", """\
            run: |
              gcloud apigee apis list --project=<gcp-project-id>
              gcloud apigee apis list --project=${{ inputs.project_id }}
              gcloud apigee apis list --project ${{ vars.GCP_PROJECT_ID }}
              gcloud apigee apis list --project="$PROJECT_ID"
              gcloud apigee apis list --project=PROJECT_ID
            """)
        self.write("docs/api.md", "POST /v1/organizations?parent=projects/<gcp-project-id>\n"
                                  "GET /v1/{name=projects/*/locations/*}\n")
        self.assert_passes()


class GcpProjectNumber(GuardCase):
    def test_literal_project_number_fails(self):
        self.write("docs/a.md", f"resource: projects/{SAMPLE_NUMBER}/serviceAccounts\n")
        self.assert_fails("gcp-project-number", "<gcp-project-number>")

    def test_placeholder_and_github_projects_url_pass(self):
        self.allowlist.write_text("url-host  **  github.com/some-owner  # test: an allowed GitHub owner\n",
                                  encoding="utf-8")
        self.write("docs/a.md", "resource: projects/<gcp-project-number>/serviceAccounts\n"
                                "board: " + url("github.com", "/orgs/some-owner/projects/3") + "\n")
        self.assert_passes()


class Organization(GuardCase):
    def test_literal_organization_fails(self):
        self.write(".github/workflows/x.yml", f"run: curl \"$API/v1/organizations/{SAMPLE_ORG}/apis\"\n")
        self.assert_fails("org-name", "<apigee-org>")

    def test_placeholders_pass(self):
        self.write("docs/a.md", """\
            GET /v1/organizations/<apigee-org>/apis
            GET /v1/{parent=organizations/*}/environments
            GET /v1/organizations/${ORG}/apis
            GET /v1/organizations/ORGANIZATION_ID:getIamPolicy
            """)
        self.assert_passes()


class UrlHost(GuardCase):
    def test_host_neither_reserved_nor_allowed_fails_without_printing_credentials(self):
        fake_userinfo = "s3cr" + "etvalue"
        self.write("docs/a.md", "See " + url("user:" + fake_userinfo + AT + SAMPLE_HOST + ":8443", "/wiki?token=" + fake_userinfo)
                   + " for details.\n")
        out = self.assert_fails("url-host", "example.com")
        self.assertIn(SAMPLE_HOST, out)
        self.assertNotIn(fake_userinfo, out)

    def test_reserved_placeholder_and_allowed_hosts_pass(self):
        self.allowlist.write_text("url-host  docs/*  backstage.io  # test: official Backstage documentation\n",
                                  encoding="utf-8")
        self.write("docs/a.md", """\
            https://example.com/x https://api.example.org http://intranet.example https://a.b.test/
            https://nothing.invalid http://localhost:7007 http://127.0.0.1:7007 http://192.0.2.10/
            https://<backstage-host>/api https://${BACKEND_HOST}/refresh https://backstage.io/docs/conf/writing.
            """)
        self.assert_passes()

    def test_allowed_host_outside_its_path_glob_fails(self):
        self.allowlist.write_text("url-host  docs/*  backstage.io  # test: official Backstage documentation\n",
                                  encoding="utf-8")
        self.write("docs/a.md", "https://backstage.io/docs\n")
        self.write("src/b.ts", "const u = 'https://backstage.io/docs';\n")
        out = self.assert_fails("url-host")
        self.assertIn("src/b.ts:1", out)
        self.assertNotIn("docs/a.md:1", out)


class EnvironmentLiteral(GuardCase):
    def test_comparison_to_a_literal_in_plugin_source_fails(self):
        self.write("plugins/apigee-explorer-common/src/matrix.ts", """\
            export function isLast(env: { name: string }) {
              return env.name === 'prod';
            }
            """)
        out = self.assert_fails("env-literal")
        self.assertIn("plugins/apigee-explorer-common/src/matrix.ts:2", out)

    def test_reversed_comparison_fails(self):
        self.write("plugins/p/src/a.tsx", "if (\"staging\" !== environmentName) { return null; }\n")
        self.assert_fails("env-literal")

    def test_tests_other_paths_and_non_name_comparisons_pass(self):
        self.write("plugins/p/src/a.test.ts", "expect(env.name === 'prod').toBe(true);\n")
        self.write("plugins/p/src/__tests__/b.ts", "if (env === 'prod') {}\n")
        self.write("docs/example.ts", "if (env === 'prod') {}\n")
        self.write("plugins/p/src/c.ts", """\
            if (typeof env === 'string' && env !== '') {}
            if (process.env.NODE_ENV === 'production') {}
            const order = config.getStringArray('apigeeExplorer.organizations.environments');
            """)
        self.assert_passes()


class AllowList(GuardCase):
    def test_entry_with_reason_suppresses_the_finding(self):
        self.allowlist.write_text(f"email  README.md  {SAMPLE_EMAIL}  # test: a documented address\n",
                                  encoding="utf-8")
        self.write("README.md", f"Contact {SAMPLE_EMAIL}.\n")
        self.assert_passes()

    def test_stale_entry_fails(self):
        self.allowlist.write_text(f"email  README.md  {SAMPLE_EMAIL}  # test: no longer used\n", encoding="utf-8")
        self.write("README.md", "Nothing here.\n")
        code, out = self.run_guard()
        self.assertEqual(code, 1, out)
        self.assertIn("stale", out)

    def test_entry_without_reason_fails(self):
        self.allowlist.write_text(f"email  README.md  {SAMPLE_EMAIL}\n", encoding="utf-8")
        self.write("README.md", f"Contact {SAMPLE_EMAIL}.\n")
        code, out = self.run_guard()
        self.assertEqual(code, 1, out)
        self.assertIn("reason", out)

    def test_unknown_rule_fails(self):
        self.allowlist.write_text("no-such-rule  **  x  # test\n", encoding="utf-8")
        code, out = self.run_guard()
        self.assertEqual(code, 1, out)
        self.assertIn("no-such-rule", out)


class Scope(GuardCase):
    def test_vendored_and_generated_files_are_skipped_and_listed(self):
        self.write(".harness/docs/x.md", f"{SAMPLE_EMAIL}\n")
        self.write(".harness/lock", "version\t0.0.0\nfile\tabc\t.claude/skills/x/SKILL.md\n")
        self.write(".claude/skills/x/SKILL.md", f"{SAMPLE_EMAIL}\n")
        self.write("docs/diagrams/a.svg", f"<svg><text>{SAMPLE_EMAIL}</text></svg>\n")
        self.write("yarn.lock", f"resolved \"https://{SAMPLE_HOST}/x.tgz\"\n")
        self.write("plugins/p/dist/index.js", f"// {SAMPLE_EMAIL}\n")
        self.write(".yarn/releases/yarn-0.0.0.cjs", f"// {SAMPLE_EMAIL}\n")
        out = self.assert_passes()
        for listed in (".harness/", ".harness/lock", "*.svg", "yarn.lock", "dist/", ".yarn/releases/"):
            self.assertIn(listed, out)

    def test_undecodable_file_is_incomplete_not_clean(self):
        self.write("docs/bad.md", b"\xff\xfe\x00bad", raw=True)
        code, out = self.run_guard()
        self.assertEqual(code, 2, out)
        self.assertIn("INCOMPLETE", out)
        self.assertIn("docs/bad.md", out)

    def test_findings_win_over_incomplete(self):
        self.write("docs/bad.md", b"\xff\xfe\x00bad", raw=True)
        self.write("docs/a.md", f"{SAMPLE_EMAIL}\n")
        code, out = self.run_guard()
        self.assertEqual(code, 1, out)

    def test_clean_tree_passes(self):
        self.write("README.md", "# Demo\n\nNothing company-specific: see https://example.com.\n")
        out = self.assert_passes()
        self.assertIn("OK", out)



# Review round 1 (PR #46): each class below was seen red against the first version of the script.

class PartialPlaceholders(GuardCase):
    """A value passes only when it is ENTIRELY placeholder; a literal remainder is checked like a literal."""

    def test_literal_remainder_fails(self):
        cases = {
            "url-host": [url("${ENV}.api." + COMPANY_DOMAIN), url("<env>-apigee." + COMPANY_DOMAIN),
                         url(COMPANY + "-<env>.net")],
            "gcp-project-id": ["--project=" + COMPANY + "-apigee-${ENV}", "projects/" + COMPANY + "-apigee-<env>/x"],
            "org-name": ["GET /v1/organizations/" + COMPANY + "-<env>/apis"],
            "sa-email": ["deployer-<env>" + AT + COMPANY + "-<env>-1234" + SA_DOMAIN,
                         "<service-account>" + AT + COMPANY + "-<env>" + SA_DOMAIN],
            "email": ["<first>.<last>" + AT + COMPANY_DOMAIN, "${USER}" + AT + COMPANY_DOMAIN],
        }
        for rule, samples in cases.items():
            for sample in samples:
                with self.subTest(sample=sample):
                    self.write("docs/a.md", f"value: {sample}\n")
                    self.assert_fails(rule)

    def test_entire_placeholders_pass(self):
        self.write("docs/a.md", """\
            https://<env>.<domain>/x https://${HOST}:8443/x https://<env>-apigee.example.com/x
            --project=<gcp-project-id> projects/<gcp-project-id>-<suffix>/x organizations/<apigee-org>-<env>/apis
            <service-account>@<gcp-project-id>.iam.gserviceaccount.com
            <project-number>-compute@developer.gserviceaccount.com
            service-<project-number>@gcp-sa-apigee.iam.gserviceaccount.com
            <gcp-project-id>@appspot.gserviceaccount.com
            <first>.<last>@example.com ${USER}@example.org <user>@<domain>
            """)
        self.assert_passes()


class ProjectContexts(GuardCase):
    def test_project_keys_gcloud_verbs_and_query_fail(self):
        samples = [
            "GCP_PROJECT_ID: " + SAMPLE_PROJECT,
            "GOOGLE_CLOUD_PROJECT=" + SAMPLE_PROJECT,
            "project: " + SAMPLE_PROJECT,
            '"projectId": "' + SAMPLE_PROJECT + '"',
            "gcloud projects describe " + SAMPLE_PROJECT,
            "gcloud projects add-iam-policy-binding " + SAMPLE_PROJECT + " --member=x",
            "gcloud config set project " + SAMPLE_PROJECT,
            "GET /v1/x?project=" + SAMPLE_PROJECT + "&y=1",
        ]
        for sample in samples:
            with self.subTest(sample=sample):
                self.write("docs/a.md", sample + "\n")
                self.assert_fails("gcp-project-id", "<gcp-project-id>")

    def test_project_number_key_fails(self):
        self.write("docs/a.yml", "projectNumber: " + SAMPLE_NUMBER + "\n")
        self.assert_fails("gcp-project-number")

    def test_organization_flag_fails(self):
        self.write("docs/a.md", "gcloud apigee apis list --organization=" + SAMPLE_ORG + "\n")
        self.assert_fails("org-name", "<apigee-org>")


class FalsePositives(GuardCase):
    def test_code_identifiers_relative_paths_and_ssh_remotes_pass(self):
        self.allowlist.write_text("url-host  **  github.com/some-owner  # test: an allowed GitHub owner\n",
                                  encoding="utf-8")
        self.write("plugins/apigee-explorer-backend/config.d.ts", """\
            export interface Config {
              apigeeExplorer: { projectId: string; projectNumber?: number; project_id: undefined };
            }
            """)
        self.write("plugins/p/src/a.ts", "const req = { projectId: project, parent: projectNumber };\n")
        self.write("scripts/tool.py", "call(project_id=project_id, projectId=args.project)\n")
        self.write("docs/a.md", """\
            See ./organizations/listing and docs/projects/my-service/README.md.
            Config keys: `projectId: string`, `project_id: undefined`, `maxProjects: 200000`.
            """ + "git clone git" + AT + "github.com:some-owner/repo.git\n")
        self.assert_passes()

    def test_ssh_remote_with_unknown_owner_fails_as_a_host(self):
        self.write("docs/a.md", "git clone git" + AT + "github.com:" + COMPANY + "/repo.git\n")
        out = self.assert_fails("url-host")
        self.assertIn("github.com/" + COMPANY, out)
        self.assertNotIn("[email]", out)


class GithubOwner(GuardCase):
    def test_owner_not_allowed_fails_and_allowed_owner_passes(self):
        self.allowlist.write_text("url-host  **  github.com/backstage  # test: Backstage upstream\n",
                                  encoding="utf-8")
        self.write("docs/a.md", url("github.com", "/backstage/backstage") + "\n"
                   + url("github.com", "/" + COMPANY + "/internal-repo") + "\n"
                   + url("github.com", "/orgs/" + COMPANY + "/projects/3") + "\n"
                   + "https://github.com/<github-org>/<repo>\n")
        out = self.assert_fails("url-host")
        self.assertIn("docs/a.md:2", out)
        self.assertIn("docs/a.md:3", out)
        self.assertNotIn("docs/a.md:1", out)
        self.assertNotIn("docs/a.md:4", out)


class EnvironmentForms(GuardCase):
    def test_other_comparison_forms_fail(self):
        samples = [
            "switch (env) {\n  case 'prod':\n    return 1;\n}\n",
            "if (['prod', 'qa'].includes(envName)) {}\n",
            "if (envName.startsWith('prod')) {}\n",
            "if (env.toLowerCase() === 'prod') {}\n",
            "if (\n  env.name ===\n  'prod'\n) {}\n",
        ]
        for sample in samples:
            with self.subTest(sample=sample):
                self.write("plugins/p/src/a.ts", sample)
                self.assert_fails("env-literal")

    def test_process_env_and_other_switches_pass(self):
        self.write("plugins/p/src/a.ts", """\
            if (process.env.DEPLOY_ENV === 'local') {}
            switch (kind) {
              case 'proxy':
                break;
            }
            if (['a', 'b'].includes(kind)) {}
            """)
        self.assert_passes()


class MoreSchemes(GuardCase):
    def test_other_schemes_and_protocol_relative_fail(self):
        samples = ["grpc:" + "//" + "api." + COMPANY_DOMAIN + ":443",
                   "gs:" + "//" + COMPANY + "-bucket/state",
                   "jdbc:postgresql:" + "//" + "db." + COMPANY_DOMAIN + "/x",
                   '<script src="' + "//" + "cdn." + COMPANY_DOMAIN + '/a.js">']
        for sample in samples:
            with self.subTest(sample=sample):
                self.write("docs/a.md", sample + "\n")
                self.assert_fails("url-host")

    def test_placeholder_bucket_and_comments_pass(self):
        self.write("docs/a.md", "gs://<state-bucket>/drift.json grpc://localhost:50051\n")
        self.write("plugins/p/src/a.ts", "//comment without a space\n// another one\n")
        self.assert_passes()


class Mutants(GuardCase):
    """Each test kills a mutant that survived the first suite (review round 1, point 7)."""

    def test_reserved_suffix_needs_a_dot(self):
        self.write("docs/a.md", url("evil" + "example.com") + "\n")
        self.assert_fails("url-host")

    def test_userinfo_with_at_sign_never_leaks(self):
        fake_userinfo = "pa" + AT + "ss" + "word9"
        self.write("docs/a.md", url("user:" + fake_userinfo + AT + SAMPLE_HOST, "/x") + "\n")
        out = self.assert_fails("url-host")
        self.assertIn(SAMPLE_HOST, out)
        self.assertNotIn("ssword9", out)

    def test_non_documentation_ip_fails(self):
        self.write("docs/a.md", url("10.20" + ".30.40", "/x") + "\n")
        self.assert_fails("url-host")


class SkipScope(GuardCase):
    def test_lock_rows_outside_vendored_dirs_do_not_exempt(self):
        self.write(".harness/lock", "version\t0.0.0\nfile\tabc\tdocs/x.md\nfile\tdef\t.claude/y.md\n")
        self.write("docs/x.md", SAMPLE_EMAIL + "\n")
        self.write(".claude/y.md", SAMPLE_EMAIL + "\n")
        out = self.assert_fails("email")
        self.assertIn("docs/x.md:1", out)
        self.assertNotIn(".claude/y.md", out.split("== genericity-check summary ==")[0])

    def test_build_dirs_only_at_repo_or_package_root(self):
        self.write("docs/dist/notes.md", SAMPLE_EMAIL + "\n")
        self.write("plugins/p/src/coverage/a.ts", SAMPLE_EMAIL + "\n")
        self.write("dist/x.js", SAMPLE_EMAIL + "\n")
        self.write("plugins/p/dist/x.js", SAMPLE_EMAIL + "\n")
        out = self.assert_fails("email")
        self.assertIn("docs/dist/notes.md:1", out)
        self.assertIn("plugins/p/src/coverage/a.ts:1", out)
        self.assertNotIn("dist/x.js:1", out)


# Review round 2 (PR #46): counter-check findings, seen red against the round-1 script.

class ResourcePathsInUrls(GuardCase):
    def test_paths_in_urls_on_placeholder_reserved_and_local_hosts_fail(self):
        cases = {
            "org-name": ["https://<host>/v1/organizations/" + SAMPLE_ORG + "/environments",
                         "http://localhost:7007/api/apigee/organizations/" + SAMPLE_ORG + "/apis"],
            "gcp-project-id": ["https://example.com/v1/projects/" + SAMPLE_PROJECT,
                               "http://localhost:7007/api/x/projects/" + SAMPLE_PROJECT + "/y"],
        }
        for rule, samples in cases.items():
            for sample in samples:
                with self.subTest(sample=sample):
                    self.write("docs/a.md", sample + "\n")
                    self.assert_fails(rule)

    def test_resource_names_ending_like_files_fail(self):
        samples = ["projects/" + SAMPLE_NUMBER + "/secrets/apigee-key/versions/latest.json",
                   "projects/" + SAMPLE_NUMBER + "/serviceAccounts/<sa>@<p>.iam.gserviceaccount.com",
                   "projects/" + SAMPLE_PROJECT + "/locations/global/keyRings/a.json",
                   "projects/" + SAMPLE_NUMBER + "/notes/readme.txt"]
        for sample in samples:
            with self.subTest(sample=sample):
                self.write("docs/a.md", "name: " + sample + "\n")
                code, out = self.run_guard()
                self.assertEqual(code, 1, out)
                self.assertRegex(out, r"\[gcp-project-(id|number)\]")

    def test_doc_file_paths_still_pass(self):
        self.write("docs/a.md", "Read projects/my-service/README.md and organizations/overview.md.\n")
        self.assert_passes()


class ProjectKeyNames(GuardCase):
    def test_project_like_keys_that_are_not_projects_pass(self):
        self.write("catalog-info.yaml", """\
            annotations:
              github.com/project-slug: some-owner/some-repo
            projectType: "library"
            PROJECT_DIR=scripts
            project_root: plugins-common
            project: 2
            """)
        self.write("docs/a.md", "The project: environments are listed in order.\n")
        self.assert_passes()

    def test_project_keys_keep_failing(self):
        for key in ("project", "project_id", "projectId", "projectNumber", "GOOGLE_CLOUD_PROJECT",
                    "GCP_PROJECT_ID", "gcpProjectId"):
            with self.subTest(key=key):
                value = SAMPLE_NUMBER if key == "projectNumber" else SAMPLE_PROJECT
                self.write("docs/a.yml", f"{key}: {value}\n")
                self.assert_fails("gcp-project-number" if key == "projectNumber" else "gcp-project-id")


class Round2OverBlocking(GuardCase):
    def test_single_label_hosts_bare_github_noreply_template_and_node_env_pass(self):
        self.write("docs/a.md", """\
            See https://github.com for the forge.
            image: docker://node:18 and cache: redis://redis:6379
            git config user.email "${{ github.actor }}@users.noreply.github.com"
            """)
        self.write("plugins/p/src/a.ts", "if (nodeEnv === 'development' || node_env !== 'test') {}\n")
        self.assert_passes()

    def test_literal_noreply_user_and_env_names_still_fail(self):
        self.write("docs/a.md", "git config user.email jane" + AT + "users.noreply.github.com\n")
        self.assert_fails("email")
        self.write("docs/a.md", "ok\n")
        self.write("plugins/p/src/a.ts", "if (targetEnv === 'development') {}\n")
        self.assert_fails("env-literal")


class Round3(GuardCase):
    """Review round 3 (CodeRabbit): one test per finding."""

    def test_bracketed_ipv6_authorities_are_inspected(self):
        for authority in ("[fd00::1]", "[2a01:4f8::1]:8443"):
            with self.subTest(authority=authority):
                self.write("docs/a.md", url(authority, "/x") + " and " + "//" + authority + "/y\n")
                self.assert_fails("url-host")
        self.write("docs/a.md", "see " + url("[::1]:8080", "/x") + " " + url("[2001:db8::1]", "/y") + " "
                   + '<script src="//[2001:db8::2]/a.js">\n')
        self.assert_passes()

    def test_unquoted_numeric_project_number_in_code_fails_identifier_passes(self):
        self.write("plugins/p/src/a.ts", "const cfg = { projectNumber: " + SAMPLE_NUMBER + " };\n")
        self.assert_fails("gcp-project-number")
        self.write("plugins/p/src/a.ts", "const cfg = { projectNumber: configuredNumber, project: projectName };\n")
        self.assert_passes()

    def test_all_caps_placeholder_bucket_passes_literal_bucket_fails(self):
        self.write("docs/a.md", "gs:" + "//BUCKET_NAME/drift.json s3:" + "//STATE_BUCKET/x\n")
        self.assert_passes()
        self.write("docs/a.md", "gs:" + "//my-" + "state-bucket/drift.json\n")
        self.assert_fails("url-host")

    def test_cases_of_a_nested_switch_are_not_environment_literals(self):
        self.write("plugins/p/src/a.ts",
                   "switch (env) { default: switch (kind) { case 'proxy': break; } }\n")
        self.assert_passes()
        self.write("plugins/p/src/a.ts",
                   "switch (env) { case 'dev': switch (kind) { case 'proxy': break; } break; }\n")
        out = self.assert_fails("env-literal")
        self.assertIn("dev", out)
        self.assertNotIn("proxy", out)

    def test_unreadable_allowlist_or_lock_is_incomplete_not_a_traceback(self):
        self.allowlist.write_bytes(b"\xff\xfe not utf-8\n")
        self.write("docs/a.md", "ok\n")
        code, out = self.run_guard()
        self.assertEqual(code, 2, out)
        self.assertNotIn("Traceback", out)
        self.assertIn("INCOMPLETE", out)
        self.allowlist.write_text("", encoding="utf-8")
        self.write(".harness/lock", b"\xff\xfe\n", raw=True)
        code, out = self.run_guard()
        self.assertEqual(code, 2, out)
        self.assertNotIn("Traceback", out)
        self.assertIn("INCOMPLETE", out)



class Round4(GuardCase):
    """CodeQL alert and CodeRabbit follow-ups on round 3."""

    def test_service_account_domain_is_matched_on_a_label_boundary(self):
        self.write("docs/a.md", "ops" + AT + "corp" + "gserviceaccount.com\n")
        out = self.assert_fails("email")
        self.assertNotIn("[sa-email]", out)

    def test_quoted_protocol_relative_ipv6_url_is_inspected_alone(self):
        self.write("docs/a.md", '<script src="//' + "[fd00" + "::1]" + '/a.js">\n')
        self.assert_fails("url-host")

    def test_cases_of_a_nested_switch_on_a_call_expression_are_not_environment_literals(self):
        self.write("plugins/p/src/a.ts",
                   "switch (env) { default: switch (kind.toLowerCase()) { case 'proxy': break; } }\n")
        self.assert_passes()
        self.write("plugins/p/src/a.ts",
                   "switch (env) { case 'dev': switch (f(kind, g(x))) { case 'proxy': break; } break; }\n")
        out = self.assert_fails("env-literal")
        self.assertIn("dev", out)
        self.assertNotIn("proxy", out)


    def test_unreadable_metadata_with_findings_is_incomplete_not_failed(self):
        self.allowlist.write_bytes(b"\xff\xfe not utf-8\n")
        self.write("docs/a.md", url(SAMPLE_HOST, "/x") + "\n")
        code, out = self.run_guard()
        self.assertEqual(code, 2, out)
        self.assertIn("INCOMPLETE", out)
        self.assertIn("[url-host]", out)
        self.allowlist.write_text("", encoding="utf-8")
        self.write(".harness/lock", b"\xff\xfe\n", raw=True)
        code, out = self.run_guard()
        self.assertEqual(code, 2, out)
        self.assertIn("INCOMPLETE", out)


    def test_only_the_yarn_release_directory_is_skipped(self):
        self.write(".yarn/plugins/p.cjs", f"// {SAMPLE_EMAIL}\n")
        self.assert_fails("email")


if __name__ == "__main__":
    unittest.main()
