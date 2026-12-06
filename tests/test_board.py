import base64
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from app import board_relations, database
from app.database import get_db
from app.routes_get import (
    fetch_all_data,
    fetch_board_scene_assets,
    fetch_campaign_board_assets,
    fetch_scene_media,
)
from app.routes_post import handle_post
from app.routes_update_delete import handle_delete, handle_put


PNG_DATA_URL = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/9sAAAAASUVORK5CYII="
)


class BoardTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path_patch = patch.object(
            database, "DB_PATH", self.temp_dir.name + "\\test.db"
        )
        self.db_path_patch.start()
        database.init_db()
        with get_db() as conn:
            self.campaign_id = conn.execute(
                "INSERT INTO campaigns (name) VALUES (?)", ("Campanha",)
            ).lastrowid
            self.other_campaign_id = conn.execute(
                "INSERT INTO campaigns (name) VALUES (?)", ("Outra campanha",)
            ).lastrowid
            self.scene_id = conn.execute(
                "INSERT INTO scenes (campaign_id, title) VALUES (?, ?)",
                (self.campaign_id, "Cena 1"),
            ).lastrowid
            self.other_scene_id = conn.execute(
                "INSERT INTO scenes (campaign_id, title) VALUES (?, ?)",
                (self.campaign_id, "Cena 2"),
            ).lastrowid
            self.foreign_scene_id = conn.execute(
                "INSERT INTO scenes (campaign_id, title) VALUES (?, ?)",
                (self.other_campaign_id, "Cena estrangeira"),
            ).lastrowid
            self.agent_id = conn.execute(
                "INSERT INTO agents (campaign_id, name) VALUES (?, ?)",
                (self.campaign_id, "Agente"),
            ).lastrowid
            self.foreign_agent_id = conn.execute(
                "INSERT INTO agents (campaign_id, name) VALUES (?, ?)",
                (self.other_campaign_id, "Agente externo"),
            ).lastrowid
            self.npc_id = conn.execute(
                "INSERT INTO npcs (scene_id, name) VALUES (?, ?)",
                (self.scene_id, "NPC"),
            ).lastrowid
            self.step_id = conn.execute(
                "INSERT INTO scene_steps (scene_id, title) VALUES (?, ?)",
                (self.scene_id, "Etapa"),
            ).lastrowid
            self.poi_id = conn.execute(
                "INSERT INTO pois (scene_id, step_id, title) VALUES (?, ?, ?)",
                (self.scene_id, self.step_id, "Ponto"),
            ).lastrowid
            self.item_id = conn.execute(
                "INSERT INTO items (scene_id, poi_id, name) VALUES (?, ?, ?)",
                (self.scene_id, self.poi_id, "Pista"),
            ).lastrowid

    def tearDown(self):
        self.db_path_patch.stop()
        self.temp_dir.cleanup()

    def test_schema_is_additive_and_idempotent(self):
        database.init_db()
        with get_db() as conn:
            scene_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(scenes)")
            }
            self.assertTrue(
                {
                    "map_image_data",
                    "grid_enabled",
                    "grid_size",
                    "snap_to_grid",
                }.issubset(scene_columns)
            )
            token_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(board_tokens)")
            }
            marker_columns = {
                row["name"] for row in conn.execute("PRAGMA table_info(board_markers)")
            }
            self.assertIn("locked", token_columns)
            self.assertIn("locked", marker_columns)
            self.assertIsNotNone(
                conn.execute("SELECT id FROM campaigns WHERE id = ?", (self.campaign_id,)).fetchone()
            )

    def test_tokens_validate_ownership_position_and_image(self):
        token, status = handle_post(
            "/api/board_tokens",
            {
                "scene_id": self.scene_id,
                "entity_type": "agent",
                "entity_id": self.agent_id,
                "x": 25,
                "y": 75,
                "image_data": PNG_DATA_URL,
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(
            handle_put(
                f"/api/board_tokens/{token['id']}", {"x": 80, "y": 10}
            )[1],
            200,
        )
        record = next(
            row for row in fetch_all_data()["board_tokens"] if row["id"] == token["id"]
        )
        self.assertEqual((record["x"], record["y"]), (80, 10))
        with self.assertRaises(ValueError):
            handle_post(
                "/api/board_tokens",
                {
                    "scene_id": self.scene_id,
                    "entity_type": "agent",
                    "entity_id": self.foreign_agent_id,
                },
            )
        with self.assertRaises(ValueError):
            handle_post(
                "/api/board_tokens",
                {
                    "scene_id": self.scene_id,
                    "entity_type": "npc",
                    "entity_id": 99999,
                },
            )
        with self.assertRaises(ValueError):
            handle_put(f"/api/board_tokens/{token['id']}", {"x": 101})
        with self.assertRaises(ValueError):
            handle_put(
                f"/api/board_tokens/{token['id']}",
                {"image_data": "data:image/svg+xml;base64,PHN2Zy8+"},
            )

    def test_board_elements_can_be_locked_and_unlocked(self):
        token, _ = handle_post(
            "/api/board_tokens",
            {
                "scene_id": self.scene_id,
                "entity_type": "agent",
                "entity_id": self.agent_id,
            },
        )
        marker, _ = handle_post(
            "/api/board_markers",
            {
                "scene_id": self.scene_id,
                "target_type": "poi",
                "target_id": self.poi_id,
            },
        )
        self.assertEqual(
            next(
                row for row in fetch_all_data()["board_tokens"]
                if row["id"] == token["id"]
            )["locked"],
            0,
        )
        self.assertEqual(handle_put(
            f"/api/board_tokens/{token['id']}", {"locked": True}
        )[1], 200)
        self.assertEqual(handle_put(
            f"/api/board_markers/{marker['id']}", {"locked": 1}
        )[1], 200)
        data = fetch_all_data()
        self.assertEqual(
            next(row for row in data["board_tokens"] if row["id"] == token["id"])[
                "locked"
            ],
            1,
        )
        self.assertEqual(
            next(row for row in data["board_markers"] if row["id"] == marker["id"])[
                "locked"
            ],
            1,
        )
        self.assertEqual(
            handle_put(f"/api/board_tokens/{token['id']}", {"x": 60})[1], 400
        )
        self.assertEqual(
            handle_put(f"/api/board_markers/{marker['id']}", {"y": 60})[1], 400
        )
        with self.assertRaises(ValueError):
            handle_put(f"/api/board_tokens/{token['id']}", {"locked": "yes"})
        self.assertEqual(
            handle_put(
                f"/api/board_tokens/{token['id']}",
                {"locked": False, "x": 60},
            )[1],
            200,
        )

    def test_markers_are_limited_to_valid_campaign_content(self):
        created = []
        for target_type, target_id in (
            ("scene", self.other_scene_id),
            ("poi", self.poi_id),
            ("item", self.item_id),
        ):
            result, status = handle_post(
                "/api/board_markers",
                {
                    "scene_id": self.scene_id,
                    "target_type": target_type,
                    "target_id": target_id,
                    "x": 40,
                    "y": 60,
                },
            )
            self.assertEqual(status, 201)
            created.append(result["id"])
        with self.assertRaises(ValueError):
            handle_post(
                "/api/board_markers",
                {
                    "scene_id": self.scene_id,
                    "target_type": "scene",
                    "target_id": self.foreign_scene_id,
                },
            )
        with self.assertRaises(ValueError):
            handle_post(
                "/api/board_markers",
                {
                    "scene_id": self.scene_id,
                    "target_type": "item",
                    "target_id": 99999,
                },
            )
        self.assertEqual(len(fetch_all_data()["board_markers"]), 3)

    def test_transitions_connect_only_distinct_scenes_in_campaign(self):
        created, status = handle_post(
            "/api/scene_links",
            {
                "campaign_id": self.campaign_id,
                "from_scene_id": self.scene_id,
                "to_scene_id": self.other_scene_id,
                "label": "Se seguirem a pista",
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(
            handle_put(
                f"/api/scene_links/{created['id']}",
                {"label": "Transição atualizada"},
            )[1],
            200,
        )
        with self.assertRaises(ValueError):
            handle_post(
                "/api/scene_links",
                {
                    "campaign_id": self.campaign_id,
                    "from_scene_id": self.scene_id,
                    "to_scene_id": self.foreign_scene_id,
                },
            )
        with self.assertRaises(ValueError):
            handle_post(
                "/api/scene_links",
                {
                    "campaign_id": self.campaign_id,
                    "from_scene_id": self.scene_id,
                    "to_scene_id": self.scene_id,
                },
            )

    def test_map_settings_updates_validate_input(self):
        self.assertEqual(
            handle_put(
                f"/api/scenes/{self.scene_id}",
                {
                    "map_image_data": PNG_DATA_URL,
                    "grid_enabled": 1,
                    "grid_size": 64,
                    "snap_to_grid": 1,
                },
            )[1],
            200,
        )
        with self.assertRaises(ValueError):
            handle_put(f"/api/scenes/{self.scene_id}", {"grid_size": 2})
        with self.assertRaises(ValueError):
            handle_put(
                f"/api/scenes/{self.scene_id}",
                {"map_image_data": "data:image/svg+xml;base64,PHN2Zy8+"},
            )
        scene = next(
            row for row in fetch_all_data()["scenes"] if row["id"] == self.scene_id
        )
        self.assertEqual((scene["grid_size"], scene["snap_to_grid"]), (64, 1))

    def test_database_guards_invalid_board_references(self):
        with self.assertRaises(sqlite3.IntegrityError):
            with get_db() as conn:
                conn.execute(
                    """INSERT INTO board_tokens (scene_id, entity_type, entity_id)
                       VALUES (?, 'agent', ?)""",
                    (self.scene_id, self.foreign_agent_id),
                )
        with self.assertRaises(sqlite3.IntegrityError):
            with get_db() as conn:
                conn.execute(
                    """INSERT INTO board_markers (scene_id, target_type, target_id)
                       VALUES (?, 'item', ?)""",
                    (self.scene_id, 99999),
                )

    def test_scene_media_persistence_validation_and_import(self):
        created, status = handle_post("/api/scene_media", {
            "scene_id": self.scene_id, "title": "Impacto",
            "kind": "image", "data_url": PNG_DATA_URL,
        })
        self.assertEqual(status, 201)
        media, status = fetch_scene_media(created["id"])
        self.assertEqual(status, 200)
        self.assertEqual(media["data_url"], PNG_DATA_URL)
        metadata = next(row for row in fetch_all_data()["scene_media"]
                        if row["id"] == created["id"])
        self.assertNotIn("data_url", metadata)
        assets, status = fetch_campaign_board_assets(self.campaign_id)
        self.assertEqual(status, 200)
        self.assertEqual(assets["scene_media"][0]["data_url"], PNG_DATA_URL)
        payload = {"name": "Importada", "scenes": [
            {"id": 1, "title": "Cena", "scene_media": assets["scene_media"]}
        ]}
        imported, status = handle_post("/api/campaigns/import", {"campaign": payload})
        self.assertEqual(status, 201)
        imported_assets, _ = fetch_campaign_board_assets(imported["id"])
        self.assertEqual(imported_assets["scene_media"][0]["data_url"], PNG_DATA_URL)
        with self.assertRaises(ValueError):
            handle_post("/api/scene_media", {
                "scene_id": self.scene_id, "title": "Inválido",
                "kind": "video", "data_url": PNG_DATA_URL,
            })
        video = "data:video/mp4;base64," + base64.b64encode(
            b"\x00\x00\x00\x18ftypisom"
        ).decode("ascii")
        clip, status = handle_post("/api/scene_media", {
            "scene_id": self.scene_id, "title": "Introdução",
            "kind": "video", "data_url": video,
        })
        self.assertEqual(status, 201)
        self.assertEqual(fetch_scene_media(clip["id"])[0]["data_url"], video)
        with self.assertRaises(ValueError):
            handle_post("/api/scene_media", {
                "scene_id": self.scene_id, "title": "Inválido",
                "kind": "video", "data_url": "data:video/webm;base64,AAAA",
            })
        self.assertEqual(handle_delete(f"/api/scene_media/{created['id']}")[1], 200)
        self.assertEqual(fetch_scene_media(created["id"])[1], 404)

    def test_video_limit_accepts_larger_videos_and_rejects_above_limit(self):
        prefix = b"\x00\x00\x00\x18ftypisom"
        data = prefix + b"\x00" * (33 * 1024 * 1024 - len(prefix))
        video = "data:video/mp4;base64," + base64.b64encode(data).decode("ascii")
        self.assertIs(board_relations.normalize_scene_media("video", video), video)

        with patch.object(board_relations, "MAX_VIDEO_BYTES", len(prefix)):
            exact = "data:video/mp4;base64," + base64.b64encode(prefix).decode("ascii")
            oversized = "data:video/mp4;base64," + base64.b64encode(prefix + b"x").decode("ascii")
            self.assertEqual(board_relations.normalize_scene_media("video", exact), exact)
            with self.assertRaisesRegex(ValueError, "excede o limite"):
                board_relations.normalize_scene_media("video", oversized)

    def test_campaign_import_remaps_map_tokens_and_markers(self):
        payload = {
            "name": "Importada",
            "agents": [{"id": 200, "name": "Agente importado"}],
            "scenes": [
                {
                    "id": 301,
                    "title": "Mapa inicial",
                    "map_image_data": PNG_DATA_URL,
                    "grid_enabled": 1,
                    "grid_size": 32,
                    "snap_to_grid": 1,
                    "pois": [{"id": 401, "title": "Local"}],
                    "items": [
                        {
                            "id": 501,
                            "poi_id": 401,
                            "name": "Pista importada",
                            "test_ids": [],
                        }
                    ],
                    "board_tokens": [
                        {
                            "entity_type": "agent",
                            "entity_id": 200,
                            "x": 20,
                            "y": 30,
                            "image_data": PNG_DATA_URL,
                            "locked": 1,
                        }
                    ],
                    "board_markers": [
                        {
                            "target_type": "scene",
                            "target_id": 302,
                            "x": 12,
                            "y": 15,
                            "locked": 1,
                        },
                        {"target_type": "poi", "target_id": 401, "x": 22, "y": 25},
                        {"target_type": "item", "target_id": 501, "x": 32, "y": 35},
                    ],
                },
                {"id": 302, "title": "Destino"},
            ],
        }
        result, status = handle_post("/api/campaigns/import", {"campaign": payload})
        self.assertEqual(status, 201)
        campaign_id = result["id"]
        data = fetch_all_data()
        scenes = [scene for scene in data["scenes"] if scene["campaign_id"] == campaign_id]
        source = next(scene for scene in scenes if scene["title"] == "Mapa inicial")
        destination = next(scene for scene in scenes if scene["title"] == "Destino")
        self.assertNotIn("map_image_data", source)
        self.assertEqual(source["has_map"], 1)
        assets, asset_status = fetch_campaign_board_assets(campaign_id)
        self.assertEqual(asset_status, 200)
        self.assertEqual(assets["scene_maps"][str(source["id"])], PNG_DATA_URL)
        self.assertEqual(
            (source["grid_enabled"], source["grid_size"], source["snap_to_grid"]),
            (1, 32, 1),
        )
        imported_agent = next(
            agent for agent in data["agents"] if agent["campaign_id"] == campaign_id
        )
        imported_token = next(
            token for token in data["board_tokens"] if token["scene_id"] == source["id"]
        )
        self.assertEqual(imported_token["entity_id"], imported_agent["id"])
        self.assertEqual(imported_token["locked"], 1)
        self.assertNotIn("image_data", imported_token)
        scene_assets, asset_status = fetch_board_scene_assets(source["id"])
        self.assertEqual(asset_status, 200)
        self.assertEqual(scene_assets["token_images"][str(imported_token["id"])], PNG_DATA_URL)
        markers = [
            marker for marker in data["board_markers"] if marker["scene_id"] == source["id"]
        ]
        self.assertEqual(
            {marker["target_type"] for marker in markers}, {"scene", "poi", "item"}
        )
        self.assertTrue(
            any(
                marker["target_type"] == "scene"
                and marker["target_id"] == destination["id"]
                and marker["locked"] == 1
                for marker in markers
            )
        )
        imported_poi = next(
            poi for poi in data["pois"] if poi["scene_id"] == source["id"]
        )
        imported_item = next(
            item for item in data["items"] if item["scene_id"] == source["id"]
        )
        self.assertTrue(
            any(
                marker["target_type"] == "poi"
                and marker["target_id"] == imported_poi["id"]
                for marker in markers
            )
        )
        self.assertTrue(
            any(
                marker["target_type"] == "item"
                and marker["target_id"] == imported_item["id"]
                for marker in markers
            )
        )

    def test_deleting_linked_entities_removes_board_records(self):
        token, _ = handle_post(
            "/api/board_tokens",
            {
                "scene_id": self.scene_id,
                "entity_type": "npc",
                "entity_id": self.npc_id,
            },
        )
        marker, _ = handle_post(
            "/api/board_markers",
            {
                "scene_id": self.scene_id,
                "target_type": "item",
                "target_id": self.item_id,
            },
        )
        handle_delete(f"/api/npcs/{self.npc_id}")
        handle_delete(f"/api/items/{self.item_id}")
        self.assertNotIn(
            token["id"], {row["id"] for row in fetch_all_data()["board_tokens"]}
        )
        self.assertNotIn(
            marker["id"], {row["id"] for row in fetch_all_data()["board_markers"]}
        )

    def test_deleting_step_removes_its_poi_and_item_markers(self):
        poi_marker, _ = handle_post(
            "/api/board_markers",
            {
                "scene_id": self.scene_id,
                "target_type": "poi",
                "target_id": self.poi_id,
            },
        )
        item_marker, _ = handle_post(
            "/api/board_markers",
            {
                "scene_id": self.scene_id,
                "target_type": "item",
                "target_id": self.item_id,
            },
        )
        handle_delete(f"/api/scene_steps/{self.step_id}")
        marker_ids = {row["id"] for row in fetch_all_data()["board_markers"]}
        self.assertNotIn(poi_marker["id"], marker_ids)
        self.assertNotIn(item_marker["id"], marker_ids)


if __name__ == "__main__":
    unittest.main()
