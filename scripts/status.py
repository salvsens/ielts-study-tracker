#!/usr/bin/env python3
"""Сводка подготовки: текущая неделя, задания, занятия и минуты за 4 недели, серия без пропусков.

Запуск: python3 scripts/status.py [--date YYYY-MM-DD]
Цифры из блока «Для dashboard.md» переносятся в progress/dashboard.md.

Как считается:
- Прошедшая неделя — её end раньше сегодняшней даты. Идущая неделя в серию не входит.
- Пропуск — status=пропуск или ни одного занятия с датой в sN_done. status=частично пропуском не считается.
- Последние 4 недели — 28 дней по сегодня включительно, по датам из sessions.csv.
- Занятие по плану — session = s1, s2 или s3. Остальное (extra, tutor) считается дополнительным.
"""
import argparse
import csv
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEDULE = ROOT / "plan" / "schedule.csv"
SESSIONS = ROOT / "progress" / "sessions.csv"

SLOTS = ("s1", "s2", "s3")
WINDOW_DAYS = 28


def load(path):
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def done_slots(week):
    return [s for s in SLOTS if week[f"{s}_done"].strip()]


def is_skipped(week):
    return week["status"].strip() == "пропуск" or not done_slots(week)


def count_done(weeks, today):
    dates = [w[f"{s}_done"].strip() for w in weeks for s in SLOTS]
    return sum(1 for d in dates if d and date.fromisoformat(d) <= today)


def closed_weeks(weeks, today):
    return [w for w in weeks if date.fromisoformat(w["end"]) < today]


def find_week(weeks, today):
    for week in weeks:
        if date.fromisoformat(week["start"]) <= today <= date.fromisoformat(week["end"]):
            return week
    return None


def streak(closed):
    count = 0
    for week in reversed(closed):
        if is_skipped(week):
            break
        count += 1
    return count


def minutes_of(session):
    value = session["minutes"].strip()
    return int(value) if value.isdigit() else None


def last_sessions(sessions, today):
    first = today - timedelta(days=WINDOW_DAYS - 1)
    picked = [s for s in sessions if first <= date.fromisoformat(s["date"]) <= today]
    return first, picked


def print_week(week):
    mock = " · пробник" if week["mock"].strip() else ""
    print(f"Неделя {week['week']} ({week['start']} – {week['end']}) · {week['phase']}{mock}")
    for number, slot in enumerate(SLOTS, 1):
        done = week[f"{slot}_done"].strip()
        mark = f"[x] {done}" if done else "[ ]"
        print(f"  {mark} Занятие {number}: {week[f'{slot}_task']}")
    if week["tutor"].strip():
        done = week["tutor_done"].strip()
        mark = f"[x] {done}" if done else "[ ]"
        print(f"  {mark} Репетитор: {week['tutor']}")


def warnings(weeks, closed, sessions):
    result = []
    for week in closed:
        if week["status"].strip() == "план":
            result.append(f"неделя {week['week']} закончилась, но status=план: закрыть в schedule.csv")
    marked = sum(len(done_slots(w)) for w in weeks)
    logged = sum(1 for s in sessions if s["session"].strip() in SLOTS)
    if marked != logged:
        result.append(f"занятий в schedule.csv: {marked}, в sessions.csv: {logged}")
    return result


def main():
    parser = argparse.ArgumentParser(description="Сводка подготовки к IELTS")
    parser.add_argument("--date", type=date.fromisoformat, default=date.today(), help="считать на эту дату (YYYY-MM-DD)")
    today = parser.parse_args().date

    weeks = load(SCHEDULE)
    sessions = load(SESSIONS)
    current = find_week(weeks, today)
    closed = closed_weeks(weeks, today)

    print(f"Дата: {today}")
    if current:
        print_week(current)
    elif today < date.fromisoformat(weeks[0]["start"]):
        days = (date.fromisoformat(weeks[0]["start"]) - today).days
        print(f"План ещё не начался, до старта {days} дн. Первая неделя:")
        print_week(weeks[0])
    else:
        print(f"Ведомость закончилась {weeks[-1]['end']}: нужны новые недели в schedule.csv.")

    first, recent = last_sessions(sessions, today)
    planned = [s for s in recent if s["session"].strip() in SLOTS]
    minutes = [minutes_of(s) for s in recent]
    print(f"\nПоследние 4 недели ({first} – {today}):")
    print(f"  занятий: {len(recent)} (по плану {len(planned)}, дополнительных {len(recent) - len(planned)})")
    total = sum(m for m in minutes if m is not None)
    unknown = minutes.count(None)
    print(f"  минут: {total}" + (f" (ещё {unknown} без времени)" if unknown else ""))

    print("\nДля dashboard.md:")
    print(f"  Недель пройдено: {len(closed)} из {len(weeks)}")
    print(f"  Занятий сделано: {count_done(weeks, today)}")
    print(f"  Минут за последние 4 недели: {total}")
    print(f"  Недель подряд без пропуска: {streak(closed)}")

    problems = warnings(weeks, closed, sessions)
    if problems:
        print("\nПроверить:")
        for problem in problems:
            print(f"  ! {problem}")


if __name__ == "__main__":
    main()
