#!/usr/bin/env python3
"""Genericity guard: fails on company-specific values in the repository (standard library only).

Enforces the operator decision `repo.genericity` (docs/DECISIONS.md) as ADR 0007 §9 specifies (LOT-036, issue #13).
Rules (each value is scoped to a context, so ordinary words are not taken for identifiers):
  sa-email            a Google service-account identity (`…gserviceaccount.com`) whose account or project is not
                      entirely placeholder. Formats: https://docs.cloud.google.com/iam/docs/service-account-types and
                      https://docs.cloud.google.com/iam/docs/service-agents. Google-fixed domains and affixes pass
                      around a placeholder: `<n>-compute@developer.gserviceaccount.com`,
                      `<id>@appspot.gserviceaccount.com`, `<n>@cloudservices.gserviceaccount.com`,
                      `service-<n>@gcp-sa-<svc>.iam.gserviceaccount.com`.
  email               any other e-mail address whose domain is not reserved (RFC 2606 §2-3, RFC 6761 §6). An
                      entirely-placeholder user on GitHub's per-user noreply domain passes
                      (`${{ github.actor }}@users.noreply.github.com`; docs.github.com, email addresses reference).
  url-host            a URL (any `scheme://`, or a quoted `//host.tld`) or an SSH remote (`user@host:path`) whose host
                      is not reserved (RFC 2606, RFC 6761; loopback; RFC 5737 / RFC 3849 documentation addresses)
                      nor entirely placeholder, unless the allow-list names it for that path. On github.com and
                      raw.githubusercontent.com the text is `host/owner`: each owner is allowed one by one (the bare
                      forge, with no owner, passes). A single-label host (`docker://node`, `redis://redis`) is no
                      domain and passes, except a `gs://` or `s3://` bucket name.
  gcp-project-id      a project id after `--project`, `gcloud config set project`, `gcloud projects <verb>`, a
                      `projects/` resource path, or a key naming a project: its name, without `-` and `_` and in
                      lower case, ends with `project`, `projectid`, `projectnumber` or `projectnum` (`project`,
                      `GCP_PROJECT_ID`, `gcpProjectId`, `?project=`; not `projectType`, `project-slug`,
                      `PROJECT_DIR`); a bare `project:` value needs a digit or a hyphen (`project: environments` is
                      prose). Only values with the documented shape count: 6 to 30
                      characters, lowercase letters, digits and hyphens, starting with a letter, not ending with a
                      hyphen (https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects).
                      Flag: https://docs.cloud.google.com/sdk/gcloud/reference (`--project`); keys, e.g.
                      https://docs.cloud.google.com/sdk/docs/properties (`CLOUDSDK_CORE_PROJECT`),
                      https://github.com/google-github-actions/auth (`project_id` input).
  gcp-project-number  an all-digit value after the flag, the gcloud commands, `projects/`, or a project-number key.
  org-name            a value after `organizations/` or `--organization` that is not entirely placeholder: an Apigee
                      organisation (`organizations/{org}`) or a Google Cloud organisation ID (`organizations/<number>`,
                      https://docs.cloud.google.com/resource-manager/docs/cloud-platform-resource-hierarchy).
  env-literal         in TypeScript under `plugins/*/src` (tests excluded), an environment name compared to a string
                      literal (`===`, `!==`, `.startsWith('…')`, `['…'].includes(env)`, `switch (env) { case '…' }`,
                      across line breaks): ADR 0007 §3, environment names are opaque strings from configuration.
                      `NODE_ENV` / `nodeEnv` (Node runtime modes) and `process.env.*` are not environments.
A value passes only when it is ENTIRELY placeholder: `<angle-bracket>` tokens, `${VAR}` / `$VAR` / `$(cmd)` /
`${{ expr }}`, `{uri-template}`, `*`, joined only by `-`, `.`, `_`, `:` or `/`; ALL_CAPS tokens (the Google
documentation's placeholder style, `--project=PROJECT_ID`); the synthetic names `my-org` (AGENTS.md) and `demo-org`
(ADR 0007 §4). Otherwise the placeholders are read as `x` and the literal remainder is checked (`<env>.corp.net`
fails, `<env>.example.com` passes).
Scope of the path contexts: `projects/` and `organizations/` count at the start of a token or after an API version
(`/v1/`) or `googleapis.com/`, and in any URL whose path holds `/api/` or a version (`/v1/`); not inside a relative
path (`docs/projects/…`) nor on a token ending in a docs or code file extension (`.md`, `.ts`…), unless the value is
all digits. In code files (`.ts`, `.js`, `.py`…) an unquoted key value is an identifier, not a literal;
TypeScript type keywords (`string`, `undefined`…) are never values.
Allow-list (`scripts/genericity-allowlist.txt`): one line per exception, `rule-id  path-glob  exact-text  # reason`;
the glob uses fnmatch (`*` also matches `/`); exact-text is the matched text as printed. An entry without a reason,
with an unknown rule or that matches nothing (stale) fails the check.
Not scanned (listed in the summary): `.harness/` (vendored harness), the `.claude/` files that `.harness/lock` lists,
drawings and binaries, lockfiles, build output at the repository or package root, and the allow-list itself.
Secrets are out of scope (gitleaks): a URL finding prints its host only, never its credentials, path or query.
Usage: genericity-check.py [--root <dir>] [--allowlist <file>]
Exit: 0 OK; 1 FAILED (findings or allow-list errors); 2 INCOMPLETE (a file could not be read or decoded).
"""
import argparse
import fnmatch
import ipaddress
import pathlib
import re
import subprocess
import sys

