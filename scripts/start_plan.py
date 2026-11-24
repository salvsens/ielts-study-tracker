#!/usr/bin/env python3
"""Сдвигает даты стартового плана на выбранный понедельник."""
import argparse
import csv
from datetime import date, timedelta

from status import SCHEDULE, SESSIONS, SLOTS, load


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("start", type=date.fromisoformat, help="понедельник первой недели, YYYY-MM-DD")
    start = parser.parse_args().start
    if start.weekday() != 0:
        parser.error("выбери понедельник")

    weeks = load(SCHEDULE)
    if not weeks:
        parser.error("нет недель в plan/schedule.csv")
    if load(SESSIONS) or any(
        week["status"] != "план" or any(week[f"{slot}_done"] for slot in (*SLOTS, "tutor"))
        for week in weeks
    ):
        parser.error("в плане уже есть история занятий")

    offset = start - date.fromisoformat(weeks[0]["start"])
    for week in weeks:
        for field in ("start", "end"):
            week[field] = (date.fromisoformat(week[field]) + offset).isoformat()

    temporary = SCHEDULE.with_suffix(".csv.tmp")
    with temporary.open("x", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(weeks[0]))
        writer.writeheader()
        writer.writerows(weeks)
    temporary.replace(SCHEDULE)
    end = start + timedelta(days=6)
    print(f"Первая неделя: {start} — {end}")


if __name__ == "__main__":
    main()
