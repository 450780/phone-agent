import {
  normalizeNumber, placeCall, schedule, cancel, forgetFailed, normalizeTag, normalizeDays, normalizeUntil, normalizePerDay, localWeekday, listPending, trackCall, stopRetries, MISSION_MAX,
} from "../lib/calls.mts"
import { json, checkPassword, elevenLabs, conversationPath, hangUpLine } from "../lib/http.mts"
import { validId } from "../lib/audio.mts"
import { callRunning } from "../lib/fields.mts"
import { env } from "../lib/settings.mts"
import { t } from "../lib/i18n.mts"

// /api/call
//   GET              pending scheduled calls + scheduled calls that failed (also sent by /api/usage)
//   POST {to, mission, tag?, at?, days?, until?, perDay?} places the call now, or schedules it if "at" is in the future
//                    (until = last day of the retries, "YYYY-MM-DD", the day of the call if absent, see normalizeUntil;
//                    perDay = calls on the same day until someone answers, one hour apart, see PER_DAY_CHOICES)
//                    Without "at", "until" turns on the automatic retry of the call placed now (none if absent).
//                    unsure: true in an error = the call may have been placed anyway
//   DELETE ?id=…     cancels a scheduled call (or clears a failure)
//   DELETE ?running=<conversation_id>  hangs up a running call (through Twilio) and stops its retries
// Variable: ELEVENLABS_CALL_KEY (ElevenLabs key allowed to place calls; separate from the read-only key).

export default async (req: Request) => {
  const denied = checkPassword(req)
  if (denied) return denied

  try {
    if (req.method === "GET") {
      return json(await listPending())
    }

    if (req.method === "DELETE") {
      const params = new URL(req.url).searchParams
      const running = params.get("running")
      if (running != null) return await hangUp(running)
      const id = params.get("id") ?? ""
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
      const { days, until, perDay, error } = retryOptions(body, at)
      if (error) return json({ error }, 400)
      if (days && !days.includes(String(localWeekday(at)))) return json({ error: t("closedDay") }, 400)
      const p = await schedule(to, mission, at, tag, { days, until, perDay })
      return json({ ok: true, scheduled: p })
    }

    const now = new Date()
    const retry = body?.until ? retryOptions(body, now) : null
    if (retry?.error) return json({ error: retry.error }, 400)
    const r = await placeCall(to, mission, tag, { days: retry?.days })
    if (!retry) return json({ ok: true, ...r })
    // The call is placed: a storage failure must not look like a failed call
    let tracked = false
    try {
      if (r.conversationId) { await trackCall(r.conversationId, to, mission, now, tag, retry); tracked = true }
    } catch (e: any) { console.log("Retry not saved:", String(e?.message ?? e)) }
    return json({ ok: true, ...r, retry: tracked })
  } catch (e: any) {
    if (e?.unsure) return json({ error: t("maybePlaced"), unsure: true }, 502)
    return json({ error: String(e?.message ?? e) }, 502)
  }
}

// Opening days, end date and calls per day of the retries; error: message of the first invalid one
function retryOptions(body: any, at: Date): { days: string | null; until: string; perDay: number | null; error?: string } {
  const days = normalizeDays(body?.days), until = normalizeUntil(body?.until, at), perDay = normalizePerDay(body?.perDay)
  const error = days === false ? t("invalidDays") : until === false ? t("invalidUntil") : perDay === false ? t("invalidPerDay") : undefined
  return { days: days || null, until: until || "", perDay: perDay || null, ...(error ? { error } : {}) }
}

async function hangUp(id: string): Promise<Response> {
  if (!validId(id)) return json({ error: t("invalidId") }, 400)
  const key = env("ELEVENLABS_API_KEY")
  if (!key) return json({ error: t("missingVar", "ELEVENLABS_API_KEY") }, 500)
  const d = await elevenLabs(key)(conversationPath(id))
  // "processing": the line is already closed, only the analysis is left
  if (!callRunning(null, d) || d?.status === "processing") return json({ error: t("alreadyEnded") }, 409)
  const callSid = d?.metadata?.phone_call?.call_sid
  if (!callSid) return json({ error: t("noLineYet") }, 409)
  await hangUpLine(String(callSid))
  await stopRetries(id, d)
  return json({ ok: true })
}
