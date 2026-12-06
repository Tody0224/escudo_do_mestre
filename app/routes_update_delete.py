import json
from .board_relations import (
    normalize_board_offset,
    normalize_boolean,
    normalize_coordinate,
    normalize_grid_size,
    normalize_image_data,
    validate_board_marker,
    validate_board_token,
)
from .config import ALLOWED_TABLES
from .database import get_db
from .scene_relations import (
    normalize_id,
    replace_item_tests,
    replace_npc_step_appearances,
    validate_item_test_ids,
    validate_npc_step_ids,
    validate_poi_scene,
    validate_step_scene,
    validate_test_relations,
)


def parse_record_route(path):
    parts = [p for p in path.split("/") if p]
    if len(parts) != 3 or parts[0] != "api":
        return None, None, ({"error": "Rota inválida"}, 400)

    table = parts[1]
    if table not in ALLOWED_TABLES:
        return None, None, ({"error": "Tabela inválida"}, 400)

    try:
        record_id = int(parts[2])
    except ValueError:
        return None, None, ({"error": "ID inválido"}, 400)
    if record_id <= 0:
        return None, None, ({"error": "ID inválido"}, 400)

    return table, record_id, None


def handle_put(path, body):
    table, record_id, err = parse_record_route(path)
    if err:
        return err

    if not isinstance(body, dict):
        return {"error": "O corpo da requisição deve ser um objeto JSON."}, 400

    updates = dict(body)
    has_step_ids = table == "npcs" and "step_ids" in updates
    has_appearance_mode = table == "npcs" and "appearance_mode" in updates
    has_item_test_ids = table == "items" and "test_ids" in updates
    step_ids = updates.pop("step_ids", None)
    appearance_mode = updates.pop("appearance_mode", None)
    item_test_ids = updates.pop("test_ids", None)
    if (
        not updates
        and not has_step_ids
        and not has_appearance_mode
        and not has_item_test_ids
    ):
        return {"error": "Informe ao menos um campo para atualizar."}, 400
    if has_appearance_mode and appearance_mode not in ("scene", "steps"):
        return {"error": "O modo de presença do NPC é inválido."}, 400

    if "skills_json" in updates and isinstance(updates["skills_json"], dict):
        updates["skills_json"] = json.dumps(updates["skills_json"], ensure_ascii=False)
    if "data_json" in updates and isinstance(updates["data_json"], dict):
        updates["data_json"] = json.dumps(updates["data_json"], ensure_ascii=False)

    with get_db() as conn:
        columns = {
            row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()
        }
        if "id" in updates or not set(updates).issubset(columns):
            return {"error": "Um ou mais campos não podem ser atualizados."}, 400

        existing_row = conn.execute(
            f"SELECT * FROM {table} WHERE id = ?", (record_id,)
        ).fetchone()
        if existing_row is None:
            return {"error": "Registro não encontrado."}, 404
        existing = dict(existing_row)
        effective = {**existing, **updates}
        poi_step_changed = False

        if (
            table in {"scene_steps", "pois", "tests", "items", "npcs"}
            and "scene_id" in updates
        ):
            requested_scene_id = normalize_id(updates["scene_id"], "Cena")
            if requested_scene_id != existing["scene_id"]:
                return {"error": "Não é permitido mover registros entre cenas."}, 400
            updates["scene_id"] = requested_scene_id
            effective["scene_id"] = requested_scene_id

        if table == "pois":
            scene_id = normalize_id(effective["scene_id"], "Cena")
            step_id = validate_step_scene(
                conn, scene_id, effective.get("step_id")
            )
            effective["step_id"] = step_id
            if "step_id" in updates:
                updates["step_id"] = step_id
            poi_step_changed = step_id != existing.get("step_id")
        elif table == "tests":
            scene_id = normalize_id(effective["scene_id"], "Cena")
            step_id, poi = validate_test_relations(
                conn,
                scene_id,
                effective.get("step_id"),
                effective.get("poi_id"),
            )
            if "poi_id" in updates:
                linked_items = conn.execute(
                    """SELECT items.poi_id
                       FROM item_tests
                       JOIN items ON items.id = item_tests.item_id
                       WHERE item_tests.test_id = ?""",
                    (record_id,),
                ).fetchall()
                target_poi_id = poi["id"] if poi else None
                if any(row["poi_id"] != target_poi_id for row in linked_items):
                    raise ValueError(
                        "Remova ou atualize os itens vinculados antes de mover o teste."
                    )
            if "step_id" in updates:
                updates["step_id"] = step_id
            if "poi_id" in updates:
                updates["poi_id"] = poi["id"] if poi else None
        elif table == "items":
            scene_id = normalize_id(effective["scene_id"], "Cena")
            poi = validate_poi_scene(conn, scene_id, effective.get("poi_id"))
            if "poi_id" in updates:
                updates["poi_id"] = poi["id"] if poi else None
            if has_item_test_ids:
                item_test_ids = validate_item_test_ids(
                    conn, scene_id, poi["id"] if poi else None, item_test_ids
                )
            else:
                item_test_ids = [
                    row["test_id"]
                    for row in conn.execute(
                        "SELECT test_id FROM item_tests WHERE item_id = ?",
                        (record_id,),
                    ).fetchall()
                ]
                item_test_ids = validate_item_test_ids(
                    conn, scene_id, poi["id"] if poi else None, item_test_ids
                )
        elif table == "npcs":
            scene_id = normalize_id(effective["scene_id"], "Cena")
            has_appearance_update = has_step_ids or has_appearance_mode
            if has_appearance_update:
                if has_step_ids:
                    appearance_step_ids = step_ids
                elif appearance_mode == "scene":
                    appearance_step_ids = []
                else:
                    appearance_step_ids = [
                        row["step_id"]
                        for row in conn.execute(
                            "SELECT step_id FROM npc_step_appearances WHERE npc_id = ?",
                            (record_id,),
                        ).fetchall()
                    ]
                validated_step_ids = validate_npc_step_ids(
                    conn, scene_id, appearance_step_ids
                )
                if not has_appearance_mode:
                    appearance_mode = (
                        "steps" if validated_step_ids else "scene"
                    )
            else:
                validated_step_ids = [
                    row["step_id"]
                    for row in conn.execute(
                        "SELECT step_id FROM npc_step_appearances WHERE npc_id = ?",
                        (record_id,),
                    ).fetchall()
                ]
                validate_npc_step_ids(conn, scene_id, validated_step_ids)
        elif table == "scenes":
            if "map_image_data" in updates:
                updates["map_image_data"] = normalize_image_data(
                    updates["map_image_data"], "Imagem do mapa"
                )
            if "grid_enabled" in updates:
                updates["grid_enabled"] = normalize_boolean(
                    updates["grid_enabled"], "Ativação da grade"
                )
            if "snap_to_grid" in updates:
                updates["snap_to_grid"] = normalize_boolean(
                    updates["snap_to_grid"], "Encaixe na grade"
                )
            if "grid_size" in updates:
                updates["grid_size"] = normalize_grid_size(updates["grid_size"])
            if "flow_x" in updates:
                updates["flow_x"] = normalize_board_offset(
                    updates["flow_x"], "Posição horizontal da cena"
                )
            if "flow_y" in updates:
                updates["flow_y"] = normalize_board_offset(
                    updates["flow_y"], "Posição vertical da cena"
                )
        elif table == "scene_links":
            campaign_id = normalize_id(effective.get("campaign_id"), "Campanha")
            from_scene_id = normalize_id(
                effective.get("from_scene_id"), "Cena de origem"
            )
            to_scene_id = normalize_id(effective.get("to_scene_id"), "Cena de destino")
            scenes = conn.execute(
                "SELECT id, campaign_id FROM scenes WHERE id IN (?, ?)",
                (from_scene_id, to_scene_id),
            ).fetchall()
            if (
                from_scene_id == to_scene_id
                or len(scenes) != 2
                or any(row["campaign_id"] != campaign_id for row in scenes)
            ):
                raise ValueError("A transição deve conectar cenas diferentes da campanha.")
            updates.update(
                {
                    "campaign_id": campaign_id,
                    "from_scene_id": from_scene_id,
                    "to_scene_id": to_scene_id,
                }
            )
        elif table == "board_tokens":
            scene_id, entity_id = validate_board_token(
                conn,
                effective.get("scene_id"),
                effective.get("entity_type"),
                effective.get("entity_id"),
            )
            updates.update(
                {
                    "scene_id": scene_id,
                    "entity_type": effective["entity_type"],
                    "entity_id": entity_id,
                }
            )
            for key, label in (("x", "Posição horizontal"), ("y", "Posição vertical")):
                if key in updates:
                    updates[key] = normalize_coordinate(updates[key], label)
            if "image_data" in updates:
                updates["image_data"] = normalize_image_data(
                    updates["image_data"], "Imagem do token"
                )
            if "locked" in updates:
                updates["locked"] = normalize_boolean(
                    updates["locked"], "Estado de bloqueio do token"
                )
        elif table == "board_markers":
            scene_id, target_id = validate_board_marker(
                conn,
                effective.get("scene_id"),
                effective.get("target_type"),
                effective.get("target_id"),
            )
            updates.update(
                {
                    "scene_id": scene_id,
                    "target_type": effective["target_type"],
                    "target_id": target_id,
                }
            )
            for key, label in (("x", "Posição horizontal"), ("y", "Posição vertical")):
                if key in updates:
                    updates[key] = normalize_coordinate(updates[key], label)
            if "label" in updates:
                updates["label"] = str(updates["label"] or "")
            if "locked" in updates:
                updates["locked"] = normalize_boolean(
                    updates["locked"], "Estado de bloqueio do marcador"
                )

        if (
            table in {"board_tokens", "board_markers"}
            and normalize_boolean(effective.get("locked", 0), "Estado de bloqueio")
        ):
            for coordinate in ("x", "y"):
                if coordinate in updates and float(updates[coordinate]) != float(
                    existing[coordinate]
                ):
                    return {"error": "Destrave o elemento antes de mover sua posição."}, 400

        if table == "items" and has_item_test_ids and "poi_id" in updates:
            replace_item_tests(conn, record_id, [])

        if updates:
            fields = ", ".join(f"{key} = ?" for key in updates)
            values = list(updates.values()) + [record_id]
            conn.execute(
                f"UPDATE {table} SET {fields} WHERE id = ?",
                values,
            )

        if table == "pois" and poi_step_changed:
            conn.execute(
                "UPDATE tests SET step_id = ? WHERE poi_id = ?",
                (effective.get("step_id"), record_id),
            )

        if table == "npcs" and (has_step_ids or has_appearance_mode):
            replace_npc_step_appearances(
                conn,
                record_id,
                scene_id,
                validated_step_ids,
                appearance_mode,
            )
        if table == "items" and has_item_test_ids:
            replace_item_tests(conn, record_id, item_test_ids)

    return {"ok": True}, 200


