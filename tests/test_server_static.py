import http.client
import os
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

from app.config import HOST
from app.server import GMRequestHandler, STATIC_DIR


class ApiRequestSecurityTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer((HOST, 0), GMRequestHandler)
        self.thread = threading.Thread(target=self.server.serve_forever)
        self.thread.daemon = True
        self.thread.start()
        self.origin = f"http://{HOST}:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, method, path, headers=None, body=None):
        connection = http.client.HTTPConnection(HOST, self.server.server_port)
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        response.read()
        status = response.status
        connection.close()
        return status

    def test_api_rejects_unexpected_host(self):
        self.assertEqual(
            self.request("GET", "/api/data", {"Host": "attacker.example"}),
            403,
        )

    def test_api_rejects_cross_origin_reads_and_writes(self):
        self.assertEqual(
            self.request(
                "GET",
                "/api/data",
                {"Origin": "http://attacker.example"},
            ),
            403,
        )
        self.assertEqual(
            self.request(
                "GET",
                "/api/data",
                {"Sec-Fetch-Site": "cross-site"},
            ),
            403,
        )
        self.assertEqual(
            self.request(
                "POST",
                "/api/campaigns",
                {
                    "Origin": "http://attacker.example",
                    "Content-Type": "application/json",
                },
                body="{}",
            ),
            403,
        )

    def test_api_requires_origin_for_writes(self):
        self.assertEqual(
            self.request(
                "DELETE",
                "/api/campaigns/1",
                {"Host": f"{HOST}:{self.server.server_port}"},
            ),
            403,
        )

    def test_api_requires_json_content_type_for_writes(self):
        self.assertEqual(
            self.request(
                "POST",
                "/api/campaigns",
                {
                    "Origin": self.origin,
                    "Content-Type": "text/plain",
                },
                body="{}",
            ),
            415,
        )

    def test_api_accepts_same_origin_json_writes(self):
        with patch("app.server.handle_post", return_value=({"ok": True}, 201)):
            status = self.request(
                "POST",
                "/api/campaigns",
                {
                    "Origin": self.origin,
                    "Content-Type": "application/json",
                },
                body="{}",
            )
        self.assertEqual(status, 201)

    def test_api_accepts_local_reads_without_origin(self):
        with patch("app.server.fetch_all_data", return_value={"campaigns": []}):
            status = self.request(
                "GET",
                "/api/data",
                {"Host": f"{HOST}:{self.server.server_port}"},
            )
        self.assertEqual(status, 200)

    def test_board_asset_routes_accept_local_reads(self):
        headers = {"Host": f"{HOST}:{self.server.server_port}"}
        with patch(
            "app.server.fetch_board_scene_assets",
            return_value=({"map_image_data": "", "token_images": {}}, 200),
        ):
            scene_status = self.request(
                "GET", "/api/board/scenes/7/assets", headers
            )
        with patch(
            "app.server.fetch_campaign_board_assets",
            return_value=({"scene_maps": {}, "token_images": {}}, 200),
        ):
            campaign_status = self.request(
                "GET", "/api/campaigns/3/board_assets", headers
            )
        self.assertEqual((scene_status, campaign_status), (200, 200))


class StaticResourceTests(unittest.TestCase):
    def setUp(self):
        self.handler = GMRequestHandler.__new__(GMRequestHandler)
        self.handler.directory = STATIC_DIR
        self.root = os.path.realpath(STATIC_DIR)

    def test_allows_application_assets(self):
        translated = self.handler.translate_path("/css/layout.css")
        self.assertEqual(
            translated, os.path.realpath(os.path.join(self.root, "css", "layout.css"))
        )

    def test_blocks_project_files_and_traversal(self):
        blocked_target = os.path.join(self.root, "__blocked_static_resource__")
        for request_path, private_file in (
            ("/server.py", os.path.join(self.root, "server.py")),
            ("/escudo_mestre.db", os.path.join(self.root, "escudo_mestre.db")),
            ("/css/../server.py", os.path.join(self.root, "server.py")),
        ):
            with self.subTest(request_path=request_path):
                translated = self.handler.translate_path(request_path)
                self.assertEqual(translated, blocked_target)
                self.assertNotEqual(translated, os.path.realpath(private_file))


if __name__ == "__main__":
    unittest.main()
