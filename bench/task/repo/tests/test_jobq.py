import os
import tempfile
import unittest

from jobq import Queue


class Basics(unittest.TestCase):
    def test_put_then_take(self):
        with tempfile.TemporaryDirectory() as d:
            q = Queue(os.path.join(d, "q.db"))
            q.put("mail", {"to": "a"})
            self.assertEqual(q.take()["payload"], {"to": "a"})
            self.assertIsNone(q.take())
