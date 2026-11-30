import hashlib
import json
import logging
import os
import re
import socket
import sqlite3
import subprocess
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse


CONFIG_PATH = Path(os.getenv("LOG_AGENT_CONFIG", "/etc/log-agent/config.json"))
QUEUE_PATH = Path(os.getenv("LOG_AGENT_QUEUE", "/var/lib/log-agent/queue.db"))
MAX_QUEUE_ROWS = 100_000
MAX_MESSAGE_BYTES = 256 * 1024
MAX_LOG_LINE_BYTES = 64 * 1024
INITIAL_FILE_TAIL_BYTES = 1024 * 1024


def load_config():
    with CONFIG_PATH.open("r", encoding="utf-8") as handle:
        config = json.load(handle)
    credential = config.get("log_token") or config.get("token")
    missing = [
        key for key, value in (
            ("agent_id", config.get("agent_id")),
            ("log_token", credential),
            ("server_host", config.get("server_host")),
            ("server_port", config.get("server_port")),
            ("auth_url", config.get("auth_url")),
        ) if not value
    ]
    if missing:
        raise RuntimeError("Missing configuration: " + ", ".join(missing))
    auth_url = urlparse(config["auth_url"])
    if auth_url.scheme != "https" or not auth_url.hostname or auth_url.username or auth_url.password:
        raise RuntimeError("Agent authentication URL must use HTTPS.")
    if not isinstance(credential, str) or not re.fullmatch(r"[a-fA-F0-9]{64}", credential):
        raise RuntimeError("Log Agent credential must be a 64-character token.")
    config["token"] = credential
    return config


