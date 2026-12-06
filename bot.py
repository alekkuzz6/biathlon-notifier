import os
import re
import time
from datetime import datetime, time as wall_time, timedelta
from zoneinfo import ZoneInfo

import biathlonresults
import requests

MSK = ZoneInfo("Europe/Moscow")
LEAD = timedelta(minutes=10)
GRACE = timedelta(seconds=60)
LOOKAHEAD = timedelta(minutes=6)
UPCOMING_STATUSES = {"SCHEDULED", "RESCHEDULED", "GETTING_READY"}

DISCIPLINES = {
    "SP": "Спринт",
    "PU": "Гонка преследования",
    "IN": "Индивидуальная гонка",
    "SI": "Короткая индивидуальная гонка",
    "MS": "Масс-старт",
    "RL": "Эстафета",
    "SR": "Одиночная смешанная эстафета",
}
GENDERS = {"SM": "Мужчины", "SW": "Женщины", "MX": "Смешанная"}


def competitions(event_id):
    races = []
    for race in biathlonresults.competitions(event_id):
        race_id = race["RaceId"]
        if not re.fullmatch(r"BT2627SWRLCP[A-Z0-9_]+", race_id):
            continue
        discipline = DISCIPLINES.get(race_id[-2:])
        gender = GENDERS.get(race_id[-4:-2])
        status = str(race.get("ScheduleStatus") or "").upper()
        if not (discipline and gender and race.get("StartTime")):
            continue
        if "CANCEL" in status or status == "POSTPONED":
            continue
        start = datetime.fromisoformat(race["StartTime"].replace("Z", "+00:00"))
        if start.tzinfo is None:
            raise ValueError("IBU start time has no timezone")
        races.append((start.astimezone(MSK), race_id, f"{discipline} / {gender}", status))
    return races


def claim(key):
    root = f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/git"
    tag = f"biathlon-notified/{key}"
    headers = {"Authorization": f"Bearer {os.environ['GH_TOKEN']}"}
    response = requests.post(
        f"{root}/refs", headers=headers, timeout=10,
        json={"ref": f"refs/tags/{tag}", "sha": os.environ["GITHUB_SHA"]},
    )
    if response.status_code == 201:
        return True
    if response.status_code in {409, 422}:
        existing = requests.get(f"{root}/ref/tags/{tag}", headers=headers, timeout=10)
        if existing.status_code == 200:
            return False
    raise SystemExit(f"Could not record notification state: HTTP {response.status_code}")


def notify(key, message, deadline=None):
    if deadline and datetime.now(MSK) >= deadline:
        return
    if not claim(key):
        return
    if deadline and datetime.now(MSK) >= deadline:
        return
    try:
        response = requests.post(
            f"https://api.telegram.org/bot{os.environ['BOT_TOKEN']}/sendMessage",
            json={"chat_id": os.environ["CHAT_ID"], "text": message},
            timeout=10,
        )
        if not response.ok or not response.json().get("ok"):
            raise SystemExit(f"Telegram did not confirm delivery: HTTP {response.status_code}")
    except (requests.RequestException, ValueError):
        raise SystemExit("Telegram did not confirm delivery") from None


def main():
    dry_run = os.environ.get("GITHUB_EVENT_NAME") != "schedule"
    entered = datetime.now(MSK)
    morning = datetime.combine(entered.date(), wall_time(10), MSK)
    events = biathlonresults.events("2627", level=biathlonresults.consts.LevelType.BMW_IBU_WC)
    upcoming = []
    today = []
    for event in events:
        event_id = event["EventId"]
        if "SWRLCP" not in event_id:
            continue
        for start, race_id, label, status in competitions(event_id):
            if start.date() == entered.date():
                today.append((start, label, status))
            if status in UPCOMING_STATUSES and entered - GRACE < start - LEAD <= entered + LOOKAHEAD:
                upcoming.append((start, race_id, event_id))

    if dry_run:
        eligible = sum(status in UPCOMING_STATUSES for _, _, status in today)
        print(f"IBU check passed. Today's eligible races: {eligible}.")
        return
    if today:
        first_start = min(start for start, _, _ in today)
        if morning <= entered < first_start:
            lines = [
                f"{label} / {start:%H:%M}"
                for start, label, status in sorted(today)
                if status in UPCOMING_STATUSES
            ]
            if lines:
                notify(f"morning/{entered.date()}", "\n".join(lines), first_start)

    for start, race_id, event_id in sorted(upcoming):
        due = start - LEAD
        time.sleep(max(0, (due - datetime.now(MSK)).total_seconds()))
        if datetime.now(MSK) >= due + GRACE:
            continue
        for updated, updated_id, label, status in competitions(event_id):
            if updated_id != race_id or status not in UPCOMING_STATUSES:
                continue
            updated_due = updated - LEAD
            if updated_due <= datetime.now(MSK) < updated_due + GRACE:
                notify(f"race/{race_id}", f"{label} / через 10 минут", updated_due + GRACE)


if __name__ == "__main__":
    main()
