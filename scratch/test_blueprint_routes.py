import os
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
import server


class FakeBlueprintEngine:
    def __init__(self, **kwargs):
        pass

    def _result(self):
        return {"report": "# Blueprint smoke test", "transcript": "smoke test"}

    def run_research_roadmap(self, *args):
        return self._result()

    def run_synergy_matrix(self, *args):
        return self._result()

    def run_literature_relation_exploration(self, *args):
        return self._result()

    def run_deep_ask(self, *args):
        return self._result()

    def run_batch_organize(self, *args):
        return self._result()


class BlueprintRouteTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)
        self.vault = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.vault.cleanup()

    def test_all_blueprint_routes_accept_plugin_payloads(self):
        payloads = [
            ("/blueprint/roadmap", {"message": "test", "vault_path": self.vault.name}),
            ("/blueprint/synergy", {"topics": ["one", "two"], "vault_path": self.vault.name}),
            ("/blueprint/explore", {"topics": ["one", "two"], "vault_path": self.vault.name}),
            ("/blueprint/ask", {"message": "test", "vault_path": self.vault.name}),
            ("/blueprint/organize", {"vault_path": self.vault.name}),
        ]

        with (
            patch.object(server, "BlueprintEngine", FakeBlueprintEngine),
            patch.object(server, "save_to_vault", new_callable=AsyncMock),
            patch.object(server, "save_transcript_log", return_value="transcript.log"),
        ):
            for endpoint, payload in payloads:
                with self.subTest(endpoint=endpoint):
                    response = self.client.post(endpoint, json=payload)
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertIn("RESULT:", response.text)

    def test_synergy_requires_two_nonempty_text_topics(self):
        response = self.client.post("/blueprint/synergy", json={"topics": []})
        self.assertEqual(response.status_code, 400)


if __name__ == "__main__":
    unittest.main()