HINTS = {
    "sa-email": "use <service-account-email>, or <service-account>@<gcp-project-id>.iam.gserviceaccount.com",
    "email": "use <email>, or an address at example.com / example.org (RFC 2606)",
    "url-host": "use example.com, *.example, *.test or *.invalid (RFC 2606) or a <host> placeholder; an official "
                "documentation host goes in the allow-list with a reason",
    "gcp-project-id": "use <gcp-project-id>, or a workflow input or variable (inputs.project_id, vars.GCP_PROJECT_ID)",
    "gcp-project-number": "use <gcp-project-number>",
    "org-name": "use <apigee-org> (an adopter value read from configuration)",
    "env-literal": "read environment names from configuration (apigeeExplorer.organizations[].environments, "
                   "ADR 0007 §3); never compare one to a literal",
}
RULES = tuple(HINTS)

# --- placeholders -----------------------------------------------------------------------------------------------
SYNTHETIC = {"my-org", "demo-org"}
ALL_CAPS = re.compile(r"^[A-Z][A-Z0-9_]*$")
GH_EXPR = re.compile(r"\$\{\{.*?\}\}")
PLACEHOLDER = re.compile(r"<[^<>\s]*>|\$\{[^{}]*\}|\$\([^()]*\)|\$[A-Za-z_][A-Za-z0-9_]*|\{[^{}\s]*\}")
TYPE_WORDS = {"string", "number", "boolean", "undefined", "null", "true", "false", "any", "unknown", "never",
              "object", "void", "bigint"}


def entirely_placeholder(value):
    v = value.strip("\"'`")
    if v in SYNTHETIC or ALL_CAPS.match(v) or (v and set(v) <= set("*-")):
        return True
    rest = PLACEHOLDER.sub("", v).replace("*", "")
    return rest != v and re.fullmatch(r"[-._:/]*", rest) is not None


def as_literal(value):
    """The value with each placeholder read as `x`, to check what is left."""
    return PLACEHOLDER.sub("x", value.strip("\"'`"))


# --- hosts ------------------------------------------------------------------------------------------------------
RESERVED_SLD = ("example.com", "example.net", "example.org")          # RFC 2606 §3
RESERVED_TLD = ("test", "example", "invalid", "localhost")            # RFC 2606 §2, RFC 6761 §6
DOC_NETS = [ipaddress.ip_network(n) for n in
            ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24",   # RFC 5737
             "2001:db8::/32")]                                       # RFC 3849
HOST_NAME = re.compile(r"\[[0-9a-f:.]+\]|(?:" + PLACEHOLDER.pattern + r"|[a-z0-9._~-])+")
BUCKET_SCHEMES = {"gs", "s3"}                         # the "host" is a bucket name: always checked
OWNER_HOSTS = {"github.com", "www.github.com", "raw.githubusercontent.com"}
SCHEME_URL = re.compile(r"""(?<![\w+.-])(?P<scheme>[A-Za-z][A-Za-z0-9+.-]*)://(?P<rest>(?:\[[0-9A-Fa-f:.]*\]|[^\s"'`()\[\]])*)""")
RELATIVE_URL = re.compile(r"""(?<=["'(=])//(?P<rest>(?:[A-Za-z0-9<$]|\[[0-9A-Fa-f:.]*\])(?:\[[0-9A-Fa-f:.]*\]|[^\s"'`()\[\]])*)""")


