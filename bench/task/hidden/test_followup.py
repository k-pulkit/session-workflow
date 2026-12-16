import json, os, unittest
from jobq import Queue
from test_build import Base


class Followup(Base):
    def test_limit_blocks_then_frees_at_the_edge(self):
        self.q.limit("a", 2, 10); [self.q.put("a", i) for i in range(3)]; self.assertIsNotNone(self.q.take()); self.c.t += 4; self.assertIsNotNone(self.q.take())
        self.c.t = 1009.99; self.assertIsNone(self.q.take()); self.c.t = 1010.0; self.assertIsNotNone(self.q.take()); self.assertIsNone(self.q.take())
    def test_other_kind_goes_first(self):
        self.q.limit("a", 1, 10); self.q.put("a", 1, priority=9); self.q.put("a", 2, priority=9); b = self.q.put("b", 3); self.q.take(); self.assertEqual(self.q.take()["id"], b)
    def test_retries_count(self):
        self.q.limit("a", 1, 100); self.q.put("a", 1); j = self.q.take(); self.q.fail(j["id"], j["token"]); self.c.t += 10; self.assertIsNone(self.q.take()); self.c.t = 1100.0; self.assertEqual(self.q.take()["attempt"], 2)
    def test_takes_before_the_limit_count(self):
        self.q.put("a", 1); self.q.put("a", 2); j = self.q.take(); self.q.done(j["id"], j["token"]); self.q.limit("a", 1, 10); self.assertIsNone(self.q.take()); self.c.t += 10; self.assertIsNotNone(self.q.take())
    def test_replace_with_longer_window_still_counts(self):
        self.q.limit("a", 1, 5); self.q.put("a", 1); self.q.put("a", 2); self.q.take(); self.c.t += 6; self.q.limit("a", 1, 60); self.assertIsNone(self.q.take())
    def test_remove_and_list(self):
        self.q.limit("a", 1, 10); self.q.limit("b", 3, 2.5); self.assertEqual(self.q.limits(), {"a": {"n": 1, "per": 10}, "b": {"n": 3, "per": 2.5}}); self.q.limit("a", None); self.assertEqual(list(self.q.limits()), ["b"]); self.q.limit("nope", None)
    def test_bad_args(self):
        for a in ((0, 10), (1, 0), (1, -1)):
            with self.assertRaises(ValueError): self.q.limit("a", *a)
    def test_shared_between_connections(self):
        self.q.limit("a", 1, 10); self.q.put("a", 1); self.q.put("a", 2); r = Queue(self.path, clock=self.c); self.assertIsNotNone(r.take()); self.assertIsNone(self.q.take())
    def test_with_kinds(self):
        self.q.limit("a", 1, 10); self.q.put("a", 1); self.q.put("a", 2); self.q.put("b", 3); self.q.take(kinds=["a"]); self.assertIsNone(self.q.take(kinds=["a"])); self.assertIsNotNone(self.q.take(kinds=["a", "b"]))
    def test_expired_last_attempt_still_dies_while_limited(self):
        self.q.limit("a", 1, 100); self.q.put("a", 1, max_attempts=1); self.q.take(lease=5); self.c.t += 5; self.assertIsNone(self.q.take()); self.assertEqual(self.q.stats()["dead"], 1)
    def test_cli(self):
        self.assertEqual(self.cli("limit", "a", "2", "10").stdout, ""); self.assertEqual(json.loads(self.cli("limits").stdout), {"a": {"n": 2, "per": 10}}); self.cli("limit", "a", "none"); self.assertEqual(json.loads(self.cli("limits").stdout), {})
        r = self.cli("limit", "a", "0", "10"); self.assertEqual(r.returncode, 1); self.assertNotIn("Traceback", r.stderr)