def handle_delete(path):
    parts = [part for part in path.split("/") if part]
    if len(parts) == 3 and parts[:2] == ["api", "campaign_sounds"]:
        sound_id = normalize_id(parts[2], "Áudio")
        with get_db() as conn:
            result = conn.execute("DELETE FROM campaign_sounds WHERE id = ?", (sound_id,))
            if result.rowcount == 0:
                return {"error": "Áudio não encontrado."}, 404
        return {"ok": True}, 200
    if len(parts) == 3 and parts[:2] == ["api", "scene_media"]:
        media_id = normalize_id(parts[2], "Mídia")
        with get_db() as conn:
            result = conn.execute("DELETE FROM scene_media WHERE id = ?", (media_id,))
            if result.rowcount == 0:
                return {"error": "Mídia não encontrada."}, 404
        return {"ok": True}, 200
    table, record_id, err = parse_record_route(path)
    if err:
        return err

    with get_db() as conn:
        if table == "pois":
            conn.execute(
                """DELETE FROM board_markers
                   WHERE target_type = 'item'
                     AND target_id IN (SELECT id FROM items WHERE poi_id = ?)""",
                (record_id,),
            )
            conn.execute("DELETE FROM tests WHERE poi_id = ?", (record_id,))
            conn.execute("DELETE FROM items WHERE poi_id = ?", (record_id,))
            conn.execute(
                "DELETE FROM board_markers WHERE target_type = 'poi' AND target_id = ?",
                (record_id,),
            )
        elif table == "items":
            conn.execute(
                "DELETE FROM board_markers WHERE target_type = 'item' AND target_id = ?",
                (record_id,),
            )
        elif table == "scenes":
            conn.execute(
                "DELETE FROM board_markers WHERE target_type = 'scene' AND target_id = ?",
                (record_id,),
            )
        elif table == "agents":
            conn.execute(
                "DELETE FROM board_tokens WHERE entity_type = 'agent' AND entity_id = ?",
                (record_id,),
            )
        elif table == "npcs":
            conn.execute(
                "DELETE FROM board_tokens WHERE entity_type = 'npc' AND entity_id = ?",
                (record_id,),
            )
        elif table == "scene_steps":
            poi_rows = conn.execute(
                "SELECT id FROM pois WHERE step_id = ?", (record_id,)
            ).fetchall()
            for pr in poi_rows:
                conn.execute(
                    """DELETE FROM board_markers
                       WHERE target_type = 'item'
                         AND target_id IN (SELECT id FROM items WHERE poi_id = ?)""",
                    (pr["id"],),
                )
                conn.execute(
                    "DELETE FROM board_markers WHERE target_type = 'poi' AND target_id = ?",
                    (pr["id"],),
                )
                conn.execute("DELETE FROM tests WHERE poi_id = ?", (pr["id"],))
                conn.execute("DELETE FROM items WHERE poi_id = ?", (pr["id"],))
            conn.execute("DELETE FROM pois WHERE step_id = ?", (record_id,))
            conn.execute("DELETE FROM tests WHERE step_id = ?", (record_id,))

        conn.execute(f"DELETE FROM {table} WHERE id = ?", (record_id,))

    return {"ok": True}, 200
