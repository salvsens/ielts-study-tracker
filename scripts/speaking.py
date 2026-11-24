#!/usr/bin/env python3
"""Расшифровка Speaking с паузами: whisper.cpp даёт слова со временем, ffmpeg — тишину.

Запуск: python3 scripts/speaking.py ЗАПИСЬ... [--title "Part 1: Food"] [--out speaking/ФАЙЛ.md]
Несколько записей (Part 1, 2, 3) — один файл разбора, по разделу на запись.
Нужны ffmpeg и whisper-cli (brew install ffmpeg whisper-cpp) и модель ggml-small.en.bin
в ~/.local/share/whisper/ (или путь в переменной WHISPER_MODEL).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import date
from pathlib import Path

MODEL = Path(os.environ.get("WHISPER_MODEL", Path.home() / ".local/share/whisper/ggml-small.en.bin"))
# Подсказка модели: без неё whisper выбрасывает «эээ» и «ммм» из текста
PROMPT = "Umm, let me think, uh, er, I mean, like, you know, hmm, so, erm, ah."
FILLERS = {"um", "umm", "uh", "uhm", "er", "erm", "eh", "ehm", "ah", "hmm", "mm", "mmm"}
PAUSE = 1.0        # пауза, которую видно в транскрипте, сек
LONG_PAUSE = 2.0   # долгая пауза
SILENCE_DB = -35   # тише этого — тишина


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True, check=True)


def to_wav(source, folder):
    wav = Path(folder) / (Path(source).stem + ".wav")
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(source), "-ar", "16000", "-ac", "1", str(wav)])
    return wav


def duration(wav):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(wav)]).stdout
    return float(out.strip())


def silences(wav):
    """Отрезки тишины от ffmpeg: [(начало, конец)], не короче PAUSE."""
    err = subprocess.run(
        ["ffmpeg", "-i", str(wav), "-af", f"silencedetect=noise={SILENCE_DB}dB:d={PAUSE}", "-f", "null", "-"],
        capture_output=True, text=True).stderr
    starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", err)]
    return list(zip(starts, ends))


def words(wav, folder):
    """Слова со временем: whisper режет вывод по одному слову."""
    base = Path(folder) / wav.stem
    run(["whisper-cli", "-m", str(MODEL), "-f", str(wav), "-l", "en", "--prompt", PROMPT,
         "--max-len", "1", "--split-on-word", "-oj", "-of", str(base), "-np"])
    data = json.loads(Path(f"{base}.json").read_text(encoding="utf-8"))
    result = []
    for seg in data["transcription"]:
        text = seg["text"].strip()
        if text:
            result.append({"text": text, "start": seg["offsets"]["from"] / 1000, "end": seg["offsets"]["to"] / 1000})
    return result


def bare(word):
    return re.sub(r"[^\w']", "", word.lower())


def analyse(path, folder):
    wav = to_wav(path, folder)
    total = duration(wav)
    ws = words(wav, folder)
    gaps = silences(wav)

    # Пауза встаёт после последнего слова, закончившегося до её середины
    marks = {}
    for start, end in gaps:
        middle = (start + end) / 2
        before = [i for i, w in enumerate(ws) if w["end"] <= middle]
        if before and before[-1] < len(ws) - 1:
            marks[before[-1]] = marks.get(before[-1], 0) + (end - start)

    parts, mid_phrase, repeats, fillers = [], 0, 0, 0
    for i, w in enumerate(ws):
        token = bare(w["text"])
        if token in FILLERS:
            fillers += 1
            parts.append(f"*{w['text']}*")
        elif i and token and token == bare(ws[i - 1]["text"]):
            repeats += 1
            parts.append(f"**{w['text']}**")
        else:
            parts.append(w["text"])
        if i in marks:
            pause = marks[i]
            # Запятые whisper ставит как раз на паузах, поэтому конец фразы — только . ? !
            if not re.search(r"[.?!]$", w["text"]):
                mid_phrase += 1
            parts.append(f"**…({pause:.1f} с)…**" if pause >= LONG_PAUSE else f"…({pause:.1f} с)…")

    count = sum(1 for w in ws if bare(w["text"]) not in FILLERS)
    spoken = (ws[-1]["end"] - ws[0]["start"]) if ws else 0
    pauses = list(marks.values())
    silent = sum(pauses)
    return {
        "file": Path(path).name,
        "total": total,
        "spoken": spoken,
        "words": count,
        "wpm": count / (spoken / 60) if spoken else 0,
        "rate": count / ((spoken - silent) / 60) if spoken > silent else 0,
        "pauses": len(pauses),
        "long": sum(1 for p in pauses if p >= LONG_PAUSE),
        "longest": max(pauses, default=0),
        "silent": silent,
        "mid_phrase": mid_phrase,
        "fillers": fillers,
        "repeats": repeats,
        "text": " ".join(parts),
    }


def clock(seconds):
    return f"{int(seconds // 60)}:{int(seconds % 60):02d}"


def report(results, title):
    lines = [f"# Speaking: {title}", "",
             f"- Дата: {date.today().isoformat()} · Записи: {', '.join(r['file'] for r in results)}",
             f"- Расшифровка: whisper.cpp ({MODEL.stem}), паузы от {PAUSE:.0f} с — ffmpeg silencedetect", "",
             "Обозначения: …(1.4 с)… — пауза, **жирная** — от 2 с; *курсив* — «эээ/ммм»; **жирное слово** — повтор.", "",
             "## Метрики", "",
             "| Запись | Говорил | Слов | Слов/мин | Без пауз, слов/мин | Паузы ≥1 с | ≥2 с | Самая длинная | Посреди фразы | Эээ/ммм | Повторы |",
             "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for r in results:
        lines.append(f"| {r['file']} | {clock(r['spoken'])} | {r['words']} | {r['wpm']:.0f} | {r['rate']:.0f} | "
                     f"{r['pauses']} | {r['long']} | {r['longest']:.1f} с | {r['mid_phrase']} | {r['fillers']} | {r['repeats']} |")
    lines += ["", "Ориентир: на 6.0 обычно 100–130 слов/мин, паузы в основном между мыслями, а не посреди фразы.",
              "Whisper иногда пропускает «эээ», паузы надёжнее. Произношение по расшифровке не оценить.", "",
              "## Транскрипт"]
    for r in results:
        lines += ["", f"### {r['file']}", "", r["text"]]
    lines += ["", "## Разбор (оценка агента — «примерно, по транскрипту»)", ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Расшифровка Speaking с паузами")
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--title", default="запись")
    parser.add_argument("--out", type=Path, help="куда записать разбор (по умолчанию — на экран)")
    args = parser.parse_args()

    if not MODEL.is_file():
        sys.exit(f"Нет модели {MODEL}. Скачай ggml-small.en.bin в ~/.local/share/whisper/.")
    for tool in ("ffmpeg", "ffprobe", "whisper-cli"):
        if subprocess.run(["which", tool], capture_output=True).returncode:
            sys.exit(f"Нет {tool}: brew install ffmpeg whisper-cpp")
    missing = [str(f) for f in args.files if not f.is_file()]
    if missing:
        sys.exit(f"Нет файлов: {', '.join(missing)}")

    with tempfile.TemporaryDirectory() as folder:
        results = [analyse(f, folder) for f in args.files]
    text = report(results, args.title)
    if args.out:
        if args.out.exists():
            sys.exit(f"{args.out} уже есть, не перезаписываю")
        args.out.write_text(text + "\n", encoding="utf-8")
        print(f"Записано: {args.out}")
    else:
        print(text)


if __name__ == "__main__":
    main()
