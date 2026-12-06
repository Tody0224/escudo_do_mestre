from .database import get_db, rows_to_dicts


def fetch_all_data():
    with get_db() as conn:
        return {
            "campaigns": rows_to_dicts(
                conn.execute("SELECT * FROM campaigns ORDER BY id ASC").fetchall()
            ),
            "scenes": rows_to_dicts(
                conn.execute(
                    """SELECT id, campaign_id, position, title, narration, gm_notes,
                              flow_x, flow_y, grid_enabled, grid_size, snap_to_grid,
                              CASE WHEN map_image_data != '' THEN 1 ELSE 0 END AS has_map
                       FROM scenes ORDER BY position ASC, id ASC"""
                ).fetchall()
            ),
            "scene_links": rows_to_dicts(
                conn.execute("SELECT * FROM scene_links ORDER BY id ASC").fetchall()
            ),
            "scene_media": rows_to_dicts(
                conn.execute(
                    "SELECT id, scene_id, title, kind FROM scene_media ORDER BY id"
                ).fetchall()
            ),
            "campaign_sounds": rows_to_dicts(
                conn.execute(
                    "SELECT id, campaign_id, title FROM campaign_sounds ORDER BY id"
                ).fetchall()
            ),
            "scene_steps": rows_to_dicts(
                conn.execute("SELECT * FROM scene_steps ORDER BY position ASC, id ASC").fetchall()
            ),
            "pois": rows_to_dicts(
                conn.execute("SELECT * FROM pois ORDER BY id ASC").fetchall()
            ),
            "tests": rows_to_dicts(
                conn.execute("SELECT * FROM tests ORDER BY id ASC").fetchall()
            ),
            "npcs": rows_to_dicts(
                conn.execute("SELECT * FROM npcs ORDER BY id ASC").fetchall()
            ),
            "npc_step_appearances": rows_to_dicts(
                conn.execute(
                    "SELECT npc_id, step_id FROM npc_step_appearances ORDER BY npc_id, step_id"
                ).fetchall()
            ),
            "items": rows_to_dicts(
                conn.execute("SELECT * FROM items ORDER BY id ASC").fetchall()
            ),
            "item_tests": rows_to_dicts(
                conn.execute(
                    "SELECT item_id, test_id FROM item_tests ORDER BY item_id, test_id"
                ).fetchall()
            ),
            "agents": rows_to_dicts(
                conn.execute("SELECT * FROM agents ORDER BY id ASC").fetchall()
            ),
            "board_tokens": rows_to_dicts(
                conn.execute(
                    """SELECT id, scene_id, entity_type, entity_id, x, y,
                              CASE WHEN image_data != '' THEN 1 ELSE 0 END AS has_custom_image,
                              locked
                       FROM board_tokens ORDER BY id ASC"""
                ).fetchall()
            ),
            "board_markers": rows_to_dicts(
                conn.execute("SELECT * FROM board_markers ORDER BY id ASC").fetchall()
            ),
        }


def fetch_scene_media(media_id):
    try:
        media_id = int(media_id)
    except (TypeError, ValueError):
        return {"error": "ID de mídia inválido."}, 400
    if media_id <= 0:
        return {"error": "ID de mídia inválido."}, 400
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, scene_id, title, kind, data_url, video_mime FROM scene_media WHERE id = ?",
            (media_id,),
        ).fetchone()
        if row is None:
            return {"error": "Mídia não encontrada."}, 404
        result = dict(row)
        if result["video_mime"]:
            result["video_url"] = f"/api/scene_media/{media_id}/video"
        return result, 200


def fetch_board_scene_assets(scene_id):
    try:
        scene_id = int(scene_id)
    except (TypeError, ValueError):
        return {"error": "ID de cena inválido."}, 400
    if scene_id <= 0:
        return {"error": "ID de cena inválido."}, 400

    with get_db() as conn:
        scene = conn.execute(
            "SELECT map_image_data FROM scenes WHERE id = ?", (scene_id,)
        ).fetchone()
        if scene is None:
            return {"error": "Cena não encontrada."}, 404
        token_images = {
            str(row["id"]): row["image_data"]
            for row in conn.execute(
                "SELECT id, image_data FROM board_tokens WHERE scene_id = ? AND image_data != ''",
                (scene_id,),
            ).fetchall()
        }
        return {
            "map_image_data": scene["map_image_data"] or "",
            "token_images": token_images,
        }, 200


def fetch_campaign_board_assets(campaign_id):
    try:
        campaign_id = int(campaign_id)
    except (TypeError, ValueError):
        return {"error": "ID de campanha inválido."}, 400
    if campaign_id <= 0:
        return {"error": "ID de campanha inválido."}, 400

    with get_db() as conn:
        campaign = conn.execute(
            "SELECT 1 FROM campaigns WHERE id = ?", (campaign_id,)
        ).fetchone()
        if campaign is None:
            return {"error": "Campanha não encontrada."}, 404
        scene_maps = {
            str(row["id"]): row["map_image_data"] or ""
            for row in conn.execute(
                """SELECT id, map_image_data FROM scenes
                   WHERE campaign_id = ? AND map_image_data != ''""",
                (campaign_id,),
            ).fetchall()
        }
        token_images = {
            str(row["id"]): row["image_data"]
            for row in conn.execute(
                """SELECT board_tokens.id, board_tokens.image_data
                   FROM board_tokens
                   JOIN scenes ON scenes.id = board_tokens.scene_id
                   WHERE scenes.campaign_id = ? AND board_tokens.image_data != ''""",
                (campaign_id,),
            ).fetchall()
        }
        scene_media = rows_to_dicts(conn.execute(
            """SELECT scene_media.id, scene_media.scene_id, scene_media.title,
                      scene_media.kind, scene_media.data_url
               FROM scene_media JOIN scenes ON scenes.id = scene_media.scene_id
               WHERE scenes.campaign_id = ? AND scene_media.kind = 'image'
               ORDER BY scene_media.id""",
            (campaign_id,),
        ).fetchall())
        return {"scene_maps": scene_maps, "token_images": token_images,
                "scene_media": scene_media}, 200
