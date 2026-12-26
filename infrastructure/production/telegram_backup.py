"""Send a completed production snapshot. No inbound bot commands."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sys
import time
from datetime import datetime, timezone


class Failure(Exception):
    pass


LIMIT = 50_000_000
CONFIG = Path("backup-telegram")
VERSION = r"v[0-9]+\.[0-9]+\.[0-9]+"


def destination():
    chat = (CONFIG / "chat").read_text().strip()
    if not re.fullmatch(r"-?[1-9]\d{0,15}", chat) or (CONFIG / "confirmed").read_text().strip() != chat:
        raise Failure("destination not confirmed")
    token = (CONFIG / "token").read_text().strip()
    if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
        raise Failure("invalid bot configuration")
    return int(chat), token


def snapshot(path):
    match = re.fullmatch(r"backups/(?:daily|manual|before-" + VERSION + r")-(\d{8}T\d{6}Z)\.age", path.as_posix())
    if not match:
        raise Failure("invalid archive name")
    stamp = match[1]
    created = datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    if not 0 <= time.time() - created.timestamp() <= 26 * 3600:
        raise Failure("stale or future archive")
    files = []
    for item in (path, Path(str(path) + ".keys")):
        if item.is_symlink() or not item.is_file():
            raise Failure("incomplete pair")
        if item.stat().st_size > LIMIT:
            raise Failure("file too large")
        data = item.read_bytes()
        if not data.startswith(b"age-encryption.org/v1\n"):
            raise Failure("expected age ciphertext")
        files.append((item.name, data, hashlib.sha256(data).hexdigest()))
    return stamp, files


def album(chat, stamp, version, files):
    boundary = secrets.token_hex(24)
    parts = []
    media = []

    def field(name, value, extra=""):
        header = f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"{extra}\r\n\r\n'
        parts.extend([header.encode(), value, b"\r\n"])

    field("chat_id", str(chat).encode())
    for i, (name, data, digest) in enumerate(files):
        field(f"file{i}", data, f'; filename="{name}"\r\nContent-Type: application/octet-stream')
        media.append({"type": "document", "media": f"attach://file{i}",
                      "caption": f"MintyFlow {version} · {stamp}\n{name}\nSHA-256 {digest}"})
    field("media", json.dumps(media).encode())
    parts.append(f"--{boundary}--\r\n".encode())
    return f"multipart/form-data; boundary={boundary}", b"".join(parts)


def request(token, method, content_type, body):
    conn = http.client.HTTPSConnection("api.telegram.org", timeout=60)
    try:
        for attempt in range(3):
            try:
                conn.connect()
                break
            except OSError:
                conn.close()
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
        conn.request("POST", f"/bot{token}/{method}", body, {"Content-Type": content_type})
        response = conn.getresponse()
        return json.loads(response.read(256 * 1024))
    finally:
        conn.close()


def send(path):
    chat, token = destination()
    stamp, files = snapshot(path)
    state = CONFIG / "receipts"
    state.mkdir(exist_ok=True)
    receipt = state / path.name
    identity = [chat, *(item[2] for item in files)]

    def record(status):
        temp = receipt.with_suffix(".tmp")
        with temp.open("w") as out:
            json.dump([identity, status], out)
            out.flush()
            os.fsync(out.fileno())
        temp.replace(receipt)

    if receipt.exists():
        previous, status = json.loads(receipt.read_text())
        if previous != identity or status != "sent":
            raise Failure("check chat before retrying")
        return
    version = re.search("^VERSION=(" + VERSION + ")$", Path("current.env").read_text(), re.M)
    if not version:
        raise Failure("missing release version")
    info = request(token, "getChat", "application/json", json.dumps({"chat_id": chat}).encode())
    target = info.get("result", {})
    public = target.get("type") != "private" and (target.get("username") or target.get("active_usernames"))
    if (not info.get("ok") or target.get("id") != chat or public
            or target.get("type") not in ("private", "group", "supergroup", "channel")):
        raise Failure("unavailable or public destination")
    payload = album(chat, stamp, version[1], files)
    for attempt in range(3):
        record("pending")
        result = request(token, "sendMediaGroup", *payload)
        if result.get("ok") is False and 400 <= result.get("error_code", 0) < 500:
            receipt.unlink()
            delay = result.get("parameters", {}).get("retry_after", 1)
            if result["error_code"] == 429 and attempt < 2 and 0 <= delay <= 30:
                time.sleep(delay)
                continue
            raise Failure("Telegram rejected upload")
        messages = result.get("result", [])
        if (result.get("ok") is not True or len(messages) != 2 or
                any(m["chat"]["id"] != chat for m in messages) or
                sorted(m["document"]["file_name"] for m in messages) != sorted(f[0] for f in files)):
            raise Failure("partial or uncertain delivery, verify chat")
        record("sent")
        return


if __name__ == "__main__":
    os.umask(0o077)
    try:
        send(Path(sys.argv[1]))
    except Failure as err:
        sys.exit(f"telegram-backup: {err}")
    except Exception:
        sys.exit("telegram-backup: delivery unconfirmed, check configuration and chat")
