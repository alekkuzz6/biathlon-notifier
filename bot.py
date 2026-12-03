
import os
import requests
import biathlonresults
from datetime import datetime
from zoneinfo import ZoneInfo

BOT_TOKEN = os.environ["BOT_TOKEN"]
CHAT_ID = os.environ["CHAT_ID"]

MSK = ZoneInfo("Europe/Moscow")
today = datetime.now(MSK).date()

DISCIPLINES = {
    "SP": "Спринт",
    "PU": "Гонка преследования",
    "IN": "Индивидуальная гонка",
    "SI": "Короткая индивидуальная гонка",
    "MS": "Масс-старт",
    "RL": "Эстафета",
    "SR": "Одиночная смешанная эстафета"
}

GENDERS = {
    "SM": "Мужчины",
    "SW": "Женщины",
    "MX": "Смешанная"
}

events = biathlonresults.events(
    "2627",
    level=biathlonresults.consts.LevelType.BMW_IBU_WC
)

races = []

for event in events:
    if "SWRLCP" not in event["EventId"]:
        continue

    for race in biathlonresults.competitions(event["EventId"]):
        if not race.get("StartTime"):
            continue

        status = str(race.get("ScheduleStatus", "")).lower()
        if "cancel" in status:
            continue

        start = datetime.fromisoformat(
            race["StartTime"].replace("Z", "+00:00")
        ).astimezone(MSK)

        if start.date() != today:
            continue

        race_id = race["RaceId"]
        discipline_id = race_id[-2:]
        gender_id = race_id[-4:-2]

        discipline = DISCIPLINES.get(discipline_id)
        gender = GENDERS.get(gender_id)

        if not discipline or not gender:
            continue

        text = f"{discipline} / {gender} / {start:%H:%M}"
        races.append((start, text))

if races:
    races.sort()
    message = "\n".join(text for _, text in races)

    response = requests.post(
        f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
        json={"chat_id": CHAT_ID, "text": message},
        timeout=30
    )
    response.raise_for_status()
    print("Schedule sent successfully.")
else:
    print("No races today.")
