import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from app import database
from app.database import get_db
from app.routes_get import fetch_all_data
from app.routes_post import handle_post
from app.routes_update_delete import handle_delete, handle_put


class SceneFlowTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path_patch = patch.object(
            database, "DB_PATH", self.temp_dir.name + "\\test.db"
        )
        self.db_path_patch.start()
        database.init_db()

        with get_db() as conn:
            campaign_id = conn.execute(
                "INSERT INTO campaigns (name) VALUES (?)", ("Teste",)
            ).lastrowid
            self.scene_id = conn.execute(
                "INSERT INTO scenes (campaign_id, title) VALUES (?, ?)",
                (campaign_id, "Cena 1"),
            ).lastrowid
            self.other_scene_id = conn.execute(
                "INSERT INTO scenes (campaign_id, title) VALUES (?, ?)",
                (campaign_id, "Cena 2"),
            ).lastrowid
            self.step_id = conn.execute(
                "INSERT INTO scene_steps (scene_id, title) VALUES (?, ?)",
                (self.scene_id, "Etapa 1"),
            ).lastrowid
            self.other_step_id = conn.execute(
                "INSERT INTO scene_steps (scene_id, title) VALUES (?, ?)",
                (self.other_scene_id, "Etapa 2"),
            ).lastrowid
            self.poi_id = conn.execute(
                "INSERT INTO pois (scene_id, step_id, title) VALUES (?, ?, ?)",
                (self.scene_id, self.step_id, "Ponto 1"),
            ).lastrowid
            self.other_poi_id = conn.execute(
                "INSERT INTO pois (scene_id, step_id, title) VALUES (?, ?, ?)",
                (self.other_scene_id, self.other_step_id, "Ponto 2"),
            ).lastrowid

    def tearDown(self):
        self.db_path_patch.stop()
        self.temp_dir.cleanup()

    def test_creation_rejects_parent_ids_from_other_scenes(self):
        with self.assertRaises(ValueError):
            handle_post(
                "/api/pois",
                {
                    "scene_id": self.scene_id,
                    "step_id": self.other_step_id,
                    "title": "Inválido",
                },
            )

        with self.assertRaises(ValueError):
            handle_post(
                "/api/tests",
                {
                    "scene_id": self.scene_id,
                    "step_id": self.step_id,
                    "poi_id": self.other_poi_id,
                    "situation": "Inválido",
                },
            )

        with self.assertRaises(ValueError):
            handle_post(
                "/api/items",
                {
                    "scene_id": self.scene_id,
                    "poi_id": self.other_poi_id,
                    "name": "Inválido",
                },
            )

    def test_new_tests_and_items_require_a_valid_poi(self):
        with self.assertRaises(ValueError):
            handle_post(
                "/api/tests",
                {
                    "scene_id": self.scene_id,
                    "step_id": self.step_id,
                    "situation": "Sem ponto",
                },
            )
        with self.assertRaises(ValueError):
            handle_post(
                "/api/items",
                {"scene_id": self.scene_id, "name": "Sem ponto"},
            )

        test_result = handle_post(
            "/api/tests",
            {
                "scene_id": self.scene_id,
                "step_id": self.step_id,
                "poi_id": self.poi_id,
                "situation": "Teste válido",
            },
        )
        item_result = handle_post(
            "/api/items",
            {
                "scene_id": self.scene_id,
                "poi_id": self.poi_id,
                "name": "Item válido",
            },
        )
        self.assertEqual(test_result[1], 201)
        self.assertEqual(item_result[1], 201)

    def test_items_can_be_direct_or_associated_with_multiple_tests(self):
        test_ids = []
        for situation in ("Teste A", "Teste B"):
            result = handle_post(
                "/api/tests",
                {
                    "scene_id": self.scene_id,
                    "step_id": self.step_id,
                    "poi_id": self.poi_id,
                    "situation": situation,
                },
            )
            test_ids.append(result[0]["id"])

        item_result = handle_post(
            "/api/items",
            {
                "scene_id": self.scene_id,
                "poi_id": self.poi_id,
                "name": "Pista compartilhada",
                "test_ids": test_ids,
            },
        )
        item_id = item_result[0]["id"]

        with get_db() as conn:
            linked_test_ids = [
                row["test_id"]
                for row in conn.execute(
                    "SELECT test_id FROM item_tests WHERE item_id = ? ORDER BY test_id",
                    (item_id,),
                ).fetchall()
            ]
        self.assertEqual(linked_test_ids, sorted(test_ids))
        self.assertEqual(
            fetch_all_data()["item_tests"],
            [
                {"item_id": item_id, "test_id": test_id}
                for test_id in sorted(test_ids)
            ],
        )

        handle_delete(f"/api/tests/{test_ids[0]}")
        with get_db() as conn:
            remaining_item = conn.execute(
                "SELECT id FROM items WHERE id = ?", (item_id,)
            ).fetchone()
            remaining_links = conn.execute(
                "SELECT test_id FROM item_tests WHERE item_id = ?", (item_id,)
            ).fetchall()
        self.assertIsNotNone(remaining_item)
        self.assertEqual([row["test_id"] for row in remaining_links], [test_ids[1]])

        self.assertEqual(
            handle_put(f"/api/items/{item_id}", {"test_ids": []})[1],
            200,
        )
        with get_db() as conn:
            link_count = conn.execute(
                "SELECT COUNT(*) AS count FROM item_tests WHERE item_id = ?",
                (item_id,),
            ).fetchone()["count"]
        self.assertEqual(link_count, 0)

    def test_item_test_links_reject_tests_from_another_poi(self):
        other_test = handle_post(
            "/api/tests",
            {
                "scene_id": self.other_scene_id,
                "step_id": self.other_step_id,
                "poi_id": self.other_poi_id,
                "situation": "Outro ponto",
            },
        )[0]["id"]

        with self.assertRaises(ValueError):
            handle_post(
                "/api/items",
                {
                    "scene_id": self.scene_id,
                    "poi_id": self.poi_id,
                    "name": "Pista inválida",
                    "test_ids": [other_test],
                },
            )

        item_id = handle_post(
            "/api/items",
            {
                "scene_id": self.scene_id,
                "poi_id": self.poi_id,
                "name": "Pista",
            },
        )[0]["id"]
        with self.assertRaises(ValueError):
            handle_put(f"/api/items/{item_id}", {"test_ids": [other_test]})

    def test_database_guards_item_test_links(self):
        test_id = handle_post(
            "/api/tests",
            {
                "scene_id": self.scene_id,
                "step_id": self.step_id,
                "poi_id": self.poi_id,
                "situation": "Teste",
            },
        )[0]["id"]
        item_id = handle_post(
            "/api/items",
            {
                "scene_id": self.scene_id,
                "poi_id": self.poi_id,
                "name": "Item",
            },
        )[0]["id"]
        other_test_id = handle_post(
            "/api/tests",
            {
                "scene_id": self.other_scene_id,
                "step_id": self.other_step_id,
                "poi_id": self.other_poi_id,
                "situation": "Outro teste",
            },
        )[0]["id"]

        with self.assertRaises(sqlite3.IntegrityError):
            with get_db() as conn:
                conn.execute(
                    "INSERT INTO item_tests (item_id, test_id) VALUES (?, ?)",
                    (item_id, other_test_id),
                )

        with get_db() as conn:
            conn.execute(
                "INSERT INTO item_tests (item_id, test_id) VALUES (?, ?)",
                (item_id, test_id),
            )

    def test_updates_reject_cross_scene_poi_links(self):
        test_result = handle_post(
            "/api/tests",
            {
                "scene_id": self.scene_id,
                "step_id": self.step_id,
                "poi_id": self.poi_id,
                "situation": "Teste válido",
            },
        )
        with self.assertRaises(ValueError):
            handle_put(
                f"/api/tests/{test_result[0]['id']}",
                {
                    "poi_id": self.other_poi_id,
                    "step_id": self.step_id,
                },
            )

    def test_database_guards_cross_scene_references(self):
        with self.assertRaises(sqlite3.IntegrityError):
            with get_db() as conn:
                conn.execute(
                    "INSERT INTO pois (scene_id, step_id, title) VALUES (?, ?, ?)",
                    (self.scene_id, self.other_step_id, "Inválido"),
                )

        with self.assertRaises(sqlite3.IntegrityError):
            with get_db() as conn:
                conn.execute(
                    """INSERT INTO items (scene_id, poi_id, name)
                       VALUES (?, ?, ?)""",
                    (self.scene_id, self.other_poi_id, "Inválido"),
                )

    def test_npc_presence_can_be_scene_wide_or_step_specific(self):
        npc_result = handle_post(
            "/api/npcs",
            {
                "scene_id": self.scene_id,
                "name": "NPC",
                "appearance_mode": "steps",
                "step_ids": [self.step_id],
            },
        )
        npc_id = npc_result[0]["id"]

        with get_db() as conn:
            self.assertEqual(
                conn.execute(
                    "SELECT appearance_mode FROM npcs WHERE id = ?", (npc_id,)
                ).fetchone()["appearance_mode"],
                "steps",
            )
            self.assertEqual(
                conn.execute(
                    "SELECT step_id FROM npc_step_appearances WHERE npc_id = ?",
                    (npc_id,),
                ).fetchone()["step_id"],
                self.step_id,
            )

        with self.assertRaises(ValueError):
            handle_put(
                f"/api/npcs/{npc_id}",
                {
                    "appearance_mode": "steps",
                    "step_ids": [self.other_step_id],
                },
            )

        handle_delete(f"/api/scene_steps/{self.step_id}")

        with get_db() as conn:
            npc = conn.execute(
                "SELECT appearance_mode FROM npcs WHERE id = ?", (npc_id,)
            ).fetchone()
            appearances = conn.execute(
                "SELECT COUNT(*) AS count FROM npc_step_appearances WHERE npc_id = ?",
                (npc_id,),
            ).fetchone()["count"]
        self.assertEqual(npc["appearance_mode"], "steps")
        self.assertEqual(appearances, 0)
        self.assertEqual(
            handle_put(
                f"/api/npcs/{npc_id}",
                {"appearance_mode": "scene", "step_ids": []},
            )[1],
            200,
        )

    def test_import_does_not_move_unassigned_pois_to_first_step(self):
        result = handle_post(
            "/api/campaigns/import",
            {
                "name": "Importada",
                "scenes": [
                    {
                        "id": 10,
                        "title": "Cena importada",
                        "steps": [{"id": 11, "title": "Etapa importada"}],
                        "pois": [
                            {
                                "id": 12,
                                "step_id": 999,
                                "title": "Ponto sem etapa",
                            }
                        ],
                        "tests": [
                            {
                                "id": 13,
                                "step_id": 11,
                                "poi_id": 999,
                                "situation": "Teste sem ponto",
                            }
                        ],
                        "items": [
                            {"id": 14, "poi_id": 999, "name": "Item sem ponto"}
                        ],
                        "npcs": [
                            {
                                "name": "NPC da etapa",
                                "appearance_mode": "steps",
                                "step_ids": [11],
                            }
                        ],
                    }
                ],
            },
        )
        self.assertEqual(result[1], 201)

        with get_db() as conn:
            poi = conn.execute(
                "SELECT step_id FROM pois WHERE title = ?",
                ("Ponto sem etapa",),
            ).fetchone()
            test = conn.execute(
                "SELECT poi_id, step_id FROM tests WHERE situation = ?",
                ("Teste sem ponto",),
            ).fetchone()
            item = conn.execute(
                "SELECT poi_id FROM items WHERE name = ?",
                ("Item sem ponto",),
            ).fetchone()
            npc = conn.execute(
                """SELECT npcs.appearance_mode, npc_step_appearances.step_id
                   FROM npcs
                   LEFT JOIN npc_step_appearances ON npc_step_appearances.npc_id = npcs.id
                   WHERE npcs.name = ?""",
                ("NPC da etapa",),
            ).fetchone()
        self.assertIsNone(poi["step_id"])
        self.assertIsNone(test["poi_id"])
        self.assertIsNotNone(test["step_id"])
        self.assertIsNone(item["poi_id"])
        self.assertEqual(npc["appearance_mode"], "steps")
        self.assertIsNotNone(npc["step_id"])

    def test_import_remaps_item_test_links(self):
        result = handle_post(
            "/api/campaigns/import",
            {
                "name": "Importada com itens",
                "scenes": [
                    {
                        "id": 101,
                        "title": "Cena",
                        "steps": [{"id": 102, "title": "Etapa"}],
                        "pois": [{"id": 103, "step_id": 102, "title": "Arquivo"}],
                        "tests": [
                            {
                                "id": 104,
                                "step_id": 102,
                                "poi_id": 103,
                                "situation": "Investigar documento",
                            }
                        ],
                        "items": [
                            {
                                "id": 105,
                                "poi_id": 103,
                                "name": "Documento",
                                "test_ids": [104],
                            }
                        ],
                    }
                ],
            },
        )
        self.assertEqual(result[1], 201)

        with get_db() as conn:
            association = conn.execute(
                """SELECT item_tests.item_id, item_tests.test_id
                   FROM item_tests
                   JOIN items ON items.id = item_tests.item_id
                   WHERE items.name = ?""",
                ("Documento",),
            ).fetchone()
            item = conn.execute(
                "SELECT id, poi_id FROM items WHERE name = ?", ("Documento",)
            ).fetchone()
            test = conn.execute(
                "SELECT id, poi_id FROM tests WHERE situation = ?",
                ("Investigar documento",),
            ).fetchone()
        self.assertEqual(association["item_id"], item["id"])
        self.assertEqual(association["test_id"], test["id"])
        self.assertEqual(item["poi_id"], test["poi_id"])

    def test_import_preserves_npc_stats_and_returns_reference_maps(self):
        result = handle_post(
            "/api/campaigns/import",
            {
                "name": "Importada com estado de combate",
                "agents": [{"id": 201, "name": "Agente"}],
                "scenes": [
                    {
                        "id": 202,
                        "title": "Cena",
                        "steps": [{"id": 203, "title": "Etapa"}],
                        "tests": [
                            {
                                "id": 204,
                                "step_id": 203,
                                "situation": "Investigar",
                            }
                        ],
                        "npcs": [
                            {
                                "id": 205,
                                "name": "Ameaça",
                                "stats": "Dados extras da ameaça",
                            }
                        ],
                    }
                ],
            },
        )
        self.assertEqual(result[1], 201)
        self.assertGreater(result[0]["id_maps"]["agents"][201], 0)
        self.assertGreater(result[0]["id_maps"]["tests"][204], 0)
        self.assertGreater(result[0]["id_maps"]["npcs"][205], 0)

        with get_db() as conn:
            npc = conn.execute(
                "SELECT id, stats FROM npcs WHERE name = ?", ("Ameaça",)
            ).fetchone()
            agent = conn.execute(
                "SELECT id FROM agents WHERE name = ?", ("Agente",)
            ).fetchone()
            test = conn.execute(
                "SELECT id FROM tests WHERE situation = ?", ("Investigar",)
            ).fetchone()
        self.assertEqual(result[0]["id_maps"]["agents"][201], agent["id"])
        self.assertEqual(result[0]["id_maps"]["tests"][204], test["id"])
        self.assertEqual(result[0]["id_maps"]["npcs"][205], npc["id"])
        self.assertEqual(npc["stats"], "Dados extras da ameaça")


if __name__ == "__main__":
    unittest.main()
