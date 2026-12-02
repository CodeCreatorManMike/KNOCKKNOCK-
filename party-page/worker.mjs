import { runScheduled } from "./notifications.mjs";
import survey from "./dist/survey.json" with { type: "json" };
const formFields = new Map([
  ["/api/promoters", { name: 100, email: 254, instagram: 120, snapchat: 120, pitch: 2000 }],
  ["/api/venues", { name: 100, email: 254, mobile: 24, notes: 2000, venue: 160, date: 10, time: 5 }],
]);

const surveyFields = {};
for (const q of survey) {
  surveyFields[q.id] = 120;
  if (q.other) surveyFields[q.id + "_note"] = 300;
}
formFields.set("/api/survey", surveyFields);

function reply(status, message) {
  return Response.json({ message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readForm(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 32768) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  return size ? new URLSearchParams(body + decoder.decode()) : null;
}

const londonClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export default {
  scheduled: runScheduled,
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST") {
      if (url.pathname === "/") url.pathname = "/index.html";
      return env.ASSETS.fetch(new Request(url, request));
    }
    const fields = formFields.get(url.pathname);
    if (!fields) return reply(404, "Unknown form.");
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return reply(403, "Open the form on the local site.");
    if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-www-form-urlencoded")
      return reply(415, "Use the form on this site.");

    const entry = {};
    try {
      const form = await readForm(request);
      if (!form) return reply(413, "Please shorten your entry.");
      if (form.size > Object.keys(fields).length) return reply(400, "Check the fields and try again.");
      for (const [key, max] of Object.entries(fields)) {
        const value = (form.get(key) ?? "").trim();
        if ((!value && key !== "notes" && !key.endsWith("_note")) || [...value].length > max)
          return reply(400, "Check the fields and try again.");
        entry[key] = value;
      }
    } catch {
      return reply(400, "Check the fields and try again.");
    }
    if (url.pathname === "/api/survey") {
      for (const q of survey) {
        if (!q.choices.includes(entry[q.id]) || (entry[q.id + "_note"] && entry[q.id] !== q.other))
          return reply(400, "Check the fields and try again.");
      }
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email))
      return reply(400, "Please enter a valid email address.");
    if (entry.date) {
      if (!/^(?:0|\+44)7[1-57-9][0-9]{8}$/.test(entry.mobile.replace(/\s/g, "")))
        return reply(400, "Enter a UK mobile number, for example 07700 900123.");
      const parsed = new Date(entry.date + "T00:00:00Z");
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== entry.date ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(entry.time))
        return reply(400, "Check the fields and try again.");
      if (entry.date + " " + entry.time <= londonClock.format(new Date()))
        return reply(400, "Choose a future meeting time.");
    }
    try {
      await env.DB.batch([
        env.DB.prepare("CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY, kind TEXT, received TEXT, details TEXT)"),
        env.DB.prepare("INSERT INTO entries(kind, received, details) VALUES (?, CURRENT_TIMESTAMP, ?)").bind(url.pathname.slice(5), JSON.stringify(entry)),
      ]);
    } catch {
      return reply(503, "Couldn’t save your entry. Please try again.");
    }
    if (url.pathname === "/api/survey") return reply(201, "Thanks for your answers.");
    return reply(201, entry.date
      ? "Your meeting request is saved. Your preferred time is awaiting confirmation."
      : "Thanks! Your promoter application is saved for the team.");
  },
};
