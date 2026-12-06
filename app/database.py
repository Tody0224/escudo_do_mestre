from contextlib import contextmanager
import sqlite3
from .config import DB_PATH


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        with conn:
            yield conn
    finally:
        conn.close()


def rows_to_dicts(rows):
    return [dict(r) for r in rows]


def ensure_column(conn, table, column, col_def):
    cols = [row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()]
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_def}")


def init_db():
    with get_db() as conn:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS campaigns (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                season_mechanics TEXT DEFAULT '',
                general_notes TEXT DEFAULT '',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS scenes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                campaign_id INTEGER NOT NULL,
                position INTEGER NOT NULL DEFAULT 0,
                title TEXT NOT NULL,
                narration TEXT DEFAULT '',
                gm_notes TEXT DEFAULT '',
                flow_x INTEGER DEFAULT 0,
                flow_y INTEGER DEFAULT 0,
                map_image_data TEXT DEFAULT '',
                grid_enabled INTEGER NOT NULL DEFAULT 0,
                grid_size INTEGER NOT NULL DEFAULT 48,
                snap_to_grid INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS scene_links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                campaign_id INTEGER NOT NULL,
                from_scene_id INTEGER NOT NULL,
                to_scene_id INTEGER NOT NULL,
                label TEXT DEFAULT '',
                FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
                FOREIGN KEY (from_scene_id) REFERENCES scenes(id) ON DELETE CASCADE,
                FOREIGN KEY (to_scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS scene_media (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
                data_url TEXT NOT NULL,
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS scene_media_chunks (
                media_id INTEGER NOT NULL,
                position INTEGER NOT NULL,
                content BLOB NOT NULL,
                PRIMARY KEY (media_id, position),
                FOREIGN KEY (media_id) REFERENCES scene_media(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS campaign_sounds (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                campaign_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                mime TEXT NOT NULL,
                size INTEGER NOT NULL,
                FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS campaign_sound_chunks (
                sound_id INTEGER NOT NULL,
                position INTEGER NOT NULL,
                content BLOB NOT NULL,
                PRIMARY KEY (sound_id, position),
                FOREIGN KEY (sound_id) REFERENCES campaign_sounds(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS scene_steps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                position INTEGER NOT NULL DEFAULT 0,
                title TEXT NOT NULL,
                narration TEXT DEFAULT '',
                gm_notes TEXT DEFAULT '',
                completed INTEGER DEFAULT 0,
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS pois (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                step_id INTEGER DEFAULT NULL,
                poi_type TEXT DEFAULT 'Objeto',
                title TEXT NOT NULL,
                skill TEXT DEFAULT '',
                dt INTEGER DEFAULT 7,
                info TEXT DEFAULT '',
                discovered INTEGER DEFAULT 0,
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS tests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                step_id INTEGER DEFAULT NULL,
                poi_id INTEGER DEFAULT NULL,
                situation TEXT NOT NULL,
                action_description TEXT DEFAULT '',
                mechanic_key TEXT NOT NULL,
                mechanic_name TEXT NOT NULL,
                attribute TEXT DEFAULT '',
                skill TEXT DEFAULT '',
                dt INTEGER DEFAULT 7,
                mechanic_rules TEXT DEFAULT '',
                success_outcome TEXT DEFAULT '',
                failure_outcome TEXT DEFAULT '',
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS npcs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                appearance_mode TEXT NOT NULL DEFAULT 'scene',
                name TEXT NOT NULL,
                role TEXT DEFAULT 'Inimigo',
                element TEXT DEFAULT 'Nenhum',
                location TEXT DEFAULT '',
                description TEXT DEFAULT '',
                hp_current INTEGER DEFAULT 10,
                hp_max INTEGER DEFAULT 10,
                pd_current INTEGER DEFAULT 10,
                pd_max INTEGER DEFAULT 10,
                rd INTEGER DEFAULT 0,
                attr_fisico INTEGER DEFAULT 6,
                attr_mente INTEGER DEFAULT 6,
                attr_emocao INTEGER DEFAULT 6,
                skills_json TEXT DEFAULT '{}',
                stats TEXT DEFAULT '',
                actions TEXT DEFAULT '',
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS npc_step_appearances (
                npc_id INTEGER NOT NULL,
                step_id INTEGER NOT NULL,
                PRIMARY KEY (npc_id, step_id),
                FOREIGN KEY (npc_id) REFERENCES npcs(id) ON DELETE CASCADE,
                FOREIGN KEY (step_id) REFERENCES scene_steps(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                poi_id INTEGER DEFAULT NULL,
                name TEXT NOT NULL,
                category TEXT DEFAULT 'Pista / Documento',
                description TEXT DEFAULT '',
                collected INTEGER DEFAULT 0,
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS item_tests (
                item_id INTEGER NOT NULL,
                test_id INTEGER NOT NULL,
                PRIMARY KEY (item_id, test_id),
                FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
                FOREIGN KEY (test_id) REFERENCES tests(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS agents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                campaign_id INTEGER NOT NULL,
                name TEXT NOT NULL DEFAULT 'Nome do Agente',
                accent_color TEXT DEFAULT '#db2777',
                soft_color TEXT DEFAULT '#fdf2f8',
                portrait_data TEXT DEFAULT '',
                data_json TEXT DEFAULT '{}',
                FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS board_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                entity_type TEXT NOT NULL CHECK (entity_type IN ('agent', 'npc')),
                entity_id INTEGER NOT NULL,
                x REAL NOT NULL DEFAULT 50 CHECK (x >= 0 AND x <= 100),
                y REAL NOT NULL DEFAULT 50 CHECK (y >= 0 AND y <= 100),
                image_data TEXT NOT NULL DEFAULT '',
                locked INTEGER NOT NULL DEFAULT 0,
                UNIQUE (scene_id, entity_type, entity_id),
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS board_markers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                scene_id INTEGER NOT NULL,
                target_type TEXT NOT NULL CHECK (target_type IN ('scene', 'poi', 'item')),
                target_id INTEGER NOT NULL,
                x REAL NOT NULL DEFAULT 50 CHECK (x >= 0 AND x <= 100),
                y REAL NOT NULL DEFAULT 50 CHECK (y >= 0 AND y <= 100),
                label TEXT NOT NULL DEFAULT '',
                locked INTEGER NOT NULL DEFAULT 0,
                UNIQUE (scene_id, target_type, target_id),
                FOREIGN KEY (scene_id) REFERENCES scenes(id) ON DELETE CASCADE
            );
            """
        )
        ensure_column(conn, "campaigns", "season_mechanics", "TEXT DEFAULT ''")
        ensure_column(conn, "campaigns", "general_notes", "TEXT DEFAULT ''")
        ensure_column(conn, "scenes", "flow_x", "INTEGER DEFAULT 0")
        ensure_column(conn, "scenes", "flow_y", "INTEGER DEFAULT 0")
        ensure_column(conn, "scenes", "map_image_data", "TEXT DEFAULT ''")
        ensure_column(conn, "scenes", "grid_enabled", "INTEGER NOT NULL DEFAULT 0")
        ensure_column(conn, "scenes", "grid_size", "INTEGER NOT NULL DEFAULT 48")
        ensure_column(conn, "scenes", "snap_to_grid", "INTEGER NOT NULL DEFAULT 0")
        ensure_column(conn, "scene_media", "video_mime", "TEXT NOT NULL DEFAULT ''")
        ensure_column(conn, "scene_media", "video_size", "INTEGER NOT NULL DEFAULT 0")
        ensure_column(conn, "board_tokens", "locked", "INTEGER NOT NULL DEFAULT 0")
        ensure_column(conn, "board_markers", "locked", "INTEGER NOT NULL DEFAULT 0")
        ensure_column(conn, "pois", "step_id", "INTEGER DEFAULT NULL")
        ensure_column(conn, "pois", "poi_type", "TEXT DEFAULT 'Objeto'")
        ensure_column(conn, "tests", "step_id", "INTEGER DEFAULT NULL")
        ensure_column(conn, "tests", "poi_id", "INTEGER DEFAULT NULL")
        ensure_column(conn, "tests", "action_description", "TEXT DEFAULT ''")
        ensure_column(conn, "items", "poi_id", "INTEGER DEFAULT NULL")
        ensure_column(conn, "npcs", "element", "TEXT DEFAULT 'Nenhum'")
        ensure_column(conn, "npcs", "location", "TEXT DEFAULT ''")
        ensure_column(conn, "npcs", "description", "TEXT DEFAULT ''")
        ensure_column(conn, "npcs", "appearance_mode", "TEXT NOT NULL DEFAULT 'scene'")
        ensure_column(conn, "npcs", "attr_fisico", "INTEGER DEFAULT 6")
        ensure_column(conn, "npcs", "attr_mente", "INTEGER DEFAULT 6")
        ensure_column(conn, "npcs", "attr_emocao", "INTEGER DEFAULT 6")
        ensure_column(conn, "npcs", "skills_json", "TEXT DEFAULT '{}'")
        conn.executescript(
            """
            CREATE INDEX IF NOT EXISTS idx_scenes_campaign_position
                ON scenes(campaign_id, position, id);
            CREATE INDEX IF NOT EXISTS idx_scene_links_from_scene
                ON scene_links(from_scene_id);
            CREATE INDEX IF NOT EXISTS idx_scene_links_to_scene
                ON scene_links(to_scene_id);
            CREATE TRIGGER IF NOT EXISTS validate_scene_link_insert
            BEFORE INSERT ON scene_links
            WHEN NEW.from_scene_id = NEW.to_scene_id
                 OR NOT EXISTS (
                    SELECT 1 FROM scenes AS source
                    JOIN scenes AS target ON target.campaign_id = source.campaign_id
                    WHERE source.id = NEW.from_scene_id
                      AND target.id = NEW.to_scene_id
                      AND source.campaign_id = NEW.campaign_id
                 )
            BEGIN
                SELECT RAISE(ABORT, 'A transição precisa conectar cenas da mesma campanha.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_scene_link_update
            BEFORE UPDATE OF campaign_id, from_scene_id, to_scene_id ON scene_links
            WHEN NEW.from_scene_id = NEW.to_scene_id
                 OR NOT EXISTS (
                    SELECT 1 FROM scenes AS source
                    JOIN scenes AS target ON target.campaign_id = source.campaign_id
                    WHERE source.id = NEW.from_scene_id
                      AND target.id = NEW.to_scene_id
                      AND source.campaign_id = NEW.campaign_id
                 )
            BEGIN
                SELECT RAISE(ABORT, 'A transição precisa conectar cenas da mesma campanha.');
            END;
            CREATE INDEX IF NOT EXISTS idx_scene_steps_scene_position
                ON scene_steps(scene_id, position, id);
            CREATE INDEX IF NOT EXISTS idx_pois_scene_step
                ON pois(scene_id, step_id);
            CREATE INDEX IF NOT EXISTS idx_tests_scene_step_poi
                ON tests(scene_id, step_id, poi_id);
            CREATE INDEX IF NOT EXISTS idx_npcs_scene
                ON npcs(scene_id);
            CREATE INDEX IF NOT EXISTS idx_npc_step_appearances_step
                ON npc_step_appearances(step_id, npc_id);
            CREATE INDEX IF NOT EXISTS idx_items_scene_poi
                ON items(scene_id, poi_id);
            CREATE INDEX IF NOT EXISTS idx_item_tests_test_item
                ON item_tests(test_id, item_id);
            CREATE INDEX IF NOT EXISTS idx_agents_campaign
                ON agents(campaign_id);
            CREATE INDEX IF NOT EXISTS idx_board_tokens_scene
                ON board_tokens(scene_id);
            CREATE INDEX IF NOT EXISTS idx_board_markers_scene
                ON board_markers(scene_id);

            CREATE TRIGGER IF NOT EXISTS validate_board_token_insert
            BEFORE INSERT ON board_tokens
            WHEN (NEW.entity_type = 'agent' AND NOT EXISTS (
                    SELECT 1 FROM agents
                    JOIN scenes ON scenes.campaign_id = agents.campaign_id
                    WHERE agents.id = NEW.entity_id AND scenes.id = NEW.scene_id
                 ))
                 OR (NEW.entity_type = 'npc' AND NOT EXISTS (
                    SELECT 1 FROM npcs
                    WHERE npcs.id = NEW.entity_id AND npcs.scene_id = NEW.scene_id
                 ))
            BEGIN
                SELECT RAISE(ABORT, 'A ficha do token não pertence à campanha ou cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_board_token_update
            BEFORE UPDATE OF scene_id, entity_type, entity_id ON board_tokens
            WHEN (NEW.entity_type = 'agent' AND NOT EXISTS (
                    SELECT 1 FROM agents
                    JOIN scenes ON scenes.campaign_id = agents.campaign_id
                    WHERE agents.id = NEW.entity_id AND scenes.id = NEW.scene_id
                 ))
                 OR (NEW.entity_type = 'npc' AND NOT EXISTS (
                    SELECT 1 FROM npcs
                    WHERE npcs.id = NEW.entity_id AND npcs.scene_id = NEW.scene_id
                 ))
            BEGIN
                SELECT RAISE(ABORT, 'A ficha do token não pertence à campanha ou cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_board_marker_insert
            BEFORE INSERT ON board_markers
            WHEN (NEW.target_type = 'scene' AND (
                    NEW.target_id = NEW.scene_id
                    OR NOT EXISTS (
                        SELECT 1 FROM scenes AS source
                        JOIN scenes AS target ON target.campaign_id = source.campaign_id
                        WHERE source.id = NEW.scene_id AND target.id = NEW.target_id
                    )
                 ))
                 OR (NEW.target_type = 'poi' AND NOT EXISTS (
                    SELECT 1 FROM pois
                    WHERE pois.id = NEW.target_id AND pois.scene_id = NEW.scene_id
                 ))
                 OR (NEW.target_type = 'item' AND NOT EXISTS (
                    SELECT 1 FROM items
                    WHERE items.id = NEW.target_id AND items.scene_id = NEW.scene_id
                 ))
            BEGIN
                SELECT RAISE(ABORT, 'O marcador deve apontar para conteúdo da mesma cena ou campanha.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_board_marker_update
            BEFORE UPDATE OF scene_id, target_type, target_id ON board_markers
            WHEN (NEW.target_type = 'scene' AND (
                    NEW.target_id = NEW.scene_id
                    OR NOT EXISTS (
                        SELECT 1 FROM scenes AS source
                        JOIN scenes AS target ON target.campaign_id = source.campaign_id
                        WHERE source.id = NEW.scene_id AND target.id = NEW.target_id
                    )
                 ))
                 OR (NEW.target_type = 'poi' AND NOT EXISTS (
                    SELECT 1 FROM pois
                    WHERE pois.id = NEW.target_id AND pois.scene_id = NEW.scene_id
                 ))
                 OR (NEW.target_type = 'item' AND NOT EXISTS (
                    SELECT 1 FROM items
                    WHERE items.id = NEW.target_id AND items.scene_id = NEW.scene_id
                 ))
            BEGIN
                SELECT RAISE(ABORT, 'O marcador deve apontar para conteúdo da mesma cena ou campanha.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_poi_step_insert
            BEFORE INSERT ON pois
            WHEN NEW.step_id IS NOT NULL
                 AND NOT EXISTS (
                     SELECT 1 FROM scene_steps
                     WHERE id = NEW.step_id AND scene_id = NEW.scene_id
                 )
            BEGIN
                SELECT RAISE(ABORT, 'A etapa do ponto não pertence à cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_poi_step_update
            BEFORE UPDATE OF scene_id, step_id ON pois
            WHEN NEW.step_id IS NOT NULL
                 AND NOT EXISTS (
                     SELECT 1 FROM scene_steps
                     WHERE id = NEW.step_id AND scene_id = NEW.scene_id
                 )
            BEGIN
                SELECT RAISE(ABORT, 'A etapa do ponto não pertence à cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_test_relations_insert
            BEFORE INSERT ON tests
            WHEN (NEW.step_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM scene_steps
                     WHERE id = NEW.step_id AND scene_id = NEW.scene_id
                 ))
                 OR (NEW.poi_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM pois
                     WHERE id = NEW.poi_id AND scene_id = NEW.scene_id
                 ))
                 OR (NEW.poi_id IS NOT NULL AND NEW.step_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM pois
                     WHERE id = NEW.poi_id
                       AND scene_id = NEW.scene_id
                       AND step_id = NEW.step_id
                 ))
            BEGIN
                SELECT RAISE(ABORT, 'As relações do teste não pertencem à mesma cena e etapa.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_test_relations_update
            BEFORE UPDATE OF scene_id, step_id, poi_id ON tests
            WHEN (NEW.step_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM scene_steps
                     WHERE id = NEW.step_id AND scene_id = NEW.scene_id
                 ))
                 OR (NEW.poi_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM pois
                     WHERE id = NEW.poi_id AND scene_id = NEW.scene_id
                 ))
                 OR (NEW.poi_id IS NOT NULL AND NEW.step_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM pois
                     WHERE id = NEW.poi_id
                       AND scene_id = NEW.scene_id
                       AND step_id = NEW.step_id
                 ))
            BEGIN
                SELECT RAISE(ABORT, 'As relações do teste não pertencem à mesma cena e etapa.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_item_poi_insert
            BEFORE INSERT ON items
            WHEN NEW.poi_id IS NOT NULL
                 AND NOT EXISTS (
                     SELECT 1 FROM pois
                     WHERE id = NEW.poi_id AND scene_id = NEW.scene_id
                 )
            BEGIN
                SELECT RAISE(ABORT, 'O ponto do item não pertence à cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_item_poi_update
            BEFORE UPDATE OF scene_id, poi_id ON items
            WHEN NEW.poi_id IS NOT NULL
                 AND NOT EXISTS (
                     SELECT 1 FROM pois
                     WHERE id = NEW.poi_id AND scene_id = NEW.scene_id
                 )
            BEGIN
                SELECT RAISE(ABORT, 'O ponto do item não pertence à cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_item_test_insert
            BEFORE INSERT ON item_tests
            WHEN NOT EXISTS (
                SELECT 1 FROM items
                JOIN tests
                  ON tests.scene_id = items.scene_id
                 AND tests.poi_id = items.poi_id
                WHERE items.id = NEW.item_id AND tests.id = NEW.test_id
            )
            BEGIN
                SELECT RAISE(ABORT, 'O teste e o item devem pertencer ao mesmo ponto de interesse.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_item_test_update
            BEFORE UPDATE OF item_id, test_id ON item_tests
            WHEN NOT EXISTS (
                SELECT 1 FROM items
                JOIN tests
                  ON tests.scene_id = items.scene_id
                 AND tests.poi_id = items.poi_id
                WHERE items.id = NEW.item_id AND tests.id = NEW.test_id
            )
            BEGIN
                SELECT RAISE(ABORT, 'O teste e o item devem pertencer ao mesmo ponto de interesse.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_item_test_item_update
            BEFORE UPDATE OF scene_id, poi_id ON items
            WHEN EXISTS (
                SELECT 1 FROM item_tests
                JOIN tests ON tests.id = item_tests.test_id
                WHERE item_tests.item_id = NEW.id
                  AND (
                      tests.scene_id != NEW.scene_id
                      OR tests.poi_id IS NOT NEW.poi_id
                  )
            )
            BEGIN
                SELECT RAISE(ABORT, 'Remova ou atualize os testes vinculados antes de mover o item.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_item_test_test_update
            BEFORE UPDATE OF scene_id, poi_id ON tests
            WHEN EXISTS (
                SELECT 1 FROM item_tests
                JOIN items ON items.id = item_tests.item_id
                WHERE item_tests.test_id = NEW.id
                  AND (
                      items.scene_id != NEW.scene_id
                      OR items.poi_id IS NOT NEW.poi_id
                  )
            )
            BEGIN
                SELECT RAISE(ABORT, 'Remova ou atualize os itens vinculados antes de mover o teste.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_npc_step_appearance_insert
            BEFORE INSERT ON npc_step_appearances
            WHEN NOT EXISTS (
                SELECT 1 FROM npcs
                JOIN scene_steps ON scene_steps.scene_id = npcs.scene_id
                WHERE npcs.id = NEW.npc_id AND scene_steps.id = NEW.step_id
            )
            BEGIN
                SELECT RAISE(ABORT, 'A etapa do NPC não pertence à cena.');
            END;

            CREATE TRIGGER IF NOT EXISTS validate_npc_step_appearance_update
            BEFORE UPDATE OF npc_id, step_id ON npc_step_appearances
            WHEN NOT EXISTS (
                SELECT 1 FROM npcs
                JOIN scene_steps ON scene_steps.scene_id = npcs.scene_id
                WHERE npcs.id = NEW.npc_id AND scene_steps.id = NEW.step_id
            )
            BEGIN
                SELECT RAISE(ABORT, 'A etapa do NPC não pertence à cena.');
            END;
            """
        )
