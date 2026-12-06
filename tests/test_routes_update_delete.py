import tempfile
import unittest
from unittest.mock import patch

from app import database
from app.routes_update_delete import handle_put, parse_record_route


class UpdateRouteTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path_patch = patch.object(
            database, "DB_PATH", self.temp_dir.name + "\\test.db"
        )
        self.db_path_patch.start()
        database.init_db()
        with database.get_db() as conn:
            self.campaign_id = conn.execute(
                "INSERT INTO campaigns (name) VALUES (?)", ("Antes",)
            ).lastrowid

    def tearDown(self):
        self.db_path_patch.stop()
        self.temp_dir.cleanup()

    def test_record_route_rejects_non_numeric_and_non_positive_ids(self):
        for record_id in ("abc", "0", "-2"):
            with self.subTest(record_id=record_id):
                result = parse_record_route(f"/api/campaigns/{record_id}")
                self.assertEqual(result[2][1], 400)

    def test_update_rejects_unknown_fields_and_accepts_real_columns(self):
        invalid_result = handle_put(
            f"/api/campaigns/{self.campaign_id}",
            {"name; DROP TABLE campaigns;--": "não"},
        )
        self.assertEqual(invalid_result[1], 400)

        valid_result = handle_put(
            f"/api/campaigns/{self.campaign_id}", {"name": "Depois"}
        )
        self.assertEqual(valid_result[1], 200)

        with database.get_db() as conn:
            name = conn.execute(
                "SELECT name FROM campaigns WHERE id = ?", (self.campaign_id,)
            ).fetchone()["name"]
        self.assertEqual(name, "Depois")

    def test_update_requires_an_object_with_fields(self):
        self.assertEqual(
            handle_put(f"/api/campaigns/{self.campaign_id}", [("name", "x")])[1],
            400,
        )
        self.assertEqual(
            handle_put(f"/api/campaigns/{self.campaign_id}", {})[1],
            400,
        )


if __name__ == "__main__":
    unittest.main()
