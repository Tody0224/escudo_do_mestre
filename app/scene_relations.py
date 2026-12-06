def normalize_optional_id(value, label):
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise ValueError(f"{label} inválido.")
    try:
        record_id = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label} inválido.") from None
    if record_id <= 0:
        raise ValueError(f"{label} inválido.")
    return record_id


def normalize_id(value, label):
    record_id = normalize_optional_id(value, label)
    if record_id is None:
        raise ValueError(f"{label} obrigatório.")
    return record_id


def validate_step_scene(conn, scene_id, step_id, required=False):
    step_id = normalize_optional_id(step_id, "Etapa")
    if step_id is None:
        if required:
            raise ValueError("Selecione uma etapa para este registro.")
        return None

    row = conn.execute(
        "SELECT 1 FROM scene_steps WHERE id = ? AND scene_id = ?",
        (step_id, scene_id),
    ).fetchone()
    if row is None:
        raise ValueError("A etapa selecionada não pertence a esta cena.")
    return step_id


def validate_poi_scene(conn, scene_id, poi_id, required=False):
    poi_id = normalize_optional_id(poi_id, "Ponto de interesse")
    if poi_id is None:
        if required:
            raise ValueError("Vincule este registro a um ponto de interesse.")
        return None

    row = conn.execute(
        "SELECT id, scene_id, step_id FROM pois WHERE id = ?",
        (poi_id,),
    ).fetchone()
    if row is None or row["scene_id"] != scene_id:
        raise ValueError("O ponto de interesse selecionado não pertence a esta cena.")
    if row["step_id"] is not None:
        validate_step_scene(conn, scene_id, row["step_id"])
    return row


def validate_test_relations(conn, scene_id, step_id, poi_id, required=False):
    step_id = validate_step_scene(conn, scene_id, step_id, required=required)
    poi = validate_poi_scene(conn, scene_id, poi_id, required=required)
    if poi is not None and step_id is not None and poi["step_id"] != step_id:
        raise ValueError("A etapa do teste deve ser a mesma do ponto de interesse.")
    if required and poi is not None and poi["step_id"] != step_id:
        raise ValueError("Vincule o teste à etapa do ponto de interesse.")
    return step_id, poi


def validate_item_test_ids(conn, scene_id, poi_id, test_ids):
    if not isinstance(test_ids, list):
        raise ValueError("Os testes do item devem ser enviados como uma lista.")

    if not test_ids:
        return []

    poi = validate_poi_scene(conn, scene_id, poi_id, required=True)
    validated = []
    for value in test_ids:
        test_id = normalize_id(value, "Teste")
        if test_id in validated:
            continue
        row = conn.execute(
            "SELECT 1 FROM tests WHERE id = ? AND scene_id = ? AND poi_id = ?",
            (test_id, scene_id, poi["id"]),
        ).fetchone()
        if row is None:
            raise ValueError(
                "Cada teste vinculado ao item deve pertencer ao mesmo ponto de interesse."
            )
        validated.append(test_id)
    return validated


def replace_item_tests(conn, item_id, test_ids):
    conn.execute("DELETE FROM item_tests WHERE item_id = ?", (item_id,))
    conn.executemany(
        "INSERT INTO item_tests (item_id, test_id) VALUES (?, ?)",
        [(item_id, test_id) for test_id in test_ids],
    )


def validate_npc_step_ids(conn, scene_id, step_ids):
    if step_ids is None:
        return []
    if not isinstance(step_ids, list):
        raise ValueError("As etapas do NPC devem ser enviadas como uma lista.")

    validated = []
    for value in step_ids:
        step_id = validate_step_scene(conn, scene_id, value, required=True)
        if step_id not in validated:
            validated.append(step_id)
    return validated


def replace_npc_step_appearances(conn, npc_id, scene_id, step_ids, mode=None):
    validated_step_ids = validate_npc_step_ids(conn, scene_id, step_ids)
    mode = mode or ("steps" if validated_step_ids else "scene")
    if mode not in {"scene", "steps"} or (mode == "scene" and validated_step_ids):
        raise ValueError("O modo de presença do NPC é inválido.")
    conn.execute(
        "DELETE FROM npc_step_appearances WHERE npc_id = ?",
        (npc_id,),
    )
    conn.executemany(
        "INSERT INTO npc_step_appearances (npc_id, step_id) VALUES (?, ?)",
        [(npc_id, step_id) for step_id in validated_step_ids],
    )
    conn.execute(
        "UPDATE npcs SET appearance_mode = ? WHERE id = ? AND scene_id = ?",
        (mode, npc_id, scene_id),
    )