def request_agent_access_token(auth_url, agent_id, token):
    request = urllib.request.Request(
        auth_url,
        data=json.dumps({
            "agent_id": agent_id,
            "token": token,
            "agent_type": "log-agent",
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=15) as response:
        result = json.loads(response.read().decode("utf-8"))
    access_token = result.get("access_token")
    expires_in = result.get("expires_in")
    if not isinstance(access_token, str) or not access_token or not isinstance(expires_in, int):
        raise RuntimeError("Backend returned an invalid Log Agent access token response.")
    return access_token, expires_in


def open_queue(queue_path=QUEUE_PATH):
    queue_path = Path(queue_path)
    queue_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(queue_path), timeout=30)
    connection.execute(
        "CREATE TABLE IF NOT EXISTS events "
        "(event_id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL)"
    )
    connection.execute(
        "CREATE TABLE IF NOT EXISTS checkpoints "
        "(name TEXT PRIMARY KEY, value TEXT NOT NULL)"
    )
    connection.commit()
    return connection


def load_checkpoints(connection):
    return dict(connection.execute("SELECT name, value FROM checkpoints").fetchall())


def persist_collection(connection, events, checkpoints):
    try:
        connection.execute("BEGIN IMMEDIATE")
        connection.executemany(
            "INSERT OR IGNORE INTO events(event_id, payload, created_at) VALUES (?, ?, ?)",
            [
                (
                    event["event_id"],
                    json.dumps(event, ensure_ascii=False),
                    datetime.now(timezone.utc).isoformat(),
                )
                for event in events
            ],
        )
        count = connection.execute("SELECT COUNT(*) FROM events").fetchone()[0]
        if count > MAX_QUEUE_ROWS:
            raise RuntimeError(
                f"SQLite queue reached its {MAX_QUEUE_ROWS} event limit; "
                "collection checkpoints were not advanced."
            )
        connection.executemany(
            "INSERT INTO checkpoints(name, value) VALUES (?, ?) "
            "ON CONFLICT(name) DO UPDATE SET value = excluded.value",
            [(name, json.dumps(value, separators=(",", ":"))) for name, value in checkpoints.items()],
        )
        connection.commit()
    except Exception:
        connection.rollback()
        raise


def normalize_level(raw_level):
    level = str(raw_level or "INFO").upper()
    return level if level in {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"} else "INFO"


def stable_event_id(source, identity):
    return hashlib.sha256(f"{source}:{identity}".encode("utf-8")).hexdigest()


def make_event(agent_id, hostname, source, level, service, message, event_id=None, timestamp=None):
    encoded_message = message.encode("utf-8")
    if len(encoded_message) > MAX_LOG_LINE_BYTES:
        message = encoded_message[:MAX_LOG_LINE_BYTES].decode("utf-8", errors="ignore")
    return {
        "event_id": event_id or stable_event_id("uuid", os.urandom(32).hex()),
        "agent_id": agent_id,
        "hostname": hostname,
        "timestamp": timestamp or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "source": source,
        "level": normalize_level(level),
        "service": service,
        "message": message,
    }


def journal_level(entry):
    try:
        priority = int(entry.get("PRIORITY", "6"))
    except (TypeError, ValueError):
        priority = 6
    if priority <= 3:
        return "CRITICAL" if priority <= 2 else "ERROR"
    if priority == 4:
        return "WARNING"
    if priority == 7:
        return "DEBUG"
    return "INFO"


def collect_journal(agent_id, hostname, checkpoint=None):
    checkpoint = checkpoint or {}
    cursor = checkpoint.get("cursor")
    since = checkpoint.get("since")
    command = ["journalctl", "--quiet", "--no-pager", "--output=json", "--show-cursor"]
    if cursor:
        command.append(f"--after-cursor={cursor}")
    else:
        if not since:
            since = datetime.now(timezone.utc).isoformat()
        command.append(f"--since={since}")

    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired) as error:
        raise RuntimeError(f"journalctl collection failed: {error}") from error
    if result.returncode:
        detail = result.stderr.strip()
        raise RuntimeError(f"journalctl exited with status {result.returncode}: {detail}")

    events = []
    next_cursor = cursor
    for line in result.stdout.splitlines():
        if line.startswith("-- cursor:"):
            next_cursor = line.partition(":")[2].strip() or next_cursor
            continue
        if not line.strip():
            continue
        try:
            entry = json.loads(line)
        except json.JSONDecodeError as error:
            raise RuntimeError("journalctl returned invalid JSON.") from error
        entry_cursor = entry.get("__CURSOR")
        if entry_cursor:
            next_cursor = entry_cursor
        if not entry_cursor:
            continue

        raw_message = entry.get("MESSAGE", "")
        if isinstance(raw_message, list):
            raw_message = bytes(raw_message).decode("utf-8", errors="replace")
        try:
            timestamp = datetime.fromtimestamp(
                int(entry["__REALTIME_TIMESTAMP"]) / 1_000_000,
                timezone.utc,
            ).isoformat().replace("+00:00", "Z")
        except (KeyError, TypeError, ValueError, OSError):
            timestamp = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        events.append(make_event(
            agent_id,
            hostname,
            "system",
            journal_level(entry),
            str(entry.get("SYSLOG_IDENTIFIER") or entry.get("_SYSTEMD_UNIT") or "journal"),
            str(raw_message),
            event_id=stable_event_id(f"journal:{agent_id}", entry_cursor),
            timestamp=timestamp,
        ))

    return events, {"cursor": next_cursor, "since": since}


def _file_identity(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino


def _file_source(path):
    normalized = str(path).lower()
    return "application" if "/app/" in normalized or "application" in path.name.lower() else "system"


def _find_rotated_file(path, device, inode):
    for candidate in path.parent.glob(path.name + ".*"):
        try:
            if _file_identity(candidate) == (device, inode):
                return candidate
        except OSError:
            continue
    return None


def _read_file_events(
    path,
    offset,
    generation,
    agent_id,
    hostname,
    source,
    flush_partial=False,
    identity_path=None,
):
    events = []
    identity_path = identity_path or path
    with path.open("rb") as handle:
        stat = os.fstat(handle.fileno())
        handle.seek(offset)
        while True:
            line_start = handle.tell()
            raw_line = handle.readline()
            if not raw_line:
                break
            if not raw_line.endswith(b"\n") and not flush_partial:
                break
            message = raw_line.rstrip(b"\r\n").decode("utf-8", errors="replace")
            if message.strip():
                identity = (
                    f"{agent_id}:{hostname}:{identity_path.resolve()}:"
                    f"{stat.st_dev}:{stat.st_ino}:{generation}:{line_start}"
                )
                level = "ERROR" if any(
                    word in message.lower() for word in ("error", "failed", "failure")
                ) else "INFO"
                events.append(make_event(
                    agent_id,
                    hostname,
                    source,
                    level,
                    str(identity_path),
                    message,
                    event_id=stable_event_id("file", identity),
                ))
            offset = handle.tell()
    return events, offset


def collect_files(config, agent_id, hostname, checkpoints=None):
    checkpoints = checkpoints or {}
    events = []
    updates = {}
    for configured in config.get("log_paths", []):
        path = Path(configured)
        checkpoint_name = "file:" + str(path.resolve())
        raw_checkpoint = checkpoints.get(checkpoint_name)
        try:
            checkpoint = json.loads(raw_checkpoint) if raw_checkpoint else None
            if not path.exists() or not path.is_file():
                logging.warning("Configured log file is not available: %s", path)
                continue

            device, inode = _file_identity(path)
            generation = 0
            if checkpoint:
                generation = int(checkpoint.get("generation", 0))
                previous_identity = (checkpoint.get("device"), checkpoint.get("inode"))
                if previous_identity != (device, inode):
                    rotated = _find_rotated_file(path, *previous_identity)
                    if rotated is None:
                        raise RuntimeError(
                            f"Log file rotated but its previous inode is unavailable: {path}"
                        )
                    old_events, _ = _read_file_events(
                        rotated,
                        int(checkpoint.get("offset", 0)),
                        generation,
                        agent_id,
                        hostname,
                        _file_source(path),
                        flush_partial=True,
                        identity_path=path,
                    )
                    events.extend(old_events)
                    generation += 1
                    offset = 0
                else:
                    offset = int(checkpoint.get("offset", 0))
                    if path.stat().st_size < offset:
                        generation += 1
                        offset = 0
            else:
                offset = max(0, path.stat().st_size - INITIAL_FILE_TAIL_BYTES)
                if offset:
                    with path.open("rb") as handle:
                        handle.seek(offset)
                        handle.readline()
                        offset = handle.tell()

            source = _file_source(path)
            file_events, offset = _read_file_events(
                path, offset, generation, agent_id, hostname, source
            )
            events.extend(file_events)
            updates[checkpoint_name] = {
                "device": device,
                "inode": inode,
                "offset": offset,
                "generation": generation,
            }
        except (OSError, ValueError, json.JSONDecodeError) as error:
            raise RuntimeError(f"Could not collect configured log file {path}: {error}") from error
    return events, updates


class TcpTransport:
    def __init__(self, config):
        self.config = config
        self.socket = None
        self.buffer = ""

    def connect(self):
        self.close()
        access_token, _ = request_agent_access_token(
            self.config["auth_url"],
            self.config["agent_id"],
            self.config["token"],
        )
        sock = socket.create_connection(
            (self.config["server_host"], int(self.config["server_port"])),
            timeout=10,
        )
        sock.settimeout(15)
        sock.sendall((json.dumps({
            "type": "auth",
            "agent_id": self.config["agent_id"],
            "token": access_token,
        }, separators=(",", ":")) + "\n").encode("utf-8"))
        response = self.read_response(sock)
        if response.get("type") != "auth_ok":
            sock.close()
            raise RuntimeError("Agent authentication failed")
        self.socket = sock

    def close(self):
        if self.socket:
            try:
                self.socket.close()
            except OSError:
                pass
            self.socket = None
        self.buffer = ""

    def read_response(self, sock):
        while "\n" not in self.buffer:
            chunk = sock.recv(4096)
            if not chunk:
                raise RuntimeError("Server closed the connection")
            self.buffer += chunk.decode("utf-8", errors="replace")
            if len(self.buffer.encode("utf-8")) > MAX_MESSAGE_BYTES:
                raise RuntimeError("Server response too large")
        line, self.buffer = self.buffer.split("\n", 1)
        return json.loads(line)

    def send(self, message):
        if not self.socket:
            self.connect()
        payload = json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n"
        if len(payload.encode("utf-8")) > MAX_MESSAGE_BYTES:
            raise RuntimeError("Log message too large")
        self.socket.sendall(payload.encode("utf-8"))
        return self.read_response(self.socket)


def validate_log_response(response, event_id):
    response_type = response.get("type")
    if response.get("event_id") != event_id or response_type not in {"log_ok", "log_paused"}:
        raise RuntimeError(f"Server did not acknowledge log event {event_id}")
    return response_type


def handle_log_response(queue, event_id, response):
    response_type = validate_log_response(response, event_id)
    if response_type == "log_ok":
        queue.execute("DELETE FROM events WHERE event_id = ?", (event_id,))
        queue.commit()
    return response_type


def prepare_queued_event(payload, agent_id):
    event = json.loads(payload)
    if not isinstance(event, dict):
        raise ValueError("Queued log event must be a JSON object")
    event["agent_id"] = agent_id
    return event


def run():
    config = load_config()
    agent_id = config["agent_id"]
    hostname = os.getenv("LOG_AGENT_HOSTNAME") or socket.gethostname()
    transport = TcpTransport(config)
    queue = open_queue()
    heartbeat_seconds = int(config.get("heartbeat_seconds", 30))
    collect_seconds = int(config.get("collect_seconds", 30))
    last_collect = 0
    last_heartbeat = 0
    log_monitoring_enabled = True
    paused_warning_shown = False

    while True:
        now = time.monotonic()
        if now - last_collect >= collect_seconds:
            try:
                stored = load_checkpoints(queue)
                journal_checkpoint = json.loads(stored["journal"]) if stored.get("journal") else None
                journal_events, next_journal_checkpoint = collect_journal(
                    agent_id, hostname, journal_checkpoint
                )
                file_events, file_checkpoints = collect_files(
                    config, agent_id, hostname, stored
                )
                persist_collection(
                    queue,
                    journal_events + file_events,
                    {"journal": next_journal_checkpoint, **file_checkpoints},
                )
                last_collect = now
            except (OSError, RuntimeError, ValueError, json.JSONDecodeError) as error:
                logging.error("Log collection failed; checkpoints were not advanced: %s", error)

        try:
            if now - last_heartbeat >= heartbeat_seconds:
                response = transport.send({
                    "type": "heartbeat",
                    "agent_id": agent_id,
                    "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                })
                if response.get("type") != "heartbeat_ok":
                    raise RuntimeError("Server did not acknowledge heartbeat")
                log_monitoring_enabled = response.get("log_monitoring_enabled", True) is True
                if log_monitoring_enabled:
                    paused_warning_shown = False
                elif not paused_warning_shown:
                    logging.warning(
                        "Server Log monitoring is disabled; queued events will stay on this machine."
                    )
                    paused_warning_shown = True
                last_heartbeat = now

            if log_monitoring_enabled:
                rows = queue.execute(
                    "SELECT event_id, payload FROM events ORDER BY created_at ASC LIMIT 100"
                ).fetchall()
                for event_id, payload in rows:
                    event = prepare_queued_event(payload, agent_id)
                    response = transport.send({"type": "log", "event": event})
                    response_type = handle_log_response(queue, event_id, response)
                    if response_type == "log_paused":
                        log_monitoring_enabled = False
                        if not paused_warning_shown:
                            logging.warning(
                                "Server Log monitoring is disabled; queued events will stay on this machine."
                            )
                            paused_warning_shown = True
                        break
        except (OSError, RuntimeError, json.JSONDecodeError) as error:
            logging.error("TCP transport failed; queued logs will be retried: %s", error)
            transport.close()

        time.sleep(min(heartbeat_seconds, collect_seconds, 10))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    run()
