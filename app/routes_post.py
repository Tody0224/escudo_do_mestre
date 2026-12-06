import json
from .board_relations import (
    MAX_STREAMED_VIDEO_BYTES,
    VIDEO_CHUNK_BYTES,
    normalize_boolean,
    normalize_coordinate,
    normalize_grid_size,
    normalize_image_data,
    normalize_scene_media,
    validate_board_marker,
    validate_board_token,
    valid_video_signature,
    valid_sound_signature,
)
from .database import get_db
from .scene_relations import (
    normalize_id,
    replace_item_tests,
    replace_npc_step_appearances,
    validate_step_scene,
    validate_test_relations,
    validate_item_test_ids,
    validate_poi_scene,
)


def iter_media_chunks(stream, length, mime, signature, label):
    remaining = length
    position = 0
    while remaining:
        chunk_length = min(VIDEO_CHUNK_BYTES, remaining)
        parts = []
        received = 0
        while received < chunk_length:
            part = stream.read(chunk_length - received)
            if not part:
                raise ValueError(f"O envio {label} foi interrompido.")
            parts.append(part)
            received += len(part)
        data = b"".join(parts)
        if position == 0 and not signature(mime, data):
            raise ValueError(f"O conteúdo {label} não corresponde ao formato informado.")
        yield position, data
        remaining -= len(data)
        position += 1


def store_scene_video(scene_id, title, mime, length, stream):
    scene_id = normalize_id(scene_id, "Cena")
    if not isinstance(title, str) or not title.strip() or len(title) > 200:
        raise ValueError("O título da mídia deve ter de 1 a 200 caracteres.")
    if mime not in ("video/mp4", "video/webm"):
        raise ValueError("O vídeo deve ser MP4 ou WebM.")
    if length <= 0 or length > MAX_STREAMED_VIDEO_BYTES:
        raise ValueError("O vídeo deve ter até 4 GB e não pode estar vazio.")

    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM scenes WHERE id = ?", (scene_id,)).fetchone():
            return {"error": "Cena não encontrada."}, 404
        cur = conn.execute(
            """INSERT INTO scene_media (scene_id, title, kind, data_url, video_mime, video_size)
               VALUES (?, ?, 'video', '', ?, ?)""",
            (scene_id, title.strip(), mime, length),
        )
        for position, data in iter_media_chunks(stream, length, mime, valid_video_signature, "do vídeo"):
            conn.execute(
                "INSERT INTO scene_media_chunks (media_id, position, content) VALUES (?, ?, ?)",
                (cur.lastrowid, position, data),
            )
        return {"id": cur.lastrowid}, 201


def store_campaign_sound(campaign_id, title, mime, length, stream):
    campaign_id = normalize_id(campaign_id, "Campanha")
    if not isinstance(title, str) or not title.strip() or len(title) > 200:
        raise ValueError("O título do áudio deve ter de 1 a 200 caracteres.")
    if mime not in ("audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4"):
        raise ValueError("O áudio deve ser MP3, WAV, OGG ou M4A.")
    if length <= 0 or length > MAX_STREAMED_VIDEO_BYTES:
        raise ValueError("O áudio deve ter até 4 GB e não pode estar vazio.")
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM campaigns WHERE id = ?", (campaign_id,)).fetchone():
            return {"error": "Campanha não encontrada."}, 404
        cur = conn.execute(
            "INSERT INTO campaign_sounds (campaign_id, title, mime, size) VALUES (?, ?, ?, ?)",
            (campaign_id, title.strip(), mime, length),
        )
        for position, data in iter_media_chunks(stream, length, mime, valid_sound_signature, "do áudio"):
            conn.execute(
                "INSERT INTO campaign_sound_chunks (sound_id, position, content) VALUES (?, ?, ?)",
                (cur.lastrowid, position, data),
            )
        return {"id": cur.lastrowid}, 201


