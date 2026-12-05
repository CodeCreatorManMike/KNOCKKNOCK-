"""Serve the local preview and store form entries outside the public directory."""
import argparse
import json
import os
import re
import sqlite3
from datetime import datetime
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
FIELDS = {
    "/api/newsletter": {"email": 254, "consent": 100},
    "/api/promoters": {"name": 100, "email": 254, "instagram": 120, "snapchat": 120, "pitch": 2000},
    "/api/venues": {"name": 100, "email": 254, "mobile": 24, "notes": 2000, "venue": 160, "date": 10, "time": 5},
}
SURVEY = json.loads((ROOT / "dist/survey.json").read_text())
FIELDS["/api/survey"] = {q["id"]: (300 if q.get("type") == "text" else 2000 if q.get("multiple") else 120) for q in SURVEY}
FIELDS["/api/survey"].update({q["id"] + "_note": 300 for q in SURVEY if "other" in q})
OPTIONAL = {"notes"} | {q["id"] for q in SURVEY if q.get("type") == "text"}
UK = ZoneInfo("Europe/London")


class Handler(SimpleHTTPRequestHandler):
    def reply(self, code, message):
        data = json.dumps({"message": message}).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        fields = FIELDS.get(self.path)
        if not fields:
            return self.reply(404, "Unknown form.")
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != self.headers.get("Host"):
            return self.reply(403, "Open the form on the local site.")
        if self.headers.get_content_type() != "application/x-www-form-urlencoded":
            return self.reply(415, "Use the form on this site.")
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 32768:
                return self.reply(413, "Please shorten your entry.")
            raw = parse_qs(self.rfile.read(size).decode(), max_num_fields=len(fields))
            entry = {key: raw.get(key, [""])[0].strip() for key in fields}
            if any(len(value) > fields[key] or (not value and key not in OPTIONAL and not key.endswith("_note")) for key, value in entry.items()):
                raise ValueError
            if self.path == "/api/survey":
                for q in SURVEY:
                    answer = entry[q["id"]]
                    if q.get("type") == "text":
                        continue
                    values = json.loads(answer) if q.get("multiple") and answer.startswith("[") else [answer]
                    if (not isinstance(values, list) or not 1 <= len(values) <= q.get("limit", 1)
                            or any(value not in q["choices"] for value in values)
                            or len(set(values)) != len(values)
                            or (len(values) > 1 and q.get("exclusive") in values)
                            or (entry.get(q["id"] + "_note") and q.get("other") not in values)):
                        raise ValueError
                    if q.get("multiple"):
                        entry[q["id"]] = values
            elif not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", entry["email"]):
                return self.reply(400, "Please enter a valid email address.")
            if self.path == "/api/newsletter":
                if entry["consent"] != "Email me about Knock Knock events and offers.":
                    return self.reply(400, "Please confirm your email preference.")
                entry["email"] = entry["email"].lower()
            if "date" in entry:
                mobile = "".join(entry["mobile"].split())
                if not re.fullmatch(r"(?:0|\+44)7[1-57-9][0-9]{8}", mobile):
                    return self.reply(400, "Enter a UK mobile number, for example 07700 900123.")
                requested = datetime.fromisoformat(entry["date"] + "T" + entry["time"])
                if requested <= datetime.now(UK).replace(tzinfo=None):
                    return self.reply(400, "Choose a future meeting time.")
        except (KeyError, ValueError):
            return self.reply(400, "Check the fields and try again.")
        try:
            with sqlite3.connect(self.server.database) as db:
                db.execute("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)")
                if self.path == "/api/newsletter":
                    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS newsletter_email ON entries(lower(json_extract(details,'$.email'))) WHERE kind='newsletter'")
                db.execute("INSERT OR IGNORE INTO entries(kind,received,details) VALUES (?,CURRENT_TIMESTAMP,?)",
                           (self.path.split("/")[-1], json.dumps(entry)))
        except sqlite3.Error:
            return self.reply(503, "Couldn’t save your entry. Please try again.")
        message = ("Your meeting request is saved. Your preferred time is awaiting confirmation."
                   if "date" in entry else "Thanks! Your promoter application is saved for the team.")
        if self.path == "/api/newsletter":
            return self.reply(201, "You’re on the list. See you on a Friday!")
        self.reply(201, "Thanks for your answers." if self.path == "/api/survey" else message)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--database", type=Path, default=ROOT / ".local" / "requests.sqlite3")
    args = parser.parse_args()
    os.umask(0o077)
    args.database.parent.mkdir(parents=True, exist_ok=True)
    with ThreadingHTTPServer((args.bind, args.port), partial(Handler, directory=str(ROOT / "dist"))) as server:
        server.database = args.database
        server.serve_forever()
