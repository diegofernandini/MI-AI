import unittest
from unittest.mock import patch

from src.agent_manager import AgentManager
from src.blueprint_engine import BlueprintEngine
from src.data_ingestor import DataIngestor


class ResearchSourceSelectionTests(unittest.TestCase):
    def test_academic_search_discards_nonacademic_results(self):
        hits = [
            {
                "title": "Peer-reviewed study",
                "body": "Research summary",
                "href": "https://journals.example.edu/article",
            },
            {
                "title": "WhatsApp Web",
                "body": "Messaging service",
                "href": "https://web.whatsapp.com/",
            },
            {
                "title": "Publisher paper",
                "body": "Research abstract",
                "href": "https://journals.nature.com/article",
            },
        ]

        class FakeDDGS:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                pass

            def text(self, _query, max_results):
                return hits[:max_results]

        with patch("src.data_ingestor.DDGS", FakeDDGS):
            results = DataIngestor.__new__(DataIngestor).search_academic(
                "research topic", max_results=3
            )

        self.assertEqual(
            [result["url"] for result in results],
            [
                "https://journals.example.edu/article",
                "https://journals.nature.com/article",
            ],
        )

    def test_curator_receives_candidates_and_does_not_fallback_to_unselected(self):
        manager = AgentManager.__new__(AgentManager)
        candidates = [
            {"title": "Relevant paper", "summary": "About the requested topic", "url": "https://arxiv.org/1"},
            {"title": "WhatsApp Web", "summary": "Messaging", "url": "https://web.whatsapp.com/"},
        ]
        captured = {}

        def fake_run_agent_task(_role, _prompt, _context, task):
            captured["task"] = task
            return "[[0]]"

        manager._run_agent_task = fake_run_agent_task
        selected = manager.select_best_sources(candidates, "requested topic")

        self.assertIn("Relevant paper", captured["task"])
        self.assertIn("https://web.whatsapp.com/", captured["task"])
        self.assertEqual(selected, [candidates[0]])

        manager._run_agent_task = lambda *_args: "No valid indices"
        self.assertEqual(manager.select_best_sources(candidates, "requested topic"), [])

    def test_explore_stops_when_no_sources_are_curated(self):
        source = {
            "title": "Candidate paper",
            "summary": "Candidate abstract",
            "url": "https://arxiv.org/abs/1234",
            "source": "arXiv",
        }

        class FakeIngestor:
            def search_arxiv(self, *_args, **_kwargs):
                return [source]

            def search_academic(self, *_args, **_kwargs):
                return []

        manager = AgentManager.__new__(AgentManager)
        manager.select_best_sources = lambda *_args: []
        manager._run_agent_task = lambda *_args: self.fail(
            "Synthesis should not run without selected research sources"
        )
        engine = BlueprintEngine.__new__(BlueprintEngine)
        engine.agent_manager = manager
        engine.ingestor = FakeIngestor()
        engine.log_callback = None

        with patch("src.blueprint_engine.time.sleep"):
            result = engine.run_literature_relation_exploration(["one", "two"])

        self.assertIn("no encontró fuentes académicas", result["report"])


if __name__ == "__main__":
    unittest.main()
