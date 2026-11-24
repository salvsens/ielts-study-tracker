#!/usr/bin/env python3
"""Локальный сайт для заданий: PDF слева, поля ответа справа, ответы — в answers/.

Запуск: python3 app/serve.py [--port 8000] [--answers ПАПКА] [--no-open]
Только стандартная библиотека, страницы книг рисует pdf.js из app/vendor/.
Сайт доступен только с этого компьютера.
"""
import argparse
import csv
import json
import re
import shutil
import sys
import webbrowser
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
TASKS = ROOT / "tasks"
BOOKS = ROOT / "resources" / "books"
PROGRESS = ROOT / "progress"
TIPS = ROOT / "tips"
RECORDINGS = ROOT / "speaking" / "audio"
TIPS_ORDER = ["reading", "listening", "writing-task1", "writing-task2", "speaking"]

# Те же правила подсчёта, что у scripts/status.py, чтобы цифры совпадали
sys.path.insert(0, str(ROOT / "scripts"))
import status as plan  # noqa: E402

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/vendor/pdf.min.mjs": ("vendor/pdf.min.mjs", "text/javascript; charset=utf-8"),
    "/vendor/pdf.worker.min.mjs": ("vendor/pdf.worker.min.mjs", "text/javascript; charset=utf-8"),
}
AUDIO_TYPES = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".webm": "audio/webm", ".ogg": "audio/ogg"}
# Что присылает MediaRecorder: Chrome — webm, Safari — mp4
RECORDING_EXT = {"audio/webm": ".webm", "audio/mp4": ".m4a", "audio/ogg": ".ogg"}
FIELD_KEY = re.compile(r"^[a-z0-9_-]+$")
MAX_RECORDING = 60_000_000
TASK_ID = re.compile(r"^[a-z0-9-]+$")
MAX_BODY = 1_000_000


def load_tasks():
    """Сначала занятия, свежая неделя сверху, потом задания на время по группам."""
    tasks = [json.loads(path.read_text(encoding="utf-8")) for path in TASKS.glob("*.json")]
    return sorted(tasks, key=lambda t: (t.get("kind") != "lesson", -t.get("week", 0), t["pack"], t["order"]))


def find_task(task_id):
    if not TASK_ID.match(task_id or ""):
        return None
    path = TASKS / f"{task_id}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def markdown_table(text, heading=None):
    """Строки markdown-таблицы без разделителя; первая — заголовок."""
    if heading:
        parts = text.split(heading, 1)
        if len(parts) < 2:
            return []
        text = parts[1].split("\n## ", 1)[0]
    rows = []
    for line in text.splitlines():
        if not line.startswith("|"):
            continue
        cells = [c.strip().replace("**", "") for c in line.strip().strip("|").split("|")]
        if not all(set(c) <= set("-: ") for c in cells):
            rows.append(cells)
    return rows


def week_view(week, today):
    done = plan.done_slots(week)
    return {
        "week": int(week["week"]),
        "start": week["start"],
        "end": week["end"],
        "phase": week["phase"],
        "mock": bool(week["mock"].strip()),
        "status": week["status"].strip(),
        "closed": date.fromisoformat(week["end"]) < today,
        "done": len(done),
        "tasks": [{"slot": s, "task": week[f"{s}_task"], "done": week[f"{s}_done"].strip()} for s in plan.SLOTS],
        "tutor": week["tutor"].strip(),
        "tutor_done": week["tutor_done"].strip(),
    }