def reserved_host(host):
    if host == "localhost" or host.rsplit(".", 1)[-1] in RESERVED_TLD:
        return True
    if any(host == d or host.endswith("." + d) for d in RESERVED_SLD):
        return True
    try:
        ip = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return False
    return ip.is_loopback or any(ip in n for n in DOC_NETS)


def split_host(hostport):
    if hostport.startswith("["):
        return hostport.split("]", 1)[0] + "]"
    head, sep, tail = hostport.rpartition(":")
    return head if sep and (tail.isdigit() or not tail or entirely_placeholder(tail)) else hostport


def host_finding(hostport, path, bucket=False):
    """The url-host text to report for this host and path, or None when it is reserved or placeholder."""
    raw = split_host(hostport)
    name = HOST_NAME.match(raw.lower())
    host = name.group(0).rstrip(".") if name else ""
    if not host or entirely_placeholder(raw) or entirely_placeholder(host) or reserved_host(as_literal(host)):
        return None
    if "." not in host and not host.startswith("[") and not bucket:
        return None                                   # a single label (docker://node, redis://redis) is no domain
    if host in OWNER_HOSTS:
        segments = [s for s in re.split(r"[/?#]", path) if s][:2]
        if segments and segments[0] in ("orgs", "users") and len(segments) > 1:
            segments = segments[1:]
        if segments:
            owner = segments[0].removesuffix(".git")
            if entirely_placeholder(owner):
                return None
            return f"{host}/{owner.lower()}"
        return None                                   # the forge itself, no owner
    return host


def url_spans(line):
    """(start, end, host, finding) for each URL of the line; host is '' when it is a placeholder."""
    spans = []
    for pattern in (SCHEME_URL, RELATIVE_URL):
        for m in pattern.finditer(line):
            rest = m.group("rest")
            cut = re.search(r"[/?#]", rest)
            authority, path = (rest[:cut.start()], rest[cut.start():]) if cut else (rest, "")
            if ">" in authority and "<" not in authority:
                authority = authority.split(">", 1)[0]        # an autolink: <https://example.com>
            hostport = authority.rsplit("@", 1)[-1]
            if pattern is RELATIVE_URL and "." not in hostport and not hostport.startswith("["):
                continue
            bucket = pattern is SCHEME_URL and m.group("scheme").lower() in BUCKET_SCHEMES
            finding = host_finding(hostport, path, bucket)
            host = split_host(hostport).lower()
            spans.append((m.start(), m.end(), "" if entirely_placeholder(host) else host, finding))
    return spans


# --- identities -------------------------------------------------------------------------------------------------
NOREPLY_DOMAINS = {"users.noreply.github.com"}       # docs.github.com, email addresses reference
EMAIL = re.compile(r"(?<![\w.%+\[\]<>{}$-])(?P<local>[A-Za-z0-9._%+\[\]<>{}$-]+)@"
                   r"(?P<domain>[A-Za-z0-9<>{}$-]+(?:\.[A-Za-z0-9<>{}$-]+)*\.[A-Za-z]{2,})\b")
SA_FIXED = [  # Google-owned service-account domains: the affix Google fixes around the placeholder in the local part
    (re.compile(r"^developer\.gserviceaccount\.com$"), re.compile(r"^(?P<core>.+)-compute$")),
    (re.compile(r"^(?:appspot|cloudservices)\.gserviceaccount\.com$"), re.compile(r"^(?P<core>.+)$")),
    (re.compile(r"^gcp-sa-(?:[a-z0-9-]|<[^<>]*>)+\.iam\.gserviceaccount\.com$"),
     re.compile(r"^(?:service-p|service-|lh-)?(?P<core>.+)$")),
]


def sa_is_placeholder(local, domain):
    for domain_re, local_re in SA_FIXED:
        if domain_re.match(domain.lower()):
            m = local_re.match(local)
            return bool(m) and entirely_placeholder(m.group("core"))
    owner = domain[:-len(".iam.gserviceaccount.com")] if domain.endswith(".iam.gserviceaccount.com") else \
        domain[:-len(".gserviceaccount.com")]
    return entirely_placeholder(local) and entirely_placeholder(owner)


