const IBU = "https://biathlonresults.com/";
const MINUTE = 60_000;
const MOSCOW = 180 * MINUTE;
const DISCIPLINES = {
  SP: "Спринт",
  PU: "Гонка преследования",
  IN: "Индивидуальная гонка",
  SI: "Короткая индивидуальная гонка",
  MS: "Масс-старт",
  RL: "Эстафета",
  SR: "Одиночная смешанная эстафета",
};
const GENDERS = { SM: "Мужчины", SW: "Женщины", MX: "Смешанная" };
const ELIGIBLE = new Set(["SCHEDULED", "RESCHEDULED", "GETTING_READY"]);

function localTime(timestamp) {
  return new Date(timestamp + MOSCOW).toISOString();
}

export function notifications(races, now) {
  const date = localTime(now).slice(0, 10);
  const today = races.flatMap(({ RaceId, StartTime, ScheduleStatus }) => {
    if (!/^BT2627SWRLCP[A-Z0-9_]+$/.test(RaceId)) return [];
    const discipline = DISCIPLINES[RaceId.slice(-2)];
    const gender = GENDERS[RaceId.slice(-4, -2)];
    const status = String(ScheduleStatus ?? "").toUpperCase();
    const start = Date.parse(StartTime);
    if (!discipline || !gender || !Number.isFinite(start) || status.includes("CANCEL") || status === "POSTPONED") return [];
    if (localTime(start).slice(0, 10) !== date) return [];
    return [{ id: RaceId, start, label: `${discipline} / ${gender}`, eligible: ELIGIBLE.has(status) }];
  }).sort((left, right) => left.start - right.start);
  const eligible = today.filter(race => race.eligible);
  const items = [];
  if (eligible.length && now >= Date.parse(`${date}T10:00:00+03:00`) && now < today[0].start) {
    items.push({
      key: `morning/${date}`,
      deadline: today[0].start,
      text: eligible.map(race => `${race.label} / ${localTime(race.start).slice(11, 16)}`).join("\n"),
    });
  }
  for (const race of eligible) {
    const due = race.start - 10 * MINUTE;
    if (due <= now && now < due + MINUTE) {
      items.push({ key: `race/${race.id}`, deadline: due + MINUTE, text: `${race.label} / через 10 минут` });
    }
  }
  return items;
}

async function publicIbuKey() {
  const response = await fetch(IBU, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`IBU home HTTP ${response.status}`);
  const scripts = [...(await response.text()).matchAll(/<script[^>]*\ssrc=["']?([^"'\s>]+\.js)/gi)]
    .map(match => new URL(match[1], IBU))
    .filter(url => url.origin === new URL(IBU).origin)
    .sort((left, right) => Number(right.pathname.includes("app")) - Number(left.pathname.includes("app")));
  for (const script of scripts.slice(0, 5)) {
    const bundle = await fetch(script, { signal: AbortSignal.timeout(8000) });
    if (!bundle.ok) continue;
    const match = (await bundle.text()).match(/ApiKey\s*=\s*["']([0-9a-f-]{36})["']/i);
    if (match) return match[1];
  }
  throw new Error("IBU frontend key unavailable");
}

async function ibuSchedule(env, now) {
  const date = localTime(now).slice(0, 10);
  let key = await env.DB.prepare("SELECT value FROM settings WHERE name = 'ibu_key'").first("value");
  async function get(path, params) {
    return fetch(`${IBU}modules/sportapi/api/${path}?${new URLSearchParams(params)}`, {
      headers: { apikey: key, Referer: IBU },
      signal: AbortSignal.timeout(8000),
    });
  }
  async function refreshKey() {
    key = await publicIbuKey();
    await env.DB.prepare("INSERT OR REPLACE INTO settings (name, value) VALUES ('ibu_key', ?)").bind(key).run();
  }
  if (!key) await refreshKey();
  const params = { SeasonId: "2627", Level: "1" };
  let response = await get("Events", params);
  if (response.status === 401) {
    await refreshKey();
    response = await get("Events", params);
  }
  if (!response.ok) throw new Error(`IBU events HTTP ${response.status}`);
  const events = (await response.json()).filter(event => {
    if (!/^BT2627SWRLCP[A-Z0-9_]+$/.test(event.EventId)) return false;
    const start = String(event.StartDate ?? "").slice(0, 10);
    const end = String(event.EndDate ?? "").slice(0, 10);
    const yesterday = localTime(now - 1440 * MINUTE).slice(0, 10);
    const tomorrow = localTime(now + 1440 * MINUTE).slice(0, 10);
    return (!start || start <= tomorrow) && (!end || end >= yesterday);
  });
  const races = [];
  for (const event of events) {
    const result = await get("Competitions", { EventId: event.EventId });
    if (!result.ok) throw new Error(`IBU competitions HTTP ${result.status}`);
    races.push(...await result.json());
  }
  return races;
}

async function send(env, item) {
  if (Date.now() >= item.deadline) return;
  const result = await env.DB.prepare("INSERT OR IGNORE INTO notifications (id) VALUES (?)").bind(item.key).run();
  if (!result.meta.changes || Date.now() >= item.deadline) return;
  try {
    const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: env.CHAT_ID, text: item.text }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (response.ok && (await response.json()).ok) {
      console.log("Telegram confirmed", item.key);
      return;
    }
  } catch {
    throw new Error("Telegram did not confirm delivery");
  }
  throw new Error("Telegram did not confirm delivery");
}

export default {
  async scheduled(_controller, env) {
    const now = Date.now();
    const races = await ibuSchedule(env, now);
    const items = notifications(races, Date.now());
    if (env.SEND_ENABLED !== "true") {
      console.log("Dry run", { racesRead: races.length, due: items.length });
      return;
    }
    if (!env.BOT_TOKEN || !env.CHAT_ID) throw new Error("Telegram secrets are missing");
    for (const item of items) await send(env, item);
  },
};