def build_stats(answers_dir, today=None):
    today = today or date.today()
    weeks = plan.load(plan.SCHEDULE)
    sessions = plan.load(plan.SESSIONS)
    current = plan.find_week(weeks, today)
    closed = plan.closed_weeks(weeks, today)
    first, recent = plan.last_sessions(sessions, today)
    minutes = [plan.minutes_of(s) for s in recent]
    shown = weeks[: int(current["week"])] if current else (closed or weeks[:1])

    with open(PROGRESS / "mock-tests.csv", encoding="utf-8", newline="") as f:
        mocks = list(csv.DictReader(f))
    errors = markdown_table((PROGRESS / "errors.md").read_text(encoding="utf-8"))[1:]
    scores = markdown_table((PROGRESS / "dashboard.md").read_text(encoding="utf-8"), "## Последние баллы")
    with open(ROOT / "vocab" / "anki-cards.csv", encoding="utf-8", newline="") as f:
        cards = sum(1 for _ in csv.DictReader(f))
    answers = [p for p in answers_dir.glob("*.json") if "demo-" not in p.name] if answers_dir.is_dir() else []

    return {
        "today": today.isoformat(),
        "current": week_view(current, today) if current else None,
        "first_week": week_view(weeks[0], today),
        "totals": {
            "weeks_closed": len(closed),
            "weeks_total": len(weeks),
            "sessions_done": plan.count_done(weeks, today),
            "streak": plan.streak(closed),
            "window_start": first.isoformat(),
            "sessions_4w": len(recent),
            "planned_4w": sum(1 for s in recent if s["session"].strip() in plan.SLOTS),
            "minutes_4w": sum(m for m in minutes if m is not None),
            "minutes_unknown": minutes.count(None),
        },
        "weeks": [week_view(w, today) for w in shown],
        "mocks": [m for m in mocks if m["notes"].strip() != "план"],
        "next_mock": next(({"date": m["date"], "label": m["label"]} for m in mocks if m["date"] > today.isoformat()), None),
        "scores": scores,
        "errors": [{"criterion": e[0], "wrote": e[1], "right": e[2], "rule": e[3],
                    "count": int(e[4]) if e[4].isdigit() else 1, "last": e[5]} for e in errors if len(e) >= 6],
        "sessions": sessions[::-1][:10],
        "anki_cards": cards,
        "answers": len(answers),
        "warnings": plan.warnings(weeks, closed, sessions),
    }


def load_tips():
    """Файлы tips/*.md: сначала по TIPS_ORDER, новые — в конце по алфавиту."""
    paths = [p for p in TIPS.glob("*.md") if p.name != "README.md"]
    paths.sort(key=lambda p: (TIPS_ORDER.index(p.stem) if p.stem in TIPS_ORDER else len(TIPS_ORDER), p.stem))
    tips = []
    for path in paths:
        text = path.read_text(encoding="utf-8")
        title = next((line[2:].strip() for line in text.splitlines() if line.startswith("# ")), path.stem)
        tips.append({"id": path.stem, "title": title, "text": text})
    return tips


def save_recording(task_id, key, ext, body):
    """Запись голоса из занятия: новым файлом, прошлые дубли остаются."""
    RECORDINGS.mkdir(parents=True, exist_ok=True)
    stem = f"{date.today().isoformat()}_{task_id}_{key}"
    attempt = 1
    while True:
        name = f"{stem}{ext}" if attempt == 1 else f"{stem}-{attempt}{ext}"
        try:
            with open(RECORDINGS / name, "xb") as f:
                f.write(body)
            return name
        except FileExistsError:
            attempt += 1


