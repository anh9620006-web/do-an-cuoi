import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import log_agent


class LogAgentAuthenticationTests(unittest.TestCase):
    def test_authentication_exchanges_log_credential_for_short_lived_jwt(self):
        response = Mock()
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        response.read.return_value = json.dumps({
            "access_token": "signed-log-jwt",
            "expires_in": 3600,
        }).encode("utf-8")
        credential = "a" * 64

        with patch.object(log_agent.urllib.request, "urlopen", return_value=response) as urlopen:
            token, expires_in = log_agent.request_agent_access_token(
                "https://monitor.example.test/api/agent/auth",
                "ubuntu-agent-001",
                credential,
            )

        request = urlopen.call_args.args[0]
        self.assertEqual(request.full_url, "https://monitor.example.test/api/agent/auth")
        self.assertEqual(json.loads(request.data), {
            "agent_id": "ubuntu-agent-001",
            "token": credential,
            "agent_type": "log-agent",
        })
        self.assertEqual((token, expires_in), ("signed-log-jwt", 3600))


class LogAgentResponseTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.queue = log_agent.open_queue(Path(self.temporary_directory.name) / "queue.db")
        self.addCleanup(self.queue.close)

    def test_paused_log_response_is_distinguished_from_a_saved_log(self):
        event = log_agent.make_event(
            "ubuntu-agent-001", "ubuntu", "system", "INFO", "test", "queued"
        )
        log_agent.persist_collection(self.queue, [event], {})

        response_type = log_agent.handle_log_response(self.queue, event["event_id"], {
            "type": "log_paused",
            "event_id": event["event_id"],
        })

        self.assertEqual(response_type, "log_paused")
        self.assertEqual(self.queue.execute("SELECT COUNT(*) FROM events").fetchone()[0], 1)

    def test_successful_log_acknowledgment_removes_local_queue_item(self):
        event = log_agent.make_event(
            "ubuntu-agent-001", "ubuntu", "system", "INFO", "test", "queued"
        )
        log_agent.persist_collection(self.queue, [event], {})

        response_type = log_agent.handle_log_response(self.queue, event["event_id"], {
            "type": "log_ok",
            "event_id": event["event_id"],
        })

        self.assertEqual(response_type, "log_ok")
        self.assertEqual(self.queue.execute("SELECT COUNT(*) FROM events").fetchone()[0], 0)

    def test_queued_event_uses_current_agent_id_after_identity_change(self):
        queued = json.dumps({"agent_id": "old-agent-id", "message": "queued"})

        event = log_agent.prepare_queued_event(queued, "new-agent-id")

        self.assertEqual(event["agent_id"], "new-agent-id")

    def test_invalid_log_acknowledgment_is_rejected(self):
        with self.assertRaises(RuntimeError):
            log_agent.validate_log_response({
                "type": "error",
                "event_id": "event-1",
            }, "event-1")


class LogAgentCollectionTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary_directory.cleanup)
        self.root = Path(self.temporary_directory.name)
        self.queue = log_agent.open_queue(self.root / "queue.db")

    def tearDown(self):
        self.queue.close()

    def collect_files(self, path, checkpoints=None):
        return log_agent.collect_files(
            {"log_paths": [str(path)]},
            "ubuntu-agent-001",
            "ubuntu",
            checkpoints or {},
        )

    def save(self, events, checkpoints):
        log_agent.persist_collection(self.queue, events, checkpoints)

    def test_file_collection_resumes_from_checkpoint_without_replaying_old_lines(self):
        path = self.root / "application.log"
        path.write_text("first line\n", encoding="utf-8")

        first_events, first_checkpoints = self.collect_files(path)
        self.save(first_events, first_checkpoints)
        stored = log_agent.load_checkpoints(self.queue)
        path.write_text("first line\nsecond line\n", encoding="utf-8")

        next_events, next_checkpoints = self.collect_files(path, stored)
        self.save(next_events, next_checkpoints)

        self.assertEqual([event["message"] for event in next_events], ["second line"])
        self.assertEqual(self.queue.execute("SELECT COUNT(*) FROM events").fetchone()[0], 2)

    def test_application_log_path_is_classified_as_application_and_deduplicated(self):
        path = self.root / "application.log"
        path.write_text("same line\n", encoding="utf-8")

        first_events, checkpoints = self.collect_files(path)
        replayed_events, _ = self.collect_files(path)
        self.save(first_events + replayed_events, checkpoints)

        self.assertEqual(first_events[0]["source"], "application")
        self.assertEqual(first_events[0]["event_id"], replayed_events[0]["event_id"])
        self.assertEqual(self.queue.execute("SELECT COUNT(*) FROM events").fetchone()[0], 1)

    def test_partial_file_line_is_not_checkpointed_until_completed(self):
        path = self.root / "application.log"
        path.write_bytes(b"partial")

        first_events, first_checkpoints = self.collect_files(path)
        self.save(first_events, first_checkpoints)
        self.assertEqual(first_events, [])

        with path.open("ab") as handle:
            handle.write(b" line\n")
        next_events, next_checkpoints = self.collect_files(
            path, log_agent.load_checkpoints(self.queue)
        )
        self.save(next_events, next_checkpoints)

        self.assertEqual([event["message"] for event in next_events], ["partial line"])

    def test_copy_truncate_starts_new_file_generation(self):
        path = self.root / "application.log"
        path.write_text("previous content is longer\n", encoding="utf-8")
        first_events, checkpoints = self.collect_files(path)
        self.save(first_events, checkpoints)

        path.write_text("new\n", encoding="utf-8")
        next_events, next_checkpoints = self.collect_files(
            path, log_agent.load_checkpoints(self.queue)
        )
        self.save(next_events, next_checkpoints)

        self.assertEqual([event["message"] for event in next_events], ["new"])
        self.assertNotEqual(first_events[0]["event_id"], next_events[0]["event_id"])

    def test_renamed_rotation_and_new_file_are_both_collected(self):
        path = self.root / "application.log"
        path.write_text("already collected\n", encoding="utf-8")
        first_events, first_checkpoints = self.collect_files(path)
        self.save(first_events, first_checkpoints)

        with path.open("a", encoding="utf-8") as handle:
            handle.write("rotated tail\n")
        unacknowledged, _ = self.collect_files(path, log_agent.load_checkpoints(self.queue))
        path.rename(self.root / "application.log.1")
        path.write_text("new file line\n", encoding="utf-8")

        events, checkpoints = self.collect_files(path, log_agent.load_checkpoints(self.queue))
        self.save(events, checkpoints)

        self.assertEqual(
            {event["message"] for event in events},
            {"rotated tail", "new file line"},
        )
        rotated_event = next(event for event in events if event["message"] == "rotated tail")
        self.assertEqual(rotated_event["event_id"], unacknowledged[0]["event_id"])

    def test_journal_uses_cursor_and_stable_event_id(self):
        entry = {
            "__CURSOR": "cursor-2",
            "__REALTIME_TIMESTAMP": "1795452927764000",
            "PRIORITY": "3",
            "SYSLOG_IDENTIFIER": "sshd",
            "MESSAGE": "authentication failure",
        }
        completed = type("Completed", (), {
            "returncode": 0,
            "stdout": json.dumps(entry) + "\n-- cursor: cursor-2\n",
            "stderr": "",
        })()
        with patch.object(log_agent.subprocess, "run", return_value=completed) as run:
            events, checkpoint = log_agent.collect_journal(
                "ubuntu-agent-001", "ubuntu", {"cursor": "cursor-1"}
            )
        self.assertIn("--after-cursor=cursor-1", run.call_args.args[0])
        self.assertEqual(checkpoint["cursor"], "cursor-2")
        self.assertEqual(
            events[0]["event_id"],
            log_agent.stable_event_id("journal:ubuntu-agent-001", "cursor-2"),
        )
        self.assertEqual(events[0]["level"], "ERROR")

    def test_queue_limit_failure_does_not_advance_checkpoint(self):
        original_limit = log_agent.MAX_QUEUE_ROWS
        log_agent.MAX_QUEUE_ROWS = 0
        self.addCleanup(setattr, log_agent, "MAX_QUEUE_ROWS", original_limit)
        event = log_agent.make_event(
            "ubuntu-agent-001", "ubuntu", "system", "INFO", "test", "queued"
        )

        with self.assertRaises(RuntimeError):
            self.save([event], {"journal": {"cursor": "next"}})

        self.assertEqual(self.queue.execute("SELECT COUNT(*) FROM events").fetchone()[0], 0)
        self.assertEqual(self.queue.execute("SELECT COUNT(*) FROM checkpoints").fetchone()[0], 0)

    def test_event_message_respects_tcp_size_budget_for_utf8(self):
        event = log_agent.make_event(
            "ubuntu-agent-001", "ubuntu", "application", "INFO", "test", "é" * 100_000
        )

        self.assertLessEqual(len(event["message"].encode("utf-8")), log_agent.MAX_LOG_LINE_BYTES)


if __name__ == "__main__":
    unittest.main()
