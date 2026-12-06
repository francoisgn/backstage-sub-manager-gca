"""Tests of scripts/generated-check.cjs, the slot for generated-file checks of the `node` job (issue #8).

The script runs every script of the root package.json named `check:generated:*` (a future `schemas:check`, API
reports...) through `yarn run <name>`, runs all of them even when one fails, and fails if any did. Each test builds a
throwaway root with its own package.json and a fake `yarn` first on PATH (it runs the script body with sh, and records
its arguments); no real yarn and no network are needed. Usage: `python3 -m unittest discover -s scripts/tests`.
"""
import json
import os
import pathlib
import shutil
import stat
import subprocess
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "generated-check.cjs"

FAKE_RUN = """\
if [ "$1" != run ]; then echo "fake yarn: unexpected args $*" >&2; exit 99; fi
echo "$@" >> "$FAKE_YARN_LOG"
cmd=$(node -p "require('./package.json').scripts[process.argv[1]]" "$2")
sh -c "$cmd"
"""


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class GeneratedCheckCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = pathlib.Path(self._tmp.name)
        self.log = self.root / "yarn.log"
        self.bin = self.root / "bin"
        self.bin.mkdir()
        fake = self.bin / "yarn"
        fake.write_text("#!/bin/sh\n" + FAKE_RUN)
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)

    def run_check(self, scripts, path=None):
        manifest = {"name": "root", "scripts": scripts}
        return self.run_manifest(manifest, path)

    def run_manifest(self, manifest, path=None):
        (self.root / "package.json").write_text(json.dumps(manifest))
        env = {**os.environ, "FAKE_YARN_LOG": str(self.log)}
        env["PATH"] = path if path is not None else f"{self.bin}{os.pathsep}{env['PATH']}"
        return subprocess.run(
            [shutil.which("node"), str(SCRIPT), "--root", str(self.root)],
            capture_output=True, text=True, timeout=60, env=env,
        )

    def test_each_check_goes_through_yarn_run(self):
        r = self.run_check({"check:generated:schemas": "true", "check:generated:api": "true"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(
            self.log.read_text().split("\n")[:-1], ["run check:generated:schemas", "run check:generated:api"]
        )

    def test_without_a_yarn_command_the_committed_release_runs(self):
        release = self.root / ".yarn" / "releases"
        release.mkdir(parents=True)
        (release / "yarn-9.9.9.cjs").write_text(
            "require('node:fs').appendFileSync(process.env.FAKE_YARN_LOG, process.argv.slice(2).join(' ') + '\\n');"
        )
        empty = self.root / "empty"
        empty.mkdir()
        r = self.run_check({"check:generated:a": "true"}, path=str(empty))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.log.read_text(), "run check:generated:a\n")

    def test_without_yarn_and_without_a_release_fails(self):
        empty = self.root / "empty"
        empty.mkdir()
        r = self.run_check({"check:generated:a": "true"}, path=str(empty))
        self.assertEqual(r.returncode, 1)
        self.assertIn("yarn", r.stderr)

    def test_a_scripts_field_that_is_not_an_object_fails(self):
        for bad in ("tsc", ["check:generated:a"], 3, None):
            with self.subTest(scripts=bad):
                r = self.run_manifest({"name": "root", "scripts": bad})
                self.assertEqual(r.returncode, 1, r.stdout)
                self.assertIn("scripts", r.stderr)

    def test_a_spawn_error_is_printed_not_called_a_signal(self):
        # A `yarn` that is not executable: spawn fails with EACCES (res.status is null, res.signal is null).
        (self.bin / "yarn").chmod(0o644)
        r = self.run_check({"check:generated:a": "true"}, path=str(self.bin))
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertNotIn("signal null", r.stderr)
        self.assertRegex(r.stderr, r"EACCES|ENOENT|permission")

    def test_no_registered_check_is_ok_and_says_so(self):
        r = self.run_check({"tsc": "tsc", "check:generated": "x"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no generated-file check registered", r.stdout)

    def test_passing_checks_run_and_are_listed(self):
        r = self.run_check({"check:generated:schemas": "true", "check:generated:api": "true"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("check:generated:schemas", r.stdout)
        self.assertIn("check:generated:api", r.stdout)

    def test_a_failing_check_fails_but_the_others_still_run(self):
        marker = self.root / "ran-after"
        r = self.run_check(
            {
                "check:generated:a": "exit 3",
                "check:generated:b": f"touch '{marker}'",
            }
        )
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertTrue(marker.exists(), "the check after the failing one did not run")
        self.assertIn("check:generated:a", r.stderr)
        self.assertIn("exit 3", r.stderr)

    def test_missing_package_json_fails(self):
        r = subprocess.run(
            [shutil.which("node"), str(SCRIPT), "--root", str(self.root)], capture_output=True, text=True, timeout=60
        )
        self.assertEqual(r.returncode, 1)
        self.assertIn("package.json", r.stderr)


if __name__ == "__main__":
    unittest.main()
