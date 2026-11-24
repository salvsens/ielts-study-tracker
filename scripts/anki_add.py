#!/usr/bin/env python3
"""Добавляет новые карточки из vocab/anki-cards.csv в колоду Anki и запускает синхронизацию.

Запуск: python3 scripts/anki_add.py [--dry-run] [--no-sync]
Нужно открытое Anki на этом компьютере с дополнением AnkiConnect.
Карточки с уже существующей лицевой стороной пропускаются, поэтому запускать можно сколько угодно раз.
"""
import argparse
import csv
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARDS = ROOT / "vocab" / "anki-cards.csv"

URL = "http://127.0.0.1:8765"
DECK = "IELTS"
MODEL = "Basic"


def anki(action, **params):
    body = json.dumps({"action": action, "version": 6, "params": params}).encode()
    try:
        with urllib.request.urlopen(URL, body, timeout=60) as response:
            reply = json.load(response)
    except urllib.error.URLError:
        sys.exit("Anki не отвечает: откройте Anki на Mac и проверьте, что AnkiConnect установлен.")
    if reply["error"]:
        sys.exit(f"Ошибка AnkiConnect ({action}): {reply['error']}")
    return reply["result"]


def load_notes():
    with open(CARDS, encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    return [
        {
            "deckName": DECK,
            "modelName": MODEL,
            "fields": {"Front": row["front"].strip(), "Back": row["back"].strip()},
            "tags": row["tags"].split(),
            "options": {"allowDuplicate": False, "duplicateScope": "deck"},
        }
        for row in rows
    ]


def main():
    parser = argparse.ArgumentParser(description="Добавить карточки в Anki")
    parser.add_argument("--dry-run", action="store_true", help="только показать, что будет добавлено")
    parser.add_argument("--no-sync", action="store_true", help="не запускать синхронизацию")
    args = parser.parse_args()

    notes = load_notes()
    anki("createDeck", deck=DECK)
    fresh = [note for note, ok in zip(notes, anki("canAddNotes", notes=notes)) if ok]
    print(f"В файле {len(notes)}, новых {len(fresh)}")

    if args.dry_run:
        for note in fresh:
            print(f"  {note['fields']['Front']}")
        return
    if fresh:
        added = anki("addNotes", notes=fresh)
        print(f"Добавлено в колоду {DECK}: {sum(1 for note_id in added if note_id)}")
    if not args.no_sync:
        anki("sync")
        print("Синхронизация с AnkiWeb запущена")


if __name__ == "__main__":
    main()
