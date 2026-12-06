import json
import logging
import os
import re
import sqlite3
import socket
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from .board_relations import VIDEO_CHUNK_BYTES
from .config import DB_PATH, HOST, PORT
from .database import get_db, init_db
from .routes_get import (
    fetch_all_data,
    fetch_board_scene_assets,
    fetch_campaign_board_assets,
    fetch_scene_media,
)
from .routes_post import handle_post, store_campaign_sound, store_scene_video
from .routes_update_delete import handle_delete, handle_put

STATIC_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web"
)


class UnsupportedMediaType(Exception):
    pass


class GMRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC_DIR, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def translate_path(self, path):
        translated = os.path.realpath(super().translate_path(path))
        static_root = os.path.realpath(STATIC_DIR)
        if translated == os.path.join(static_root, "index.html"):
            return translated

        for directory in ("assets", "css", "js"):
            allowed_root = os.path.realpath(os.path.join(static_root, directory))
            try:
                if os.path.commonpath((allowed_root, translated)) == allowed_root:
                    return translated
            except ValueError:
                continue

        return os.path.join(static_root, "__blocked_static_resource__")

    def log_message(self, format, *args):
        logging.debug("%s - " + format, self.address_string(), *args)

    def send_json(self, data, status=200):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def reject_api_request(self, message):
        self.close_connection = True
        self.send_json({"error": message}, 403)

    def read_json(self):
        content_type = self.headers.get("Content-Type", "")
        if content_type.partition(";")[0].strip().lower() != "application/json":
            raise UnsupportedMediaType("O corpo da requisição deve ser JSON.")

        length = int(self.headers.get("Content-Length", 0))
        if length < 0:
            raise ValueError("Content-Length inválido.")
        if length == 0:
            payload = {}
        else:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("O corpo da requisição deve ser um objeto JSON.")
        return payload

    def send_api_result(self, operation):
        try:
            data, status = operation()
        except sqlite3.IntegrityError:
            self.send_json({"error": "A operação viola uma relação entre registros."}, 409)
            return
        except UnsupportedMediaType as exc:
            self.close_connection = True
            self.send_json({"error": str(exc)}, 415)
            return
        except (KeyError, TypeError, ValueError) as exc:
            self.send_json({"error": str(exc)}, 400)
            return
        except sqlite3.Error:
            logging.exception("Falha ao processar requisição da API")
            self.send_json({"error": "Falha interna ao acessar os dados."}, 500)
            return
        self.send_json(data, status)

    def validate_api_request(self, require_origin=False):
        expected_host = f"{HOST}:{self.server.server_port}"
        request_host = self.headers.get("Host", "")
        if request_host.lower() != expected_host.lower():
            self.reject_api_request("Host da requisição não permitido.")
            return False

        fetch_site = self.headers.get("Sec-Fetch-Site")
        if fetch_site and fetch_site.lower() not in ("same-origin", "none"):
            self.reject_api_request("Origem da requisição não permitida.")
            return False

        origin = self.headers.get("Origin")
        if origin is None:
            if require_origin:
                self.reject_api_request("A origem da requisição é obrigatória.")
                return False
            return True

        expected_origin = f"http://{expected_host}"
        if origin.lower() != expected_origin.lower():
            self.reject_api_request("Origem da requisição não permitida.")
            return False
        return True

    def send_chunked_media(self, media_id, kind):
        try:
            media_id = int(media_id)
            if media_id <= 0:
                raise ValueError()
        except ValueError:
            self.send_json({"error": "ID de mídia inválido."}, 400)
            return

        with get_db() as conn:
            conn.execute("BEGIN")
            if kind == "video":
                row = conn.execute(
                    "SELECT video_mime AS mime, video_size AS size FROM scene_media WHERE id = ?",
                    (media_id,),
                ).fetchone()
                chunks_sql = """SELECT position, content FROM scene_media_chunks
                                WHERE media_id = ? AND position BETWEEN ? AND ? ORDER BY position"""
                label = "Vídeo"
            elif kind == "sound":
                row = conn.execute(
                    "SELECT mime, size FROM campaign_sounds WHERE id = ?", (media_id,)
                ).fetchone()
                chunks_sql = """SELECT position, content FROM campaign_sound_chunks
                                WHERE sound_id = ? AND position BETWEEN ? AND ? ORDER BY position"""
                label = "Áudio"
            else:
                raise ValueError("Tipo de mídia inválido.")
            if row is None or not row["mime"] or row["size"] <= 0:
                self.send_json({"error": f"{label} não encontrado."}, 404)
                return
            size = row["size"]
            start, end = 0, size - 1
            range_header = self.headers.get("Range")
            if range_header:
                match = re.fullmatch(r"bytes=(\d*)-(\d*)", range_header.strip())
                if not match or not any(match.groups()):
                    start = size
                elif not match.group(1):
                    suffix = int(match.group(2))
                    start = max(size - suffix, 0) if suffix else size
                else:
                    start = int(match.group(1))
                    if match.group(2):
                        end = min(int(match.group(2)), end)
                if start >= size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return

            first = start // VIDEO_CHUNK_BYTES
            last = end // VIDEO_CHUNK_BYTES
            chunks = conn.execute(chunks_sql, (media_id, first, last))
            self.send_response(206 if range_header else 200)
            self.send_header("Content-Type", row["mime"])
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(end - start + 1))
            if range_header:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            try:
                expected = first
                for chunk in chunks:
                    if chunk["position"] != expected:
                        raise OSError("Bloco de mídia ausente.")
                    offset = chunk["position"] * VIDEO_CHUNK_BYTES
                    self.wfile.write(chunk["content"][max(start - offset, 0):end - offset + 1])
                    expected += 1
                if expected != last + 1:
                    raise OSError("Bloco de mídia ausente.")
            except (OSError, sqlite3.Error):
                logging.exception("Falha ao transmitir %s %s", label, media_id)
                self.close_connection = True

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/":
            self.path = "/index.html"
            return super().do_GET()

        if parsed.path == "/api/data":
            if not self.validate_api_request():
                return
            self.send_api_result(lambda: (fetch_all_data(), 200))
            return
        path_parts = parsed.path.strip("/").split("/")
        if (len(path_parts) == 4 and
                ((path_parts[:2] == ["api", "scene_media"] and path_parts[3] == "video") or
                 (path_parts[:2] == ["api", "campaign_sounds"] and path_parts[3] == "audio"))):
            if self.validate_api_request():
                try:
                    self.send_chunked_media(
                        path_parts[2], "video" if path_parts[1] == "scene_media" else "sound"
                    )
                except sqlite3.Error:
                    logging.exception("Falha ao acessar mídia")
                    self.send_json({"error": "Falha interna ao acessar os dados."}, 500)
            return
        if len(path_parts) == 3 and path_parts[:2] == ["api", "scene_media"]:
            if not self.validate_api_request():
                return
            self.send_api_result(lambda: fetch_scene_media(path_parts[2]))
            return
        if (
            len(path_parts) == 5
            and path_parts[:3] == ["api", "board", "scenes"]
            and path_parts[4] == "assets"
        ):
            if not self.validate_api_request():
                return
            self.send_api_result(
                lambda: fetch_board_scene_assets(path_parts[3])
            )
            return
        if (
            len(path_parts) == 4
            and path_parts[:2] == ["api", "campaigns"]
            and path_parts[3] == "board_assets"
        ):
            if not self.validate_api_request():
                return
            self.send_api_result(
                lambda: fetch_campaign_board_assets(path_parts[2])
            )
            return

        return super().do_GET()

    def do_POST(self):
        if not self.validate_api_request(require_origin=True):
            return
        parsed = urlparse(self.path)
        if parsed.path in ("/api/scene_media/video", "/api/campaign_sounds/audio"):
            self.close_connection = True
            def upload_media():
                params = parse_qs(parsed.query)
                is_video = parsed.path == "/api/scene_media/video"
                owner_key = "scene_id" if is_video else "campaign_id"
                if any(len(params.get(key, [])) != 1 for key in (owner_key, "title")):
                    raise ValueError("Informe a associação e o título da mídia.")
                if self.headers.get("Transfer-Encoding"):
                    raise ValueError("Transfer-Encoding não é suportado.")
                length = int(self.headers.get("Content-Length", "0"))
                mime = self.headers.get("Content-Type", "").partition(";")[0].strip().lower()
                store = store_scene_video if is_video else store_campaign_sound
                return store(params[owner_key][0], params["title"][0], mime, length, self.rfile)
            self.send_api_result(upload_media)
            return
        self.send_api_result(lambda: handle_post(parsed.path, self.read_json()))

    def do_PUT(self):
        if not self.validate_api_request(require_origin=True):
            return
        parsed = urlparse(self.path)
        self.send_api_result(lambda: handle_put(parsed.path, self.read_json()))

    def do_DELETE(self):
        if not self.validate_api_request(require_origin=True):
            return
        parsed = urlparse(self.path)
        self.send_api_result(lambda: handle_delete(parsed.path))


def find_available_port(host, start_port):
    for p in range(start_port, start_port + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex((host, p)) != 0:
                return p
    return start_port


def main():
    init_db()
    active_port = find_available_port(HOST, PORT)
    server = ThreadingHTTPServer((HOST, active_port), GMRequestHandler)
    url = f"http://{HOST}:{active_port}"
    print("=" * 56)
    print("  ESCUDO DO MESTRE")
    print("=" * 56)
    print(f"  Servidor ativo em: {url}")
    print(f"  Banco de dados:    {DB_PATH}")
    print("  Mantenha esta janela aberta enquanto usar o sistema.")
    print("  Feche esta janela para encerrar o programa.")
    print("=" * 56)

    threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor encerrado.")


if __name__ == "__main__":
    main()
