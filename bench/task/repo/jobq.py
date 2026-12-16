"""A tiny job queue on SQLite. One process at a time; a job is gone once it is taken."""
import json
import sqlite3


class Queue:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.execute("CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, kind TEXT, payload TEXT)")
        self.db.commit()

    def put(self, kind, payload):
        cur = self.db.execute("INSERT INTO jobs (kind, payload) VALUES (?, ?)", (kind, json.dumps(payload)))
        self.db.commit()
        return cur.lastrowid

    def take(self):
        row = self.db.execute("SELECT id, kind, payload FROM jobs ORDER BY id LIMIT 1").fetchone()
        if row is None:
            return None
        self.db.execute("DELETE FROM jobs WHERE id = ?", (row[0],))
        self.db.commit()
        return {"id": row[0], "kind": row[1], "payload": json.loads(row[2])}
