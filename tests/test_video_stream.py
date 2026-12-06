import base64
import http.client
import io
import json
import os
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from urllib.parse import urlencode

from app import database
from app.board_relations import MAX_STREAMED_VIDEO_BYTES, VIDEO_CHUNK_BYTES
from app.config import HOST
from app.database import get_db
from app.routes_get import fetch_all_data, fetch_campaign_board_assets, fetch_scene_media
from app.routes_post import handle_post, store_campaign_sound, store_scene_video
from app.server import GMRequestHandler


class VideoStreamTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_patch = patch.object(database, "DB_PATH", os.path.join(self.temp.name, "test.db"))
        self.db_patch.start()
        database.init_db()
        with get_db() as conn:
            campaign = conn.execute("INSERT INTO campaigns (name) VALUES ('Teste')").lastrowid
            self.campaign = campaign
            self.scene = conn.execute(
                "INSERT INTO scenes (campaign_id, title) VALUES (?, 'Cena')", (campaign,)
            ).lastrowid
        self.server = ThreadingHTTPServer((HOST, 0), GMRequestHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = f"http://{HOST}:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.db_patch.stop()
        self.temp.cleanup()

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection(HOST, self.server.server_port, timeout=120)
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        connection.close()
        return result

    def upload(self, size):
        prefix = b"\x00\x00\x00\x18ftypisom"
        def contents():
            yield prefix
            remaining = size - len(prefix)
            block = b"x" * VIDEO_CHUNK_BYTES
            while remaining:
                amount = min(len(block), remaining)
                yield block[:amount]
                remaining -= amount
        path = "/api/scene_media/video?" + urlencode({"scene_id": self.scene, "title": "Cinemática"})
        status, _, data = self.request("POST", path, contents(), {
            "Origin": self.origin,
            "Content-Type": "video/mp4",
            "Content-Length": str(size),
        })
        self.assertEqual(status, 201, data)
        return json.loads(data)["id"]

    def test_stream_upload_range_export_and_cascade(self):
        size = 2 * VIDEO_CHUNK_BYTES + 37
        media_id = self.upload(size)
        metadata, status = fetch_scene_media(media_id)
        self.assertEqual(status, 200)
        self.assertEqual(metadata["data_url"], "")
        self.assertEqual(metadata["video_mime"], "video/mp4")
        self.assertEqual(metadata["video_url"], f"/api/scene_media/{media_id}/video")
        status, headers, body = self.request(
            "GET", metadata["video_url"],
            headers={"Range": f"bytes={VIDEO_CHUNK_BYTES - 2}-{VIDEO_CHUNK_BYTES + 3}"},
        )
        self.assertEqual(status, 206)
        self.assertEqual(headers["Content-Range"], f"bytes {VIDEO_CHUNK_BYTES - 2}-{VIDEO_CHUNK_BYTES + 3}/{size}")
        self.assertEqual(body, b"x" * 6)
        status, _, body = self.request("GET", metadata["video_url"], headers={"Range": "bytes=-5"})
        self.assertEqual((status, body), (206, b"x" * 5))
        status, headers, _ = self.request("GET", metadata["video_url"], headers={"Range": f"bytes={size}-"})
        self.assertEqual(status, 416)
        self.assertEqual(headers["Content-Range"], f"bytes */{size}")
        status, _, body = self.request("GET", metadata["video_url"])
        self.assertEqual(status, 200)
        self.assertEqual(len(body), size)
        self.assertEqual(fetch_campaign_board_assets(self.campaign)[0]["scene_media"], [])
        status, _, _ = self.request(
            "DELETE", f"/api/scene_media/{media_id}", headers={"Origin": self.origin}
        )
        self.assertEqual(status, 200)
        with get_db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM scene_media_chunks").fetchone()[0], 0)

    def test_rejected_and_interrupted_uploads_leave_no_records(self):
        for data, length, mime in (
            (b"incorrect", 9, "video/mp4"),
            (b"\x00\x00\x00\x18ftypisom", 100, "video/mp4"),
            (b"", MAX_STREAMED_VIDEO_BYTES + 1, "video/mp4"),
            (b"", 1, "text/plain"),
        ):
            with self.subTest(length=length, mime=mime), self.assertRaises(ValueError):
                store_scene_video(self.scene, "Teste", mime, length, io.BytesIO(data))
        with get_db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM scene_media").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM scene_media_chunks").fetchone()[0], 0)

    def test_binary_upload_requires_same_origin_and_valid_content(self):
        path = "/api/scene_media/video?" + urlencode({"scene_id": self.scene, "title": "Teste"})
        video = b"\x00\x00\x00\x18ftypisom"
        for origin, mime, body, expected in (
            ("http://attacker.example", "video/mp4", video, 403),
            (self.origin, "video/mp4", b"invalid", 400),
            (self.origin, "text/plain", video, 400),
        ):
            status, _, _ = self.request("POST", path, body, {
                "Origin": origin, "Content-Type": mime,
            })
            self.assertEqual(status, expected)
        with get_db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM scene_media").fetchone()[0], 0)

    def test_campaign_sound_upload_range_and_delete(self):
        sound = b"RIFF" + b"\x00" * 4 + b"WAVE" + b"x" * (VIDEO_CHUNK_BYTES + 30)
        path = "/api/campaign_sounds/audio?" + urlencode({
            "campaign_id": self.campaign, "title": "Chuva.wav"
        })
        status, _, data = self.request("POST", path, sound, {
            "Origin": self.origin, "Content-Type": "audio/wav",
        })
        self.assertEqual(status, 201, data)
        sound_id = json.loads(data)["id"]
        self.assertEqual(fetch_all_data()["campaign_sounds"], [
            {"id": sound_id, "campaign_id": self.campaign, "title": "Chuva.wav"}
        ])
        audio_url = f"/api/campaign_sounds/{sound_id}/audio"
        status, headers, body = self.request(
            "GET", audio_url,
            headers={"Range": f"bytes={VIDEO_CHUNK_BYTES - 2}-{VIDEO_CHUNK_BYTES + 3}"},
        )
        self.assertEqual((status, body), (206, b"x" * 6))
        self.assertEqual(headers["Content-Type"], "audio/wav")
        self.assertEqual(headers["Content-Range"], f"bytes {VIDEO_CHUNK_BYTES - 2}-{VIDEO_CHUNK_BYTES + 3}/{len(sound)}")
        status, _, body = self.request("GET", audio_url)
        self.assertEqual((status, body), (200, sound))
        status, _, _ = self.request("DELETE", f"/api/campaign_sounds/{sound_id}", headers={"Origin": self.origin})
        self.assertEqual(status, 200)
        with get_db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM campaign_sound_chunks").fetchone()[0], 0)
        self.assertEqual(self.request("GET", audio_url)[0], 404)

    def test_invalid_or_interrupted_campaign_sounds_are_rolled_back(self):
        for data, length, mime in (
            (b"incorrect", 9, "audio/mpeg"),
            (b"ID3test", 100, "audio/mpeg"),
            (b"", MAX_STREAMED_VIDEO_BYTES + 1, "audio/mpeg"),
            (b"", 1, "text/plain"),
        ):
            with self.subTest(length=length, mime=mime), self.assertRaises(ValueError):
                store_campaign_sound(self.campaign, "Teste", mime, length, io.BytesIO(data))
        with get_db() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM campaign_sounds").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM campaign_sound_chunks").fetchone()[0], 0)

    def test_supported_sound_signatures(self):
        examples = (
            ("audio/mpeg", b"ID3musica"),
            ("audio/wav", b"RIFF\x00\x00\x00\x00WAVE"),
            ("audio/ogg", b"OggSsom"),
            ("audio/mp4", b"\x00\x00\x00\x18ftypM4A "),
        )
        for mime, data in examples:
            with self.subTest(mime=mime):
                result, status = store_campaign_sound(self.campaign, "Som", mime, len(data), io.BytesIO(data))
                self.assertEqual(status, 201)
                response, headers, body = self.request("GET", f"/api/campaign_sounds/{result['id']}/audio")
                self.assertEqual((response, headers["Content-Type"], body), (200, mime, data))

    def test_campaign_sound_rejects_foreign_origin_and_cascades_with_campaign(self):
        path = "/api/campaign_sounds/audio?" + urlencode({
            "campaign_id": self.campaign, "title": "Som.mp3"
        })
        sound = b"ID3" + b"conteudo"
        self.assertEqual(self.request("POST", path, sound, {
            "Origin": "http://attacker.example", "Content-Type": "audio/mpeg"
        })[0], 403)
        self.assertEqual(self.request("POST", path, sound, {
            "Origin": self.origin, "Content-Type": "audio/mpeg"
        })[0], 201)
        with get_db() as conn:
            conn.execute("DELETE FROM campaigns WHERE id = ?", (self.campaign,))
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM campaign_sounds").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM campaign_sound_chunks").fetchone()[0], 0)

    def test_legacy_video_import_remains_playable_and_is_omitted_from_export(self):
        data_url = "data:video/mp4;base64," + base64.b64encode(
            b"\x00\x00\x00\x18ftypisom"
        ).decode("ascii")
        result, status = handle_post("/api/campaigns/import", {"campaign": {
            "name": "Importada", "scenes": [{
                "id": 1, "title": "Cena", "scene_media": [{
                    "title": "Vídeo antigo", "kind": "video", "data_url": data_url,
                }],
            }],
        }})
        self.assertEqual(status, 201)
        with get_db() as conn:
            media_id = conn.execute(
                """SELECT scene_media.id FROM scene_media
                   JOIN scenes ON scenes.id = scene_media.scene_id
                   WHERE scenes.campaign_id = ?""", (result["id"],)
            ).fetchone()[0]
        self.assertEqual(fetch_scene_media(media_id)[0]["data_url"], data_url)
        self.assertEqual(fetch_campaign_board_assets(result["id"])[0]["scene_media"], [])

    @unittest.skipUnless(os.environ.get("TEST_LARGE_VIDEO") == "1", "teste opcional de 301 MiB")
    def test_upload_over_300_mib(self):
        size = 301 * 1024 * 1024
        media_id = self.upload(size)
        status, headers, body = self.request(
            "GET", f"/api/scene_media/{media_id}/video",
            headers={"Range": f"bytes={size - 12}-{size - 1}"},
        )
        self.assertEqual((status, body), (206, b"x" * 12))
        self.assertEqual(headers["Content-Range"], f"bytes {size - 12}-{size - 1}/{size}")


if __name__ == "__main__":
    unittest.main()
