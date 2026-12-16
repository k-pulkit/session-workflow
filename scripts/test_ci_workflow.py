#!/usr/bin/env python3
"""Checks the CI workflow keeps both jobs. Run: python3 -m unittest discover -s scripts -v

Read as text on purpose: the CI runner has no PyYAML.
"""

import unittest
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parent.parent / ".github" / "workflows"
WORKFLOW = WORKFLOWS / "test.yml"
NPM_STEPS = ("npm ci", "npm run typecheck", "npm test", "npm run check:mod", "npm run build")


class CiWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_both_jobs_exist(self):
        for job in ("python:", "session-ui:"):
            self.assertIn(f"\n  {job}\n", self.text, job)

    def test_session_ui_job_runs_every_check(self):
        ui = self.text.split("\n  session-ui:\n", 1)[1]
        for step in NPM_STEPS:
            self.assertIn(f"- run: {step}\n", ui, step)

    def test_test_workflow_is_callable(self):
        self.assertIn("\n  workflow_call:", self.text)


class ReleaseWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.text = (WORKFLOWS / "release.yml").read_text(encoding="utf-8")

    def test_runs_on_version_tags_after_the_tests(self):
        self.assertIn("tags: ['v*']", self.text)
        self.assertIn("uses: ./.github/workflows/test.yml", self.text)
        self.assertIn("needs: test", self.text)

    def test_can_create_a_release_from_the_packed_zip(self):
        self.assertIn("contents: write", self.text)
        self.assertIn("scripts/release.py", self.text)
        self.assertIn("gh release create", self.text)
        for asset in ("dist/*.whl", "dist/requirements.lock"):
            self.assertIn(asset, self.text)


if __name__ == "__main__":
    unittest.main()
