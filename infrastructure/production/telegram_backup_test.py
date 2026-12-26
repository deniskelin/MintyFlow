import os
import hashlib
import json
import shutil
import sys
from email.parser import BytesParser
from email.policy import default
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import telegram_backup as bot


class BackupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        bot.CONFIG.mkdir()
        for name, value in {"token": "123:TEST_TOKEN", "chat": "-456", "confirmed": "-456"}.items():
            (bot.CONFIG / name).write_text(value)
        Path("current.env").write_text("VERSION=v2.10.1\n")
        Path("backup.key").write_text("NEVER-SEND")
        Path("backups").mkdir()
        self.stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        self.path = Path(f"backups/daily-{self.stamp}.age")
        self.keys = Path(str(self.path) + ".keys")
        for item in (self.path, self.keys):
            item.write_bytes(b"age-encryption.org/v1\n" + item.name.encode())
        self.target = {"ok": True, "result": {"id": -456, "type": "channel"}}
        self.sent = {"ok": True, "result": [
            {"chat": {"id": -456}, "document": {"file_name": f.name}} for f in (self.path, self.keys)
        ]}
        mocked = patch.object(bot, "request")
        self.request = mocked.start()
        self.addCleanup(mocked.stop)

    def test_pair_and_replay(self):
        self.request.side_effect = [self.target, {"ok": False, "error_code": 429,
                                                 "parameters": {"retry_after": 0}}, self.sent]
        bot.send(self.path)
        bot.send(self.path)
        self.assertEqual(self.request.call_count, 3)
        _, method, _, body = self.request.call_args.args
        self.assertEqual(method, "sendMediaGroup")
        for item in (self.path, self.keys):
            self.assertIn(item.read_bytes(), body)
            self.assertIn(bot.hashlib.sha256(item.read_bytes()).hexdigest().encode(), body)
        self.assertEqual(body.count(b"v2.10.1"), 2)
        for hidden in (b"NEVER-SEND", b"TEST_TOKEN", b"backup.key"):
            self.assertNotIn(hidden, body)

    def test_reject_unsafe_input_before_network(self):
        with self.assertRaises(bot.Failure):
            bot.send(Path("backup.key"))
        with self.assertRaisesRegex(bot.Failure, "stale"):
            bot.send(Path("backups/daily-20000101T000000Z.age"))
        with patch.object(bot, "LIMIT", 1), self.assertRaisesRegex(bot.Failure, "large"):
            bot.send(self.path)
        self.keys.write_bytes(b"plaintext")
        with self.assertRaisesRegex(bot.Failure, "ciphertext"):
            bot.send(self.path)
        (bot.CONFIG / "confirmed").write_text("123")
        with self.assertRaisesRegex(bot.Failure, "confirmed"):
            bot.send(self.path)
        self.request.assert_not_called()

    def test_public_channel(self):
        self.target["result"]["username"] = "public"
        self.request.return_value = self.target
        with self.assertRaisesRegex(bot.Failure, "public"):
            bot.send(self.path)
        self.request.assert_called_once()

    def test_partial(self):
        self.sent["result"].pop()
        self.request.side_effect = [self.target, self.sent]
        with self.assertRaisesRegex(bot.Failure, "partial"):
            bot.send(self.path)
        with self.assertRaisesRegex(bot.Failure, "check chat"):
            bot.send(self.path)
        self.assertEqual(self.request.call_count, 2)

    def test_timeout_keeps_local_copy_and_blocks_replay(self):
        self.request.side_effect = [self.target, TimeoutError()]
        with self.assertRaises(TimeoutError):
            bot.send(self.path)
        with self.assertRaises(bot.Failure):
            bot.send(self.path)
        self.assertTrue(self.keys.exists() and self.path.exists())
        self.assertEqual(self.request.call_count, 2)

    @patch("time.sleep")
    def test_retry_limit(self, sleep):
        self.request.side_effect = [self.target] + [{"ok": False, "error_code": 429}] * 3
        with self.assertRaisesRegex(bot.Failure, "rejected"):
            bot.send(self.path)
        self.assertEqual(sleep.call_count, 2)


def simulate_download(archive):
    """Capture the multipart request and save only what the chat would receive."""
    if Path("current.env").exists() or Path("download").exists():
        raise RuntimeError("expected an isolated fixture directory")
    bot.CONFIG.mkdir()
    for name, value in {"token": "123:TEST_TOKEN", "chat": "-456", "confirmed": "-456"}.items():
        (bot.CONFIG / name).write_text(value)
    Path("current.env").write_text("VERSION=v2.10.1\n")
    output = Path("download/backups")
    output.mkdir(parents=True)
    shutil.copy("backup.key", output.parent / "backup.key")

    def capture(token, method, content_type, body):
        if method == "getChat":
            return {"ok": True, "result": {"id": -456, "type": "channel"}}
        header = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode()
        message = BytesParser(policy=default).parsebytes(header + body)
        fields = {p.get_param("name", header="content-disposition"): p for p in message.iter_parts()}
        messages = []
        for doc in json.loads(fields["media"].get_payload(decode=True)):
            part = fields[doc["media"].removeprefix("attach://")]
            name = part.get_filename()
            data = part.get_payload(decode=True)
            digest = doc["caption"].split()[-1]
            assert name in (archive.name, archive.name + ".keys")
            assert digest == hashlib.sha256(data).hexdigest()
            (output / name).write_bytes(data)
            print(digest)
            messages.append({"chat": {"id": -456}, "document": {"file_name": name}})
        return {"ok": True, "result": messages}

    with patch.object(bot, "request", capture):
        bot.send(archive)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--simulate":
        simulate_download(Path(sys.argv[2]))
    else:
        unittest.main()
