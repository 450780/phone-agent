import type { Config } from "@netlify/functions"
import {
  normalizeNumber, placeCall, schedule, cancel, forgetFailed, normalizeTag, normalizeDays, normalizeUntil, normalizePerDay, localWeekday, listPending, MISSION_MAX,
} from "../lib/calls.mts"
import { json, checkPassword } from "../lib/http.mts"
import { t } from "../lib/i18n.mts"

// /api/call
//   GET              pending scheduled calls + scheduled calls that failed (also sent by /api/usage)
//   POST {to, mission, tag?, at?, days?, until?, perDay?} places the call now, or schedules it if "at" is in the future
//                    (until = last day of the retries, "YYYY-MM-DD", the day of the call if absent, see normalizeUntil;
//                    perDay = calls on the same day until someone answers, one hour apart, see PER_DAY_CHOICES)
//   DELETE ?id=…     cancels a scheduled call (or clears a failure)
// Netlify variable: ELEVENLABS_CALL_KEY (ElevenLabs key allowed to place calls; separate from the read-only key).

export default async (req: Request) => {
  const denied = checkPassword(req)
  if (denied) return denied

  try {
    if (req.method === "GET") {
      return json(await listPending())
    }

    if (req.method === "DELETE") {
      const id = new URL(req.url).searchParams.get("id") ?? ""
      if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: t("invalidId") }, 400)
      await Promise.all([cancel(id), forgetFailed(id)])
      return json({ ok: true })
    }

    const body: any = await req.json().catch(() => null)
    const to = normalizeNumber(body?.to)
    if (!to) return json({ error: t("invalidNumber") }, 400)
    const mission = String(body?.mission ?? "").trim()
    if (mission.length < 10) return json({ error: t("missionTooShort") }, 400)
    if (mission.length > MISSION_MAX) return json({ error: t("missionTooLong", MISSION_MAX) }, 400)

    const tag = normalizeTag(body?.tag)
    if (tag === false) return json({ error: t("invalidTag") }, 400)

    if (body?.at) {
      const at = new Date(body.at)
      if (isNaN(at.getTime())) return json({ error: t("invalidDate") }, 400)
      if (at.getTime() < Date.now() + 60_000) return json({ error: t("pickFuture") }, 400)
      if (at.getTime() > Date.now() + 30 * 86_400_000) return json({ error: t("max30Days") }, 400)
      const days = normalizeDays(body?.days)
      if (days === false) return json({ error: t("invalidDays") }, 400)
      if (days && !days.includes(String(localWeekday(at)))) return json({ error: t("closedDay") }, 400)
      const until = normalizeUntil(body?.until, at)
      if (until === false) return json({ error: t("invalidUntil") }, 400)
      const perDay = normalizePerDay(body?.perDay)
      if (perDay === false) return json({ error: t("invalidPerDay") }, 400)
      const p = await schedule(to, mission, at, tag, { days, until, perDay })
      return json({ ok: true, scheduled: p })
    }

    const r = await placeCall(to, mission, tag)
    return json({ ok: true, ...r })
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 502)
  }
}

export const config: Config = {
  path: "/api/call",
  method: ["GET", "POST", "DELETE"],
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
