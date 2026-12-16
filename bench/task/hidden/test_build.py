import json, multiprocessing, os, sqlite3, subprocess, sys, tempfile, unittest
import jobq
from jobq import LeaseLost, Queue


class Clock:
    t = 1000.0
    def __call__(self): return self.t


def drain(path, out):
    q = Queue(path); got = []
    while (j := q.take(lease=60)) is not None:
        got.append(j["id"]); q.done(j["id"], j["token"])
    out.put(got)


class Base(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.TemporaryDirectory(); self.addCleanup(self.d.cleanup)
        self.path = os.path.join(self.d.name, "q.db"); self.c = Clock(); self.q = Queue(self.path, clock=self.c)
    def cli(self, *a):
        return subprocess.run([sys.executable, os.path.abspath(jobq.__file__), self.path, *a], capture_output=True, text=True)


class Build(Base):
    def test_priority_then_age(self):
        a = self.q.put("k", 1); b = self.q.put("k", 2, priority=5); c = self.q.put("k", 3, priority=5)
        self.assertEqual([self.q.take()["id"] for _ in range(3)], [b, c, a])
    def test_delay_boundary(self):
        self.q.put("k", 1, delay=10); self.c.t += 9.99; self.assertIsNone(self.q.take()); self.c.t = 1010.0; self.assertIsNotNone(self.q.take())
    def test_key_idempotent_waiting_and_leased(self):
        a = self.q.put("k", 1, key="x"); self.assertEqual(self.q.put("k", 2, key="x"), a)
        j = self.q.take(); self.assertEqual(self.q.put("k", 2, key="x"), a); self.q.done(j["id"], j["token"])
        self.assertNotEqual(self.q.put("k", 2, key="x"), a); self.assertEqual(self.q.stats()["waiting"], 1)
    def test_key_free_when_lease_expired_dead(self):
        a = self.q.put("k", 1, key="x", max_attempts=1); self.q.take(lease=5); self.c.t += 5
        self.assertNotEqual(self.q.put("k", 2, key="x"), a)
    def test_key_held_when_lease_expired_but_attempts_left(self):
        a = self.q.put("k", 1, key="x"); self.q.take(lease=5); self.c.t += 5; self.assertEqual(self.q.put("k", 2, key="x"), a)
    def test_bad_args(self):
        for kw in ({"max_attempts": 0}, {"delay": -1}):
            with self.assertRaises(ValueError): self.q.put("k", 1, **kw)
    def test_kinds(self):
        self.q.put("a", 1); b = self.q.put("b", 2); self.assertIsNone(self.q.take(kinds=[])); self.assertEqual(self.q.take(kinds=["b", "z"])["id"], b)
    def test_lease_expiry_gives_new_token_and_attempt(self):
        self.q.put("k", 1); a = self.q.take(lease=5); self.assertEqual(a["attempt"], 1); self.c.t += 4.99; self.assertIsNone(self.q.take())
        self.c.t = 1005.0; b = self.q.take(); self.assertEqual(b["attempt"], 2); self.assertNotEqual(a["token"], b["token"])
        with self.assertRaises(LeaseLost): self.q.done(a["id"], a["token"])
    def test_expired_lease_is_lost_even_if_not_retaken(self):
        for op in ("done", "fail", "extend"):
            self.q.put("k", 1); a = self.q.take(lease=5); self.c.t += 5
            with self.assertRaises(LeaseLost): getattr(self.q, op)(a["id"], a["token"])
            b = self.q.take(); self.q.done(b["id"], b["token"])
    def test_expired_last_attempt_is_dead(self):
        self.q.put("k", 1, max_attempts=1); self.q.take(lease=5); self.c.t += 5
        self.assertEqual(self.q.stats(), {"waiting": 0, "leased": 0, "done": 0, "dead": 1}); self.assertIsNone(self.q.take())
        self.assertEqual(self.q.dead()[0]["error"], "lease expired")
    def test_dead_lists_expired_without_a_take(self):
        self.q.put("k", 1, max_attempts=1); self.q.take(lease=5); self.c.t += 5; self.assertEqual(len(self.q.dead()), 1)
    def test_backoff(self):
        self.q.put("k", 1, max_attempts=9)
        for n in range(1, 9):
            j = self.q.take(); self.assertEqual(j["attempt"], n); self.q.fail(j["id"], j["token"], "boom"); w = min(2 ** (n - 1) * 10, 600)
            self.c.t += w - 0.5; self.assertIsNone(self.q.take()); self.c.t += 0.5
        self.assertIsNotNone(self.q.take())
    def test_fail_to_dead_keeps_error(self):
        self.q.put("k", {"a": 1}, max_attempts=1); j = self.q.take(); self.q.fail(j["id"], j["token"], "boom"); d = self.q.dead()[0]
        self.assertEqual((d["id"], d["kind"], d["payload"], d["attempts"], d["error"]), (j["id"], "k", {"a": 1}, 1, "boom"))
    def test_extend(self):
        self.q.put("k", 1); j = self.q.take(lease=5); self.c.t += 4; self.q.extend(j["id"], j["token"], lease=10); self.c.t += 9
        self.assertIsNone(self.q.take()); self.c.t += 1; self.assertIsNotNone(self.q.take())
    def test_extend_can_shorten(self):
        self.q.put("k", 1); j = self.q.take(lease=100); self.q.extend(j["id"], j["token"], lease=1); self.c.t += 1; self.assertIsNotNone(self.q.take())
    def test_stats_expired_counts_waiting(self):
        self.q.put("k", 1); self.q.put("k", 1, delay=99); self.q.take(lease=5); self.c.t += 5; self.assertEqual(self.q.stats(), {"waiting": 2, "leased": 0, "done": 0, "dead": 0})
    def test_double_done(self):
        self.q.put("k", 1); j = self.q.take(); self.q.done(j["id"], j["token"])
        with self.assertRaises(LeaseLost): self.q.done(j["id"], j["token"])
    def test_revive(self):
        self.q.put("k", 1, max_attempts=1); j = self.q.take(); self.q.fail(j["id"], j["token"], "x"); self.q.revive(j["id"])
        self.assertEqual(self.q.take()["attempt"], 1)
        with self.assertRaises(KeyError): self.q.revive(j["id"])
        with self.assertRaises(KeyError): self.q.revive(12345)
    def test_revive_expired(self):
        a = self.q.put("k", 1, max_attempts=1); self.q.take(lease=5); self.c.t += 5; self.q.revive(a); self.assertEqual(self.q.take()["id"], a)
    def test_revive_key_in_use(self):
        a = self.q.put("k", 1, max_attempts=1, key="x"); j = self.q.take(); self.q.fail(a, j["token"]); self.q.put("k", 2, key="x")
        with self.assertRaises(ValueError): self.q.revive(a)
    def test_old_database(self):
        p = os.path.join(self.d.name, "old.db"); db = sqlite3.connect(p); db.execute("CREATE TABLE jobs (id INTEGER PRIMARY KEY, kind TEXT, payload TEXT)")
        db.execute("INSERT INTO jobs (kind, payload) VALUES ('mail', '{\"to\": 1}')"); db.commit(); db.close()
        q = Queue(p, clock=self.c); self.assertEqual(q.stats()["waiting"], 1); j = q.take(); self.assertEqual((j["payload"], j["attempt"]), ({"to": 1}, 1))
        q.fail(j["id"], j["token"]); self.c.t += 10; j = q.take(); q.fail(j["id"], j["token"]); self.c.t += 20; j = q.take(); q.fail(j["id"], j["token"]); self.assertEqual(len(q.dead()), 1)
    def test_processes_never_share_a_job(self):
        q = Queue(self.path); ids = sorted(q.put("k", i) for i in range(120)); out = multiprocessing.get_context("spawn").Queue()
        ps = [multiprocessing.get_context("spawn").Process(target=drain, args=(self.path, out)) for _ in range(4)]
        [p.start() for p in ps]; got = [x for _ in ps for x in out.get(timeout=60)]; [p.join() for p in ps]; self.assertEqual(sorted(got), ids)
    def test_cli(self):
        r = self.cli("put", "mail", '{"a": 1}', "--priority", "2", "--key", "x"); self.assertEqual(r.returncode, 0, r.stderr); i = int(r.stdout)
        self.assertEqual(int(self.cli("put", "mail", "{}", "--key", "x").stdout), i); self.assertEqual(json.loads(self.cli("stats").stdout)["waiting"], 1)
    def test_cli_errors(self):
        for a in (("put", "mail", "{bad"), ("revive", "99")):
            r = self.cli(*a); self.assertEqual(r.returncode, 1); self.assertEqual(len(r.stderr.strip().splitlines()), 1, r.stderr); self.assertNotIn("Traceback", r.stderr)
    def test_cli_dead_and_revive(self):
        q = Queue(self.path); q.put("k", 1, max_attempts=1); j = q.take(); q.fail(j["id"], j["token"], "x"); lines = self.cli("dead").stdout.splitlines()
        self.assertEqual(json.loads(lines[0])["error"], "x"); r = self.cli("revive", str(j["id"])); self.assertEqual((r.returncode, r.stdout), (0, ""))
