import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from app import database


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path_patch = patch.object(
            database, "DB_PATH", self.temp_dir.name + "\\test.db"
        )
        self.db_path_patch.start()
        database.init_db()

    def tearDown(self):
        self.db_path_patch.stop()
        self.temp_dir.cleanup()

    def test_connection_commits_and_closes_after_context(self):
        with database.get_db() as conn:
            conn.execute("INSERT INTO campaigns (name) VALUES (?)", ("Teste",))

        with self.assertRaises(sqlite3.ProgrammingError):
            conn.execute("SELECT 1")

        with database.get_db() as conn:
            self.assertEqual(
                conn.execute("SELECT name FROM campaigns").fetchone()["name"],
                "Teste",
            )

    def test_init_db_is_idempotent_and_adds_query_indexes(self):
        database.init_db()

        with database.get_db() as conn:
            indexes = {
                row["name"]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'index'"
                ).fetchall()
            }

        self.assertIn("idx_scenes_campaign_position", indexes)
        self.assertIn("idx_scene_steps_scene_position", indexes)
        self.assertIn("idx_tests_scene_step_poi", indexes)
        self.assertIn("idx_item_tests_test_item", indexes)
        self.assertIn("idx_agents_campaign", indexes)


if __name__ == "__main__":
    unittest.main()