def handle_post(path, body):
    with get_db() as conn:
        if path == "/api/campaigns":
            cur = conn.execute(
                "INSERT INTO campaigns (name) VALUES (?)", (body["name"],)
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/scenes":
            pos_row = conn.execute(
                "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM scenes WHERE campaign_id = ?",
                (body["campaign_id"],),
            ).fetchone()
            idx = pos_row["next_pos"]
            default_x = 60 + (idx % 3) * 320
            default_y = 60 + (idx // 3) * 210
            cur = conn.execute(
                "INSERT INTO scenes (campaign_id, position, title, flow_x, flow_y) VALUES (?, ?, ?, ?, ?)",
                (
                    body["campaign_id"],
                    idx,
                    body["title"],
                    int(body.get("flow_x", default_x)),
                    int(body.get("flow_y", default_y)),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/scenes/reorder":
            for idx, sid in enumerate(body.get("scene_ids", [])):
                conn.execute("UPDATE scenes SET position = ? WHERE id = ?", (idx, sid))
            return {"ok": True}, 200

        if path == "/api/scene_media":
            scene_id = normalize_id(body.get("scene_id"), "Cena")
            if not conn.execute("SELECT 1 FROM scenes WHERE id = ?", (scene_id,)).fetchone():
                return {"error": "Cena não encontrada."}, 404
            title = body.get("title")
            if not isinstance(title, str) or not title.strip() or len(title) > 200:
                raise ValueError("O título da mídia deve ter de 1 a 200 caracteres.")
            kind = body.get("kind")
            data_url = normalize_scene_media(kind, body.get("data_url"))
            cur = conn.execute(
                "INSERT INTO scene_media (scene_id, title, kind, data_url) VALUES (?, ?, ?, ?)",
                (scene_id, title.strip(), kind, data_url),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/scene_links":
            campaign_id = normalize_id(body.get("campaign_id"), "Campanha")
            from_scene_id = normalize_id(body.get("from_scene_id"), "Cena de origem")
            to_scene_id = normalize_id(body.get("to_scene_id"), "Cena de destino")
            if from_scene_id == to_scene_id:
                raise ValueError("A transição precisa conectar cenas diferentes.")
            scenes = conn.execute(
                "SELECT id, campaign_id FROM scenes WHERE id IN (?, ?)",
                (from_scene_id, to_scene_id),
            ).fetchall()
            if (
                len(scenes) != 2
                or any(row["campaign_id"] != campaign_id for row in scenes)
            ):
                raise ValueError("As cenas da transição devem pertencer à campanha.")
            cur = conn.execute(
                """INSERT INTO scene_links (campaign_id, from_scene_id, to_scene_id, label)
                   VALUES (?, ?, ?, ?)""",
                (
                    campaign_id,
                    from_scene_id,
                    to_scene_id,
                    body.get("label", ""),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/board_tokens":
            scene_id, entity_id = validate_board_token(
                conn,
                body.get("scene_id"),
                body.get("entity_type"),
                body.get("entity_id"),
            )
            cur = conn.execute(
                """INSERT INTO board_tokens (
                    scene_id, entity_type, entity_id, x, y, image_data
                ) VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    scene_id,
                    body["entity_type"],
                    entity_id,
                    normalize_coordinate(body.get("x", 50), "Posição horizontal"),
                    normalize_coordinate(body.get("y", 50), "Posição vertical"),
                    normalize_image_data(body.get("image_data", ""), "Imagem do token"),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/board_markers":
            scene_id, target_id = validate_board_marker(
                conn,
                body.get("scene_id"),
                body.get("target_type"),
                body.get("target_id"),
            )
            cur = conn.execute(
                """INSERT INTO board_markers (
                    scene_id, target_type, target_id, x, y, label
                ) VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    scene_id,
                    body["target_type"],
                    target_id,
                    normalize_coordinate(body.get("x", 50), "Posição horizontal"),
                    normalize_coordinate(body.get("y", 50), "Posição vertical"),
                    str(body.get("label") or ""),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/scene_steps":
            pos_row = conn.execute(
                "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM scene_steps WHERE scene_id = ?",
                (body["scene_id"],),
            ).fetchone()
            cur = conn.execute(
                """INSERT INTO scene_steps (scene_id, position, title, narration, completed)
                   VALUES (?, ?, ?, ?, ?)""",
                (
                    body["scene_id"],
                    pos_row["next_pos"],
                    body["title"],
                    body.get("narration", ""),
                    int(body.get("completed", 0)),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/scene_steps/reorder":
            for idx, st_id in enumerate(body.get("step_ids", [])):
                conn.execute("UPDATE scene_steps SET position = ? WHERE id = ?", (idx, st_id))
            return {"ok": True}, 200

        if path == "/api/pois":
            scene_id = normalize_id(body.get("scene_id"), "Cena")
            step_id = validate_step_scene(
                conn, scene_id, body.get("step_id"), required=True
            )
            cur = conn.execute(
                """INSERT INTO pois (
                    scene_id, step_id, poi_type, title, info, discovered
                ) VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    scene_id,
                    step_id,
                    body.get("poi_type", "Objeto"),
                    body["title"],
                    body.get("info", ""),
                    int(body.get("discovered", 0)),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/tests":
            scene_id = normalize_id(body.get("scene_id"), "Cena")
            step_id, poi = validate_test_relations(
                conn,
                scene_id,
                body.get("step_id"),
                body.get("poi_id"),
                required=True,
            )
            cur = conn.execute(
                """INSERT INTO tests (
                    scene_id, step_id, poi_id, situation, action_description,
                    mechanic_key, mechanic_name, attribute, skill, dt,
                    mechanic_rules, success_outcome, failure_outcome
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    scene_id,
                    step_id,
                    poi["id"],
                    body["situation"],
                    body.get("action_description", ""),
                    body.get("mechanic_key", "padrao"),
                    body.get("mechanic_name", "Teste Padrão"),
                    body.get("attribute", ""),
                    body.get("skill", ""),
                    int(body.get("dt", 7)),
                    body.get("mechanic_rules", ""),
                    body.get("success_outcome", ""),
                    body.get("failure_outcome", ""),
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/npcs":
            scene_id = normalize_id(body.get("scene_id"), "Cena")
            appearance_mode = body.get("appearance_mode")
            if appearance_mode not in (None, "scene", "steps"):
                raise ValueError("O modo de presença do NPC é inválido.")
            skills_raw = body.get("skills_json", "{}")
            if isinstance(skills_raw, dict):
                skills_raw = json.dumps(skills_raw, ensure_ascii=False)

            cur = conn.execute(
                """INSERT INTO npcs (
                    scene_id, name, role, element, location, description,
                    hp_current, hp_max, pd_current, pd_max, rd,
                    attr_fisico, attr_mente, attr_emocao,
                    skills_json, actions
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    scene_id,
                    body["name"],
                    body.get("role", "Inimigo"),
                    body.get("element", "Nenhum"),
                    body.get("location", ""),
                    body.get("description", ""),
                    int(body.get("hp_current", 10)),
                    int(body.get("hp_max", 10)),
                    int(body.get("pd_current", 10)),
                    int(body.get("pd_max", 10)),
                    int(body.get("rd", 0)),
                    int(body.get("attr_fisico", 6)),
                    int(body.get("attr_mente", 6)),
                    int(body.get("attr_emocao", 6)),
                    skills_raw,
                    body.get("actions", ""),
                ),
            )
            replace_npc_step_appearances(
                conn,
                cur.lastrowid,
                scene_id,
                body.get("step_ids", []),
                appearance_mode,
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/items":
            scene_id = normalize_id(body.get("scene_id"), "Cena")
            poi = validate_poi_scene(
                conn, scene_id, body.get("poi_id"), required=True
            )
            test_ids = validate_item_test_ids(
                conn, scene_id, poi["id"], body.get("test_ids", [])
            )
            cur = conn.execute(
                """INSERT INTO items (scene_id, poi_id, name, category, description, collected)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    scene_id,
                    poi["id"],
                    body["name"],
                    body.get("category", "Pista / Documento"),
                    body.get("description", ""),
                    int(body.get("collected", 0)),
                ),
            )
            replace_item_tests(conn, cur.lastrowid, test_ids)
            return {"id": cur.lastrowid}, 201

        if path == "/api/agents":
            data_raw = body.get("data_json", "{}")
            if isinstance(data_raw, dict):
                data_raw = json.dumps(data_raw, ensure_ascii=False)

            cur = conn.execute(
                """INSERT INTO agents (
                    campaign_id, name, accent_color, soft_color, portrait_data, data_json
                ) VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    body["campaign_id"],
                    body.get("name", "Nome do Agente"),
                    body.get("accent_color", "#db2777"),
                    body.get("soft_color", "#fdf2f8"),
                    body.get("portrait_data", ""),
                    data_raw,
                ),
            )
            return {"id": cur.lastrowid}, 201

        if path == "/api/campaigns/import":
            payload = body.get("campaign") if isinstance(body.get("campaign"), dict) else body
            if not isinstance(payload, dict) or not payload.get("name"):
                return {"error": "JSON de campanha inválido: campo 'name' é obrigatório."}, 400

            cur = conn.execute(
                "INSERT INTO campaigns (name, season_mechanics, general_notes) VALUES (?, ?, ?)",
                (
                    str(payload.get("name", "Campanha Importada")),
                    str(payload.get("season_mechanics") or ""),
                    str(payload.get("general_notes") or ""),
                ),
            )
            new_camp_id = cur.lastrowid

            # Import agents
            agent_id_map = {}
            for ag in payload.get("agents", []):
                if not isinstance(ag, dict):
                    continue
                data_raw = ag.get("data_json", "{}")
                if isinstance(data_raw, dict):
                    data_raw = json.dumps(data_raw, ensure_ascii=False)
                agent_cur = conn.execute(
                    """INSERT INTO agents (
                        campaign_id, name, accent_color, soft_color, portrait_data, data_json
                    ) VALUES (?, ?, ?, ?, ?, ?)""",
                    (
                        new_camp_id,
                        str(ag.get("name", "Agente")),
                        str(ag.get("accent_color", "#db2777")),
                        str(ag.get("soft_color", "#fdf2f8")),
                        str(ag.get("portrait_data") or ""),
                        data_raw,
                    ),
                )
                if ag.get("id") is not None:
                    agent_id_map[ag["id"]] = agent_cur.lastrowid

            # Import scenes and remap IDs for links, steps, pois, tests, items, npcs
            scene_id_map = {}
            all_test_id_map = {}
            npc_id_map = {}
            all_poi_id_map = {}
            all_item_id_map = {}
            board_scene_records = []
            for idx, sc in enumerate(payload.get("scenes", [])):
                if not isinstance(sc, dict):
                    continue
                old_sc_id = sc.get("id")
                sc_cur = conn.execute(
                    """INSERT INTO scenes (
                        campaign_id, position, title, narration, gm_notes, flow_x, flow_y,
                        map_image_data, grid_enabled, grid_size, snap_to_grid
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        new_camp_id,
                        int(sc.get("position", idx)),
                        str(sc.get("title", f"Cena {idx + 1}")),
                        str(sc.get("narration") or ""),
                        str(sc.get("gm_notes") or ""),
                        int(sc.get("flow_x", 60 + (idx % 3) * 320)),
                        int(sc.get("flow_y", 60 + (idx // 3) * 210)),
                        normalize_image_data(
                            sc.get("map_image_data", ""), "Imagem do mapa"
                        ),
                        normalize_boolean(
                            sc.get("grid_enabled", 0), "Ativação da grade"
                        ),
                        normalize_grid_size(sc.get("grid_size", 48)),
                        normalize_boolean(
                            sc.get("snap_to_grid", 0), "Encaixe na grade"
                        ),
                    ),
                )
                new_sc_id = sc_cur.lastrowid
                board_scene_records.append((sc, new_sc_id))
                if old_sc_id is not None:
                    scene_id_map[old_sc_id] = new_sc_id

                step_id_map = {}
                test_id_map = {}
                pending_items = []
                for s_idx, st in enumerate(sc.get("steps", [])):
                    if not isinstance(st, dict):
                        continue
                    old_st_id = st.get("id")
                    st_cur = conn.execute(
                        """INSERT INTO scene_steps (
                            scene_id, position, title, narration, gm_notes, completed
                        ) VALUES (?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            int(st.get("position", s_idx)),
                            str(st.get("title", f"Etapa {s_idx + 1}")),
                            str(st.get("narration") or ""),
                            str(st.get("gm_notes") or ""),
                            int(st.get("completed", 0)),
                        ),
                    )
                    if old_st_id is not None:
                        step_id_map[old_st_id] = st_cur.lastrowid

                poi_id_map = {}
                poi_step_id_map = {}
                for poi in sc.get("pois", []):
                    if not isinstance(poi, dict):
                        continue
                    old_poi_id = poi.get("id")
                    mapped_step_id = step_id_map.get(poi.get("step_id"))
                    poi_cur = conn.execute(
                        """INSERT INTO pois (
                            scene_id, step_id, poi_type, title, skill, dt, info, discovered
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            mapped_step_id,
                            str(poi.get("poi_type", "Objeto")),
                            str(poi.get("title", "Ponto de Interesse")),
                            str(poi.get("skill") or ""),
                            int(poi.get("dt", 7)),
                            str(poi.get("info") or ""),
                            int(poi.get("discovered", 0)),
                        ),
                    )
                    new_poi_id = poi_cur.lastrowid
                    poi_step_id_map[new_poi_id] = mapped_step_id
                    if old_poi_id is not None:
                        poi_id_map[old_poi_id] = new_poi_id
                        all_poi_id_map[old_poi_id] = new_poi_id

                    # Nested tests/items inside poi (if structured hierarchically)
                    for tst in poi.get("tests", []):
                        if not isinstance(tst, dict):
                            continue
                        test_cur = conn.execute(
                            """INSERT INTO tests (
                                scene_id, step_id, poi_id, situation, action_description,
                                mechanic_key, mechanic_name, attribute, skill, dt,
                                mechanic_rules, success_outcome, failure_outcome
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                            (
                                new_sc_id,
                                mapped_step_id,
                                new_poi_id,
                                str(tst.get("situation", "Teste")),
                                str(tst.get("action_description") or ""),
                                str(tst.get("mechanic_key", "padrao")),
                                str(tst.get("mechanic_name", "Teste Padrão")),
                                str(tst.get("attribute", "Mente")),
                                str(tst.get("skill", "Percepção")),
                                int(tst.get("dt", 7)),
                                str(tst.get("mechanic_rules") or ""),
                                str(tst.get("success_outcome") or ""),
                                str(tst.get("failure_outcome") or ""),
                            ),
                        )
                        old_test_id = tst.get("id")
                        if old_test_id is not None:
                            test_id_map[old_test_id] = test_cur.lastrowid
                            all_test_id_map[old_test_id] = test_cur.lastrowid

                    for itm in poi.get("items", []):
                        if not isinstance(itm, dict):
                            continue
                        pending_items.append((itm, new_poi_id))

                # Flat tests/items at scene level (for standard export format)
                for tst in sc.get("tests", []):
                    if not isinstance(tst, dict):
                        continue
                    mapped_step = step_id_map.get(tst.get("step_id"))
                    mapped_poi = poi_id_map.get(tst.get("poi_id"))
                    if mapped_poi is not None:
                        mapped_step = poi_step_id_map[mapped_poi]
                    test_cur = conn.execute(
                        """INSERT INTO tests (
                            scene_id, step_id, poi_id, situation, action_description,
                            mechanic_key, mechanic_name, attribute, skill, dt,
                            mechanic_rules, success_outcome, failure_outcome
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            mapped_step,
                            mapped_poi,
                            str(tst.get("situation", "Teste")),
                            str(tst.get("action_description") or ""),
                            str(tst.get("mechanic_key", "padrao")),
                            str(tst.get("mechanic_name", "Teste Padrão")),
                            str(tst.get("attribute", "Mente")),
                            str(tst.get("skill", "Percepção")),
                            int(tst.get("dt", 7)),
                            str(tst.get("mechanic_rules") or ""),
                            str(tst.get("success_outcome") or ""),
                            str(tst.get("failure_outcome") or ""),
                        ),
                    )
                    old_test_id = tst.get("id")
                    if old_test_id is not None:
                        test_id_map[old_test_id] = test_cur.lastrowid
                        all_test_id_map[old_test_id] = test_cur.lastrowid

                for itm in sc.get("items", []):
                    if not isinstance(itm, dict):
                        continue
                    mapped_poi = poi_id_map.get(itm.get("poi_id"))
                    pending_items.append((itm, mapped_poi))

                for itm, mapped_poi in pending_items:
                    old_test_ids = itm.get("test_ids", [])
                    if not isinstance(old_test_ids, list):
                        raise ValueError(
                            "Os testes vinculados ao item importado são inválidos."
                        )
                    mapped_test_ids = []
                    for old_test_id in old_test_ids:
                        mapped_test_id = test_id_map.get(old_test_id)
                        if mapped_test_id is None:
                            raise ValueError(
                                "Um item está vinculado a um teste inexistente."
                            )
                        mapped_test_ids.append(mapped_test_id)
                    validated_test_ids = validate_item_test_ids(
                        conn, new_sc_id, mapped_poi, mapped_test_ids
                    )
                    item_cur = conn.execute(
                        """INSERT INTO items (
                            scene_id, poi_id, name, category, description, collected
                        ) VALUES (?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            mapped_poi,
                            str(itm.get("name", "Item / Pista")),
                            str(itm.get("category", "Pista / Documento")),
                            str(itm.get("description") or ""),
                            int(itm.get("collected", 0)),
                        ),
                    )
                    if itm.get("id") is not None:
                        all_item_id_map[itm["id"]] = item_cur.lastrowid
                    replace_item_tests(
                        conn, item_cur.lastrowid, validated_test_ids
                    )

                for npc in sc.get("npcs", []):
                    if not isinstance(npc, dict):
                        continue
                    appearance_mode = npc.get("appearance_mode")
                    if appearance_mode not in (None, "scene", "steps"):
                        raise ValueError("O modo de presença do NPC importado é inválido.")
                    old_step_ids = npc.get("step_ids", [])
                    if not isinstance(old_step_ids, list):
                        raise ValueError("As etapas do NPC importado são inválidas.")
                    mapped_step_ids = []
                    for old_step_id in old_step_ids:
                        mapped_step_id = step_id_map.get(old_step_id)
                        if mapped_step_id is None:
                            raise ValueError(
                                "Um NPC está vinculado a uma etapa inexistente."
                            )
                        mapped_step_ids.append(mapped_step_id)

                    skills_raw = npc.get("skills_json", "{}")
                    if isinstance(skills_raw, dict):
                        skills_raw = json.dumps(skills_raw, ensure_ascii=False)
                    npc_cur = conn.execute(
                        """INSERT INTO npcs (
                            scene_id, appearance_mode, name, role, element, location, description,
                            hp_current, hp_max, pd_current, pd_max, rd,
                            attr_fisico, attr_mente, attr_emocao,
                            skills_json, stats, actions
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            appearance_mode or "scene",
                            str(npc.get("name", "NPC")),
                            str(npc.get("role", "Inimigo")),
                            str(npc.get("element", "Nenhum")),
                            str(npc.get("location") or ""),
                            str(npc.get("description") or ""),
                            int(npc.get("hp_current", npc.get("hp_max", 10))),
                            int(npc.get("hp_max", 10)),
                            int(npc.get("pd_current", npc.get("pd_max", 10))),
                            int(npc.get("pd_max", 10)),
                            int(npc.get("rd", 0)),
                            int(npc.get("attr_fisico", 6)),
                            int(npc.get("attr_mente", 6)),
                            int(npc.get("attr_emocao", 6)),
                            skills_raw,
                            str(npc.get("stats") or ""),
                            str(npc.get("actions") or ""),
                        ),
                    )
                    if npc.get("id") is not None:
                        npc_id_map[npc["id"]] = npc_cur.lastrowid
                    replace_npc_step_appearances(
                        conn,
                        npc_cur.lastrowid,
                        new_sc_id,
                        mapped_step_ids,
                        appearance_mode,
                    )

            for sc, new_sc_id in board_scene_records:
                media_list = sc.get("scene_media", [])
                if not isinstance(media_list, list):
                    raise ValueError("As mídias da cena importada são inválidas.")
                for media in media_list:
                    if not isinstance(media, dict):
                        raise ValueError("Uma mídia importada é inválida.")
                    title = media.get("title")
                    if not isinstance(title, str) or not title.strip() or len(title) > 200:
                        raise ValueError("O título da mídia importada é inválido.")
                    kind = media.get("kind")
                    data_url = normalize_scene_media(kind, media.get("data_url"))
                    conn.execute(
                        "INSERT INTO scene_media (scene_id, title, kind, data_url) VALUES (?, ?, ?, ?)",
                        (new_sc_id, title.strip(), kind, data_url),
                    )
                imported_tokens = sc.get("board_tokens", [])
                if not isinstance(imported_tokens, list):
                    raise ValueError("Os tokens do tabuleiro importados são inválidos.")
                for token in imported_tokens:
                    if not isinstance(token, dict):
                        raise ValueError("Um token do tabuleiro importado é inválido.")
                    entity_type = token.get("entity_type")
                    id_map = agent_id_map if entity_type == "agent" else npc_id_map
                    entity_id = id_map.get(token.get("entity_id"))
                    if entity_id is None:
                        raise ValueError("Um token está vinculado a uma ficha inexistente.")
                    validate_board_token(conn, new_sc_id, entity_type, entity_id)
                    conn.execute(
                        """INSERT INTO board_tokens (
                            scene_id, entity_type, entity_id, x, y, image_data, locked
                        ) VALUES (?, ?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            entity_type,
                            entity_id,
                            normalize_coordinate(
                                token.get("x", 50), "Posição horizontal"
                            ),
                            normalize_coordinate(
                                token.get("y", 50), "Posição vertical"
                            ),
                            normalize_image_data(
                                token.get("image_data", ""), "Imagem do token"
                            ),
                            normalize_boolean(
                                token.get("locked", 0), "Estado de bloqueio do token"
                            ),
                        ),
                    )

                imported_markers = sc.get("board_markers", [])
                if not isinstance(imported_markers, list):
                    raise ValueError("Os marcadores do tabuleiro importados são inválidos.")
                for marker in imported_markers:
                    if not isinstance(marker, dict):
                        raise ValueError("Um marcador do tabuleiro importado é inválido.")
                    target_type = marker.get("target_type")
                    if target_type == "scene":
                        target_id = scene_id_map.get(marker.get("target_id"))
                    elif target_type == "poi":
                        target_id = all_poi_id_map.get(marker.get("target_id"))
                    elif target_type == "item":
                        target_id = all_item_id_map.get(marker.get("target_id"))
                    else:
                        raise ValueError("O tipo de destino do marcador é inválido.")
                    if target_id is None:
                        raise ValueError(
                            "Um marcador está vinculado a conteúdo inexistente."
                        )
                    validate_board_marker(
                        conn, new_sc_id, target_type, target_id
                    )
                    conn.execute(
                        """INSERT INTO board_markers (
                            scene_id, target_type, target_id, x, y, label, locked
                        ) VALUES (?, ?, ?, ?, ?, ?, ?)""",
                        (
                            new_sc_id,
                            target_type,
                            target_id,
                            normalize_coordinate(
                                marker.get("x", 50), "Posição horizontal"
                            ),
                            normalize_coordinate(
                                marker.get("y", 50), "Posição vertical"
                            ),
                            str(marker.get("label") or ""),
                            normalize_boolean(
                                marker.get("locked", 0),
                                "Estado de bloqueio do marcador",
                            ),
                        ),
                    )

            # Import scene links
            for lnk in payload.get("scene_links", []):
                if not isinstance(lnk, dict):
                    continue
                new_from = scene_id_map.get(lnk.get("from_scene_id"))
                new_to = scene_id_map.get(lnk.get("to_scene_id"))
                if new_from and new_to:
                    conn.execute(
                        """INSERT INTO scene_links (campaign_id, from_scene_id, to_scene_id, label)
                           VALUES (?, ?, ?, ?)""",
                        (new_camp_id, new_from, new_to, str(lnk.get("label", ""))),
                    )

            return {
                "id": new_camp_id,
                "id_maps": {
                    "agents": agent_id_map,
                    "npcs": npc_id_map,
                    "tests": all_test_id_map,
                },
            }, 201

        return {"error": "Rota não encontrada"}, 404