def save_answer(folder, payload):
    """Сохраняет новым файлом: прошлые попытки не перезаписываются."""
    folder.mkdir(parents=True, exist_ok=True)
    stem = f"{date.today().isoformat()}_{payload['id']}"
    attempt = 1
    while True:
        name = f"{stem}.json" if attempt == 1 else f"{stem}-{attempt}.json"
        try:
            with open(folder / name, "x", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
                f.write("\n")
            return name
        except FileExistsError:
            attempt += 1


class Handler(BaseHTTPRequestHandler):
    answers_dir = ROOT / "answers"

    def log_message(self, *args):
        pass

    def allowed_host(self):
        # Защита от чужих сайтов, которые обращаются к localhost через свой домен
        host = self.headers.get("Host", "").rsplit(":", 1)[0]
        return host in ("127.0.0.1", "localhost")

    def send_body(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        self.send_body(status, json.dumps(data, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def send_audio(self, name):
        # Как с PDF: только файлы из известных папок, путь сверяется со списком
        known = {p.relative_to(folder).as_posix(): p for folder in (BOOKS, TASKS, RECORDINGS) if folder.is_dir()
                 for p in folder.rglob("*") if p.suffix.lower() in AUDIO_TYPES}
        if name not in known:
            return self.send_json(404, {"error": "запись не найдена"})
        path = known[name]
        self.send_response(200)
        self.send_header("Content-Type", AUDIO_TYPES[path.suffix.lower()])
        self.send_header("Content-Length", str(path.stat().st_size))
        self.end_headers()
        try:
            with open(path, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_pdf(self, name):
        # Имя сверяется со списком файлов, поэтому выйти из этих папок нельзя
        known = {p.name: p for folder in (TASKS, BOOKS) for p in folder.glob("*.pdf")}
        if name not in known:
            return self.send_json(404, {"error": "книга не найдена"})
        path = known[name]
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header("Content-Length", str(path.stat().st_size))
        self.end_headers()
        try:
            with open(path, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if not self.allowed_host():
            return self.send_json(403, {"error": "только localhost"})
        url = urlparse(self.path)
        if url.path in STATIC:
            name, content_type = STATIC[url.path]
            return self.send_body(200, (APP / name).read_bytes(), content_type)
        if url.path == "/api/tasks":
            done = sorted(p.name for p in self.answers_dir.glob("*.json")) if self.answers_dir.is_dir() else []
            rows = [{k: t.get(k) for k in ("id", "title", "pack", "skill", "kind", "minutes")} for t in load_tasks()]
            for row in rows:
                row["done"] = [n for n in done if re.search(rf"^\d{{4}}-\d\d-\d\d_{row['id']}(-\d+)?\.json$", n)]
            return self.send_json(200, rows)
        if url.path == "/api/tips":
            return self.send_json(200, load_tips())
        if url.path == "/api/stats":
            return self.send_json(200, build_stats(self.answers_dir))
        if url.path == "/api/task":
            task = find_task(parse_qs(url.query).get("id", [""])[0])
            return self.send_json(200, task) if task else self.send_json(404, {"error": "задание не найдено"})
        if url.path.startswith("/audio/"):
            return self.send_audio(unquote(url.path[len("/audio/"):]))
        if url.path.startswith("/books/"):
            return self.send_pdf(unquote(url.path[len("/books/"):]))
        return self.send_json(404, {"error": "нет такой страницы"})

    def receive_recording(self, query):
        task_id = query.get("task", [""])[0]
        key = query.get("key", [""])[0]
        ext = RECORDING_EXT.get(self.headers.get("Content-Type", "").split(";")[0])
        if not find_task(task_id) or not FIELD_KEY.match(key):
            return self.send_json(400, {"error": "неизвестное занятие или поле"})
        if not ext:
            return self.send_json(415, {"error": "нужна аудиозапись"})
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_RECORDING:
            return self.send_json(413, {"error": "неверный размер"})
        return self.send_json(200, {"file": save_recording(task_id, key, ext, self.rfile.read(length))})

    def do_POST(self):
        if not self.allowed_host():
            return self.send_json(403, {"error": "запрещено"})
        url = urlparse(self.path)
        if url.path == "/api/recording":
            return self.receive_recording(parse_qs(url.query))
        if url.path != "/api/submit":
            return self.send_json(403, {"error": "запрещено"})
        if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            return self.send_json(415, {"error": "нужен JSON"})
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BODY:
            return self.send_json(413, {"error": "неверный размер"})
        try:
            payload = json.loads(self.rfile.read(length))
        except ValueError:
            return self.send_json(400, {"error": "сломанный JSON"})
        if not isinstance(payload, dict) or not find_task(payload.get("id")):
            return self.send_json(400, {"error": "неизвестное задание"})
        return self.send_json(200, {"file": save_answer(self.answers_dir, payload)})


def main():
    parser = argparse.ArgumentParser(description="Локальный сайт для заданий IELTS")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--answers", type=Path, default=ROOT / "answers", help="куда сохранять ответы")
    parser.add_argument("--no-open", action="store_true", help="не открывать браузер")
    args = parser.parse_args()

    Handler.answers_dir = args.answers
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    url = f"http://localhost:{args.port}"
    print(f"Открыто на {url}. Остановить: Ctrl+C")
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nОстановлено")


if __name__ == "__main__":
    main()