# --- project and organisation contexts --------------------------------------------------------------------------
PROJECT_ID = re.compile(r"^[a-z][a-z0-9-]{4,28}[a-z0-9]$")
VALUE = r"""(?P<q>["']?)(?P<v>(?:\{[^{}\s]*\}|[^\s"'`,;()\[\]{}/:?&#=|])+)"""
PATH_START = (r"(?:(?<=/v1/)|(?<=/v2/)|(?<=/v3/)|(?<=/v1beta1/)|(?<=/v1alpha1/)|(?<=/v2beta1/)"
              r"|(?<=googleapis\.com/)|(?<![\w./~-]))")
PROJECT_CONTEXTS = [  # (pattern, kind): kind "path" checks the resource shape, "key" the key's name
    (re.compile(r"--project(?:=|\s+)" + VALUE), "flag"),
    (re.compile(r"\bgcloud\s+config\s+set\s+(?:core/)?project\s+" + VALUE), "flag"),
    (re.compile(r"\bgcloud\s+(?:alpha\s+|beta\s+)?projects\s+[a-z][a-z-]*\s+" + VALUE), "flag"),
    (re.compile(PATH_START + r"projects/" + VALUE), "path"),
    (re.compile(r"""(?<![\w-])(?P<key>[\w-]*[Pp][Rr][Oo][Jj][Ee][Cc][Tt][\w-]*)["']?\s*[:=]\s*""" + VALUE), "key"),
]
API_PATH = re.compile(r"/api/|/v\d+(?:(?:alpha|beta)\d*)?/")
URL_RESOURCE = re.compile(r"/(?P<kind>projects|organizations)/" + VALUE)
ORG_CONTEXTS = [
    (re.compile(PATH_START + r"organizations/" + VALUE), "path"),
    (re.compile(r"--organization(?:=|\s+)" + VALUE), "flag"),
]
DOC_FILE = re.compile(r"\.(?:md|mdx|markdown|txt|rst|adoc|html?|tsx?|jsx?|mjs|cjs|py|sh)$")
CODE_EXT = (".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".py")


def context_value(m, kind, line, code):
    """The literal value of a context match, or None when it is a placeholder, a flag, a type or an identifier."""
    v = m.group("v")
    if v.startswith("-") or v in TYPE_WORDS or entirely_placeholder(v):
        return None
    if kind == "key":
        name = re.sub(r"[-_]", "", m.group("key")).lower()
        if not name.endswith(("project", "projectid", "projectnumber", "projectnum")):
            return None                               # projectType, project-slug, PROJECT_DIR: not a project
        if code and not m.group("q") and not as_literal(v).isdigit():
            return None                               # an identifier in code, not a literal
        if name == "project" and not re.search(r"[-0-9]", v):
            return None                               # `project: environments` reads as prose

    if kind == "path":
        token = re.match(r"[^\s\"'`()\[\]\\]*", line[m.start():]).group(0).rstrip(".,;:")
        if DOC_FILE.search(token) and not as_literal(v).isdigit():
            return None                               # a file path (docs or code), not a resource name
    return v


# --- environment literals ---------------------------------------------------------------------------------------
ENV_SEGMENT = re.compile(r"^(?:env|environment|envName|environmentName|envId|environmentId)$"
                         r"|(?:Env|Environment|EnvName|EnvironmentName|_env|_environment|_ENV|_ENVIRONMENT)$")
IDENT = r"(?<![\w$.])(?P<id>[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)"
CALLS = r"(?:\s*\.\s*(?:toLowerCase|toUpperCase|toLocaleLowerCase|toLocaleUpperCase|trim|toString)\(\s*\))*"
LITERAL = r"""(?P<q>['"`])(?P<lit>[^'"`\\\n]*)(?P=q)"""
CMP = r"\s*(?:===|!==|==|!=)\s*"
ENV_FORMS = [
    re.compile(IDENT + CALLS + CMP + LITERAL),
    re.compile(LITERAL + CMP + IDENT + CALLS),
    re.compile(IDENT + CALLS + r"\s*\.\s*(?:startsWith|endsWith|includes|indexOf|localeCompare|match)\s*\(\s*"
               + LITERAL),
]
ENV_ARRAY = re.compile(r"\[(?P<list>[^\[\]]*)\]\s*\.\s*(?:includes|indexOf)\s*\(\s*" + IDENT)
ENV_SWITCH = re.compile(r"\bswitch\s*\(\s*" + IDENT + CALLS + r"\s*\)\s*\{")
CASE = re.compile(r"\bcase\s+" + LITERAL + r"\s*:")
ANY_LITERAL = re.compile(LITERAL)
PLUGIN_SRC = re.compile(r"^plugins/[^/]+/src/.+\.(?:ts|tsx|mts|cts)$")
TEST_FILE = re.compile(r"(?:\.(?:test|spec)\.[cm]?tsx?$|(?:^|/)__(?:tests|fixtures|mocks)__/|(?:^|/)setupTests\.)")


def env_identifier(text, m):
    ident = m.group("id")
    if ident.startswith("process.") or re.search(r"\btypeof\s*$", text[:m.start("id")]):
        return False
    segments = re.split(r"\??\.", ident)
    if segments[-1] in ("name", "id") and len(segments) > 1:
        segments = segments[:-1]
    if re.sub(r"_", "", segments[-1]).lower() == "nodeenv":
        return False                                  # NODE_ENV modes (development, production, test), not Apigee
    return bool(ENV_SEGMENT.search(segments[-1]))


SWITCH_KEYWORD = re.compile(r"\bswitch\s*\(")


def switch_blocks(text, start, end):
    """Offset just past the `{` of each `switch (...) {` that starts in text[start:end], with any parentheses inside."""
    for m in SWITCH_KEYWORD.finditer(text, start, end):
        depth, i = 1, m.end()
        while i < len(text) and depth:
            depth += {"(": 1, ")": -1}.get(text[i], 0)
            i += 1
        brace = re.compile(r"\s*\{").match(text, i)
        if not depth and brace:
            yield brace.end()


def block_end(text, start):
    """The offset just past the brace that closes the block opened right before `start`."""
    depth, end = 1, start
    while end < len(text) and depth:
        depth += {"{": 1, "}": -1}.get(text[end], 0)
        end += 1
    return end


def env_literals(text):
    """(offset, literal) of each environment name compared to a literal in a TypeScript source."""
    found = []
    for pattern in ENV_FORMS:
        for m in pattern.finditer(text):
            if env_identifier(text, m):
                found.append((m.start("lit"), m.group("lit")))
    for m in ENV_ARRAY.finditer(text):
        if env_identifier(text, m):
            found += [(m.start("list") + lit.start("lit"), lit.group("lit"))
                      for lit in ANY_LITERAL.finditer(m.group("list"))]
    for m in ENV_SWITCH.finditer(text):
        if not env_identifier(text, m):
            continue
        end = block_end(text, m.end())
        nested = [(b, block_end(text, b)) for b in switch_blocks(text, m.end(), end)]
        found += [(c.start("lit"), c.group("lit")) for c in CASE.finditer(text, m.end(), end)
                  if not any(a <= c.start() < b for a, b in nested)]   # a nested switch owns its cases
    return [(o, lit) for o, lit in found if lit and "${" not in lit]


# --- scanning ---------------------------------------------------------------------------------------------------
def scan_line(path, line):
    """Yields (rule, text) for each finding on one line."""
    line = GH_EXPR.sub("<expr>", line)
    spans = url_spans(line)
    code = path.endswith(CODE_EXT)

    for _, _, _, finding in spans:
        if finding:
            yield "url-host", finding

    for m in EMAIL.finditer(line):
        if any(s <= m.start() < e for s, e, _, _ in spans):
            continue  # URL userinfo: the url-host rule reports the host only, never the credentials
        local, domain = m.group("local"), m.group("domain")
        if domain.lower() == "gserviceaccount.com" or domain.lower().endswith(".gserviceaccount.com"):
            if not sa_is_placeholder(local, domain):
                yield "sa-email", m.group(0)
            continue
        if line[m.end():m.end() + 1] == ":":             # SSH remote, user@host:owner/repo
            finding = host_finding(domain, "/" + re.match(r"[^\s\"'`]*", line[m.end() + 1:]).group(0))
            if finding:
                yield "url-host", finding
            continue
        if domain.lower() in NOREPLY_DOMAINS and entirely_placeholder(local):
            continue                                  # a per-user noreply template, e.g. <expr>@users.noreply.github.com
        if not entirely_placeholder(domain) and not reserved_host(as_literal(domain).lower()):
            yield "email", m.group(0)

    for pattern, kind in PROJECT_CONTEXTS:
        for m in pattern.finditer(line):
            v = context_value(m, kind, line, code)
            if v is None:
                continue
            literal = as_literal(v)
            if literal.isdigit():
                if kind != "key" or re.search(r"(?i)num", m.group("key")):
                    yield "gcp-project-number", v
            elif PROJECT_ID.match(literal):
                yield "gcp-project-id", v
    for pattern, kind in ORG_CONTEXTS:
        for m in pattern.finditer(line):
            v = context_value(m, kind, line, code)
            if v is not None:
                yield "org-name", v
    for s, e, _, _ in spans:                            # API paths: https://<host>/api/…/organizations/<org>
        url_text = line[s:e]
        if not API_PATH.search(url_text):
            continue
        for m in URL_RESOURCE.finditer(url_text):
            v = m.group("v")
            if v.startswith("-") or entirely_placeholder(v):
                continue
            literal = as_literal(v)
            if m.group("kind") == "organizations":
                yield "org-name", v
            elif literal.isdigit():
                yield "gcp-project-number", v
            elif PROJECT_ID.match(literal):
                yield "gcp-project-id", v


def scan_text(path, text):
    """Yields (line number, rule, text) for each distinct finding of a file."""
    seen = set()
    for no, line in enumerate(text.splitlines(), 1):
        for rule, found in scan_line(path, line):
            if (no, rule, found) not in seen:
                seen.add((no, rule, found))
                yield no, rule, found
    if PLUGIN_SRC.match(path) and not TEST_FILE.search(path):
        for offset, lit in sorted(env_literals(text)):
            no = text.count("\n", 0, offset) + 1
            if (no, "env-literal", lit) not in seen:
                seen.add((no, "env-literal", lit))
                yield no, "env-literal", lit


# --- files and allow-list ---------------------------------------------------------------------------------------
BINARY_EXT = (".svg", ".excalidraw", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".webp", ".pdf", ".woff", ".woff2",
              ".ttf", ".otf", ".zip", ".gz", ".tgz", ".jar", ".pyc")
LOCKFILES = {"yarn.lock", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml"}
BUILD_DIR = re.compile(r"^(?:(?:plugins|packages)/[^/]+/)?(?:dist|dist-types|coverage|node_modules)/")
SKIP_ORDER = [
    ".harness/ (vendored Belayline harness)",
    ".yarn/releases/ (vendored Yarn release, see .yarnrc.yml yarnPath)",
    ".claude/ files listed in .harness/lock (harness-managed copies)",
    "drawings and binaries (*.svg, *.excalidraw, images, fonts, archives, *.pyc)",
    "lockfiles (yarn.lock, package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml)",
    "build output at the repository or package root (dist/, dist-types/, coverage/, node_modules/)",
    "the allow-list itself",
]


def list_files(root):
    if (root / ".git").exists():
        proc = subprocess.run(["git", "-C", str(root), "ls-files", "-z", "--cached", "--others",
                               "--exclude-standard"], capture_output=True, check=False)
        if proc.returncode == 0:
            names = sorted({n for n in proc.stdout.decode("utf-8", "surrogateescape").split("\0") if n})
            return [n for n in names if (root / n).is_file()]
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*")
                  if p.is_file() and ".git" not in p.relative_to(root).parts)


def harness_managed(root):
    """The `.claude/` copies the harness sync wrote (a lock row elsewhere exempts nothing).
    Raises OSError or UnicodeDecodeError when the lock cannot be read: the caller reports INCOMPLETE."""
    lock = root / ".harness" / "lock"
    if not lock.is_file():
        return set()
    paths = set()
    for row in lock.read_text(encoding="utf-8").splitlines():
        cols = row.split("\t")
        if len(cols) == 3 and cols[0] == "file" and cols[2].startswith(".claude/"):
            paths.add(cols[2])
    return paths


def skip_reason(path, managed, allowlist_rel):
    if path.startswith(".harness/"):
        return SKIP_ORDER[0]
    if path.startswith(".yarn/releases/"):
        return SKIP_ORDER[1]
    if path in managed:
        return SKIP_ORDER[2]
    if path.lower().endswith(BINARY_EXT):
        return SKIP_ORDER[3]
    if path.rsplit("/", 1)[-1] in LOCKFILES:
        return SKIP_ORDER[4]
    if BUILD_DIR.match(path):
        return SKIP_ORDER[5]
    if path == allowlist_rel:
        return SKIP_ORDER[6]
    return None


ENTRY = re.compile(r"^(?P<rule>\S+)\s+(?P<glob>\S+)\s+(?P<text>\S+)\s+#\s*(?P<reason>\S.*)$")


def read_allowlist(path):
    entries, errors = [], []
    if not path.is_file():
        return entries, errors
    for no, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        m = ENTRY.match(line)
        if not m:
            what = "missing reason (`# <why>`)" if len(line.split()) == 3 and "#" not in line else \
                "malformed (expected `rule-id  path-glob  exact-text  # reason`)"
            errors.append(f"{path.name}:{no}: {what}: {line}")
            continue
        if m.group("rule") not in RULES:
            errors.append(f"{path.name}:{no}: unknown rule {m.group('rule')} (rules: {', '.join(RULES)})")
            continue
        entries.append({"no": no, "rule": m.group("rule"), "glob": m.group("glob"), "text": m.group("text"),
                        "used": 0})
    return entries, errors


def allowed(entries, rule, path, text):
    hit = False
    for e in entries:
        if e["rule"] == rule and e["text"] == text and fnmatch.fnmatchcase(path, e["glob"]):
            e["used"] += 1
            hit = True
    return hit


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", default=None, help="repository to scan (default: git top level, else .)")
    parser.add_argument("--allowlist", default=None, help="default: <root>/scripts/genericity-allowlist.txt")
    args = parser.parse_args(argv)
    if args.root:
        root = pathlib.Path(args.root).resolve()
    else:
        top = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=False)
        root = pathlib.Path(top.stdout.strip() if top.returncode == 0 else ".").resolve()
    allow_path = pathlib.Path(args.allowlist).resolve() if args.allowlist else \
        root / "scripts" / "genericity-allowlist.txt"
    try:
        allowlist_rel = allow_path.relative_to(root).as_posix()
    except ValueError:
        allowlist_rel = None

    unreadable, metadata_unreadable = [], False
    try:
        entries, errors = read_allowlist(allow_path)
    except (OSError, UnicodeDecodeError) as exc:
        entries, errors = [], []
        unreadable.append(f"{allow_path.name}: {exc.__class__.__name__}")
        metadata_unreadable = True
    try:
        managed = harness_managed(root)
    except (OSError, UnicodeDecodeError) as exc:
        managed = set()
        unreadable.append(f".harness/lock: {exc.__class__.__name__}")
        metadata_unreadable = True
    skipped = {label: 0 for label in SKIP_ORDER}
    findings, scanned = [], 0
    for path in list_files(root):
        reason = skip_reason(path, managed, allowlist_rel)
        if reason:
            skipped[reason] += 1
            continue
        try:
            text = (root / path).read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            unreadable.append(f"{path}: {exc.__class__.__name__}")
            continue
        scanned += 1
        for no, rule, found in scan_text(path, text):
            if not allowed(entries, rule, path, found):
                findings.append(f"{path}:{no}: [{rule}] {found} -> {HINTS[rule]}")

    if not unreadable:
        errors += [f"{allow_path.name}:{e['no']}: stale entry (matches nothing): {e['rule']}  {e['glob']}  {e['text']}"
                   for e in entries if not e["used"]]

    for f in findings:
        print(f)
    for e in errors:
        print(e)
    for u in unreadable:
        print(f"cannot read or decode: {u}")
    print(f"\n== genericity-check summary ==\n  scanned: {scanned} files; allow-list: {len(entries)} entries")
    print("  not scanned:")
    for label in SKIP_ORDER:
        print(f"    {skipped[label]:4d}  {label}")
    if metadata_unreadable:
        # Without the allow-list or the lock, findings may be false positives: the run proves nothing either way.
        print(f"Result: INCOMPLETE (allow-list or .harness/lock unreadable; {len(findings)} findings unverified)")
        return 2
    if findings or errors:
        print(f"Result: FAILED ({len(findings)} findings, {len(errors)} allow-list errors)")
        return 1
    if unreadable:
        print(f"Result: INCOMPLETE ({len(unreadable)} files could not be read; not reported as clean)")
        return 2
    print("Result: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
