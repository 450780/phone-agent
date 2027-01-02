// Shared by /api/call and the scheduled function: placing a call through the ElevenLabs agent,
// storing scheduled calls, voicemail retries.
import { createHash } from "node:crypto"
import { agentId, env, phoneId, timeZone, language, TAG_RE } from "./settings.mts"
import { t } from "./i18n.mts"
import { fileStore, type Store } from "./store.mts"
import { ELEVENLABS } from "./http.mts"
import { goal } from "./fields.mts"

export const MISSION_MAX = 4000
export const MAX_CALLS = 20 // safety limit: calls for one mission, whatever its end date
const LATE_MAX_MS = 30 * 60_000 // a call later than this is not placed: after a power cut, nobody must be called at night
const LEGACY_ATTEMPTS = 10 // calls scheduled before end dates existed: default number of attempts

// Last day on which the person may be called again ("YYYY-MM-DD", local), chosen in the dashboard.
// Absent = the day of the call only; false = invalid, before the call or more than 31 days after it.
export function normalizeUntil(raw: unknown, at: Date): string | false {
  const first = localDay(at), s = String(raw ?? "").trim() || first
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) return false
  return s >= first && Date.parse(s) - Date.parse(first) <= 31 * 86_400_000 ? s : false
}

const PER_DAY_CHOICES = [1, 2, 3, 4] // calls on the same day until someone answers, one hour apart (×/day menu)

// Calls per day chosen in the dashboard: null = default (absent or 1), false = invalid
export function normalizePerDay(raw: unknown): number | null | false {
  if (raw === undefined || raw === null || raw === "") return null
  const n = Number(raw)
  return PER_DAY_CHOICES.includes(n) ? (n > 1 ? n : null) : false
}

// Optional tag (doctor, family…): a simple label for the call log, never read by the agent.
// Sent as dynamic variable "tag", so kept with the conversation at ElevenLabs.
export function normalizeTag(raw: unknown): string | null | false {
  const s = String(raw ?? "").trim()
  if (!s) return null
  return TAG_RE.test(s) ? s : false
}

// Opening days of the person called (voicemail retries): ISO digits 1 = Monday … 7 = Sunday, e.g. "1245".
// null = every day; false = invalid.
export function normalizeDays(raw: unknown): string | null | false {
  const s = String(raw ?? "").trim()
  if (!s) return null
  if (!/^[1-7]{1,7}$/.test(s)) return false
  const d = [...new Set(s)].sort().join("")
  return d === "1234567" ? null : d
}

// Storage (replaceable in tests)
let storeFactory: (name: string) => Store = fileStore
export function _setStoreFactory(f: (name: string) => Store) { storeFactory = f }
const store = () => storeFactory("calls")

// French number → international format (+33…). Anything else is refused (cost, typing errors).
export function normalizeNumber(raw: string): string | null {
  let n = String(raw ?? "").replace(/[\s.\-()]/g, "")
  if (n.startsWith("0033")) n = "+33" + n.slice(4)
  if (/^0[1-9]\d{8}$/.test(n)) n = "+33" + n.slice(1)
  return /^\+33[1-9]\d{8}$/.test(n) ? n : null
}

const localDay = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: timeZone() })

// Date and time of the call, local, in words ({{now}} in the agent prompt): "Thursday 3 December 2026 at 14:05"
export const localNow = (d = new Date()) => new Intl.DateTimeFormat(language() === "fr" ? "fr-FR" : "en-GB", {
  timeZone: timeZone(), weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
}).format(d)

// Error that a later try can fix (scheduled calls are then postponed, see placeDueCalls).
// unsure: ElevenLabs may have placed the call anyway.
class TemporaryError extends Error {
  unsure: boolean
  constructor(message: string, o: { unsure?: boolean } = {}) {
    super(message)
    this.unsure = !!o.unsure
  }
}

// Places the call. Returns the conversation ID (link to the transcript).
// attempt > 1 and days: sent as dynamic variables (not in the prompt, read by the call log and "Retry")
export async function placeCall(to: string, mission: string, tag: string | null = null, extra: { attempt?: number; days?: string | null } = {}) {
  const attempt = extra.attempt ?? 1
  const key = env("ELEVENLABS_CALL_KEY"), agent = agentId(), phone = phoneId()
  if (!key) throw new Error(t("missingVar", "ELEVENLABS_CALL_KEY"))
  if (!agent) throw new Error(t("missingVar", "ELEVENLABS_AGENT_ID"))
  if (!phone) throw new Error(t("missingVar", "ELEVENLABS_PHONE_ID"))
  let res: Response
  try {
    res = await fetch(ELEVENLABS + "/convai/twilio/outbound-call", {
      method: "POST",
      headers: { "xi-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        agent_id: agent,
        agent_phone_number_id: phone,
        to_number: to,
        conversation_initiation_client_data: {
          dynamic_variables: { mission, now: localNow(), ...(tag ? { tag } : {}), ...(attempt > 1 ? { attempt } : {}), ...(extra.days ? { days: extra.days } : {}) },
        },
      }),
      // The call may have been placed anyway
      // (unsure): /api/call then says so, so the user does not call twice by mistake
      signal: AbortSignal.timeout(6000),
    })
  } catch {
    throw new TemporaryError(t("noResponse", "ElevenLabs"), { unsure: true })
  }
  const d: any = await res.json().catch(() => ({}))
  if (!res.ok || d.success === false) {
    const detail = typeof d.detail === "string" ? d.detail : d.detail?.message ?? d.message ?? ""
    const message = `ElevenLabs: ${detail || "HTTP " + res.status}`
    if (res.status === 429) throw new TemporaryError(message)
    if (res.status >= 500) throw new TemporaryError(message, { unsure: true })
    throw new Error(message) // key, credits, terms…: to be fixed by hand, shown as failed
  }
  return { conversationId: d.conversation_id ?? null }
}

// ---- Scheduled calls ----
// attempt: 1 when scheduled from the dashboard, then +1 at each rescheduling
// days: opening days (see normalizeDays), absent = every day
// until: last day of the retries (see normalizeUntil), kept by each rescheduled call
// retry, attempts: calls scheduled before end dates existed (no "until"): false = never rescheduled; max number of attempts
// perDay: calls on the same day, one hour apart, absent = 1; kept by each rescheduled call
// postponed: why the last try could not be placed; unsure: that try, when it may have been placed anyway (see adoptUnsureCalls)
// slot: position in the day (2 = one hour after the first call…), absent = 1
type ScheduledCall = { id: string; to: string; mission: string; tag?: string | null; at: string; createdAt: string; attempt?: number; days?: string; until?: string; retry?: false; attempts?: number; perDay?: number; slot?: number
  postponed?: string; unsure?: { at: string; attempt: number; slot: number; launchedAt: string } }

export async function schedule(
  to: string, mission: string, at: Date, tag: string | null = null,
  o: { attempt?: number; id?: string; days?: string | null; until?: string | null; attempts?: number | null; perDay?: number | null; slot?: number; postponed?: string; unsure?: ScheduledCall["unsure"] } = {},
): Promise<ScheduledCall> {
  const attempt = o.attempt ?? 1
  const p: ScheduledCall = {
    id: o.id ?? crypto.randomUUID(), to, mission, tag, at: at.toISOString(), createdAt: new Date().toISOString(),
    ...(attempt > 1 ? { attempt } : {}), ...(o.days ? { days: o.days } : {}),
    ...(o.until ? { until: o.until } : {}), ...(o.attempts ? { attempts: o.attempts } : {}),
    ...(o.perDay && o.perDay > 1 ? { perDay: o.perDay } : {}),
    ...(o.slot && o.slot > 1 ? { slot: o.slot } : {}),
    ...(o.postponed ? { postponed: o.postponed } : {}), ...(o.unsure ? { unsure: o.unsure } : {}),
  }
  await store().setJSON(`scheduled/${p.id}`, p)
  return p
}

// Call placed at once, with automatic retry: tracked like a scheduled call that has just been placed
export async function trackCall(conversationId: string, to: string, mission: string, at: Date, tag: string | null, o: { days?: string | null; until: string; perDay?: number | null }) {
  const iso = at.toISOString()
  const p: ScheduledCall & { launchedAt: string } = {
    id: crypto.randomUUID(), to, mission, tag, at: iso, createdAt: iso, launchedAt: iso, until: o.until,
    ...(o.days ? { days: o.days } : {}), ...(o.perDay ? { perDay: o.perDay } : {}),
  }
  await store().setJSON(`tracking/${conversationId}`, p)
}

// Call hung up from the dashboard: no automatic retry. d: its ElevenLabs conversation, needed to find a call
// postponed after a missing response but placed anyway (see adoptUnsureCalls)
export async function stopRetries(conversationId: string, d: any) {
  await adoptUnsureCalls(new Map([[conversationId, d]]))
  await store().delete(`tracking/${conversationId}`)
}

async function readAll(prefix: string): Promise<any[]> {
  const { blobs } = await store().list({ prefix })
  return (await Promise.all(blobs.map((b) => store().get(b.key)))).filter(Boolean)
}

export async function listScheduled(): Promise<ScheduledCall[]> {
  return (await readAll("scheduled/")).sort((a, b) => a.at.localeCompare(b.at))
}

// Same call, placed again later: keeps its tag, days, end date and calls per day
const reschedule = (p: ScheduledCall, next: { at: Date; slot: number; attempt: number }, o: { id: string; postponed?: string; unsure?: ScheduledCall["unsure"] }) =>
  schedule(p.to, p.mission, next.at, p.tag, { days: p.days, until: p.until, attempts: p.attempts, perDay: p.perDay, slot: next.slot, attempt: next.attempt, ...o })

export async function cancel(id: string) {
  await store().delete(`scheduled/${id}`)
}

// Called by the scheduled function: places the calls that are due.
// A temporary error (ElevenLabs not responding or overloaded, server off at that time) postpones the call to the next try, counted as an attempt;
// any other error, or no try left: kept as failed.
// deadline (ms): no new call placed after it; the others wait for the next run (5 min later).
export async function placeDueCalls(now = new Date(), deadline = Infinity) {
  const due = (await listScheduled()).filter((p) => new Date(p.at) <= now)
  const results: { id: string; ok: boolean; error?: string; postponed?: string }[] = []
  for (const p of due) {
    if (Date.now() > deadline) break
    await cancel(p.id) // removed first: never placed twice
    try {
      if (now.getTime() - new Date(p.at).getTime() > LATE_MAX_MS) throw new TemporaryError(t("missed"))
      const { conversationId } = await placeCall(p.to, p.mission, p.tag, { attempt: p.attempt, days: p.days })
      results.push({ id: p.id, ok: true })
      // Tracked until the call ends: rescheduled if it reaches voicemail
      if (conversationId) await store().setJSON(`tracking/${conversationId}`, { ...p, launchedAt: now.toISOString() })
    } catch (e: any) {
      const error = String(e?.message ?? e)
      const next = e instanceof TemporaryError ? followUp(p, now) : null
      if (next) {
        await reschedule(p, next, {
          id: p.id, postponed: error,
          ...(e.unsure ? { unsure: { at: p.at, attempt: p.attempt ?? 1, slot: p.slot ?? 1, launchedAt: now.toISOString() } } : {}),
        })
        results.push({ id: p.id, ok: false, error, postponed: next.at.toISOString() })
        continue
      }
      results.push({ id: p.id, ok: false, error })
      await store().setJSON(`failed/${p.id}`, { ...p, error, failedAt: now.toISOString() })
    }
  }
  return results
}

// Called by the scheduled function, with the calls that just ended. A call postponed because ElevenLabs did not
// respond may have been placed anyway: if it is found (same number and mission, started at that moment), the postponed
// call is replaced by the normal tracking of the real one, so nobody is called again after a real exchange.
export async function adoptUnsureCalls(details: Map<string, any>) {
  const adopted: string[] = []
  if (!details.size) return adopted
  for (const { unsure, postponed, ...p } of await listScheduled()) {
    if (!unsure) continue
    const t0 = new Date(unsure.launchedAt).getTime()
    for (const [conv, d] of details) {
      const gap = Number(d?.metadata?.start_time_unix_secs) * 1000 - t0
      const vars = d?.conversation_initiation_client_data?.dynamic_variables ?? {}
      if (d?.metadata?.phone_call?.external_number !== p.to || vars.mission !== p.mission || !(gap > -60_000 && gap < 5 * 60_000)) continue
      await store().setJSON(`tracking/${conv}`, { ...p, ...unsure })
      await cancel(p.id)
      adopted.push(conv)
      break
    }
  }
  return adopted
}

export const listFailed = (): Promise<(ScheduledCall & { error: string })[]> => readAll("failed/")

// Scheduled + failed calls, as sent to the page (with the goal of each mission)
export async function listPending() {
  const [scheduled, failed] = await Promise.all([listScheduled(), listFailed()])
  const withGoal = <T extends { mission: string }>(p: T) => ({ ...p, goal: goal(p.mission) })
  return { scheduled: scheduled.map(withGoal), failed: failed.map(withGoal) }
}

export async function forgetFailed(id: string) {
  await store().delete(`failed/${id}`)
}

// ---- Voicemail, no answer, busy: rescheduled later the same day (perDay), then on the next open day, same local time ----
const tzOffset = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone(), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(d).map((x) => [x.type, x.value]))
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000
}

// Local day of the week, ISO: 1 = Monday … 7 = Sunday
export const localWeekday = (d: Date) => new Date(d.getTime() + tzOffset(d)).getUTCDay() || 7

// Same local time on a following day (daylight saving changes included): the next open day
// (every day if days is empty), always in the future
export function nextDaySameTime(at: Date, now = new Date(), days: string | null = null): Date {
  let d = new Date(at.getTime())
  do {
    const local = d.getTime() + tzOffset(d) + 86_400_000 // local time "seen as UTC", +1 day
    let r = local - tzOffset(new Date(local))
    r = local - tzOffset(new Date(r))
    d = new Date(r)
  } while (d.getTime() < now.getTime() + 60_000 || (days ? !days.includes(String(localWeekday(d))) : false))
  return d
}

const SLOT_MS = 3_600_000 // gap between two calls of the same day
const SLOT_MARGIN_MS = 30 * 60_000 // a slot closer than this is skipped (call handled late)

// Next try: one hour later while calls remain for the day (never past midnight),
// otherwise the next open day at the time of the day's first call
export function nextTry(at: Date, now = new Date(), o: { days?: string | null; perDay?: number | null; slot?: number | null } = {}): { at: Date; slot: number } {
  const slot = o.slot ?? 1
  const first = new Date(at.getTime() - (slot - 1) * SLOT_MS)
  for (let n = slot + 1; n <= (o.perDay ?? 1); n++) {
    const d = new Date(first.getTime() + (n - 1) * SLOT_MS)
    if (localDay(d) !== localDay(first)) break
    if (d.getTime() >= now.getTime() + SLOT_MARGIN_MS) return { at: d, slot: n }
  }
  return { at: nextDaySameTime(first, now, o.days ?? null), slot: 1 }
}

// Next call of a mission, or null when none is left: end date passed, safety limit or (older schedules) number of attempts reached
function followUp(p: ScheduledCall, now: Date): { at: Date; slot: number; attempt: number } | null {
  const attempt = (p.attempt ?? 1) + 1
  if (p.retry === false || attempt > (p.until ? MAX_CALLS : p.attempts ?? LEGACY_ATTEMPTS)) return null
  const next = nextTry(new Date(p.at), now, p)
  return p.until && localDay(next.at) > p.until ? null : { ...next, attempt }
}

// Stable ID (UUID format): the same call is never rescheduled twice
const retryId = (conversationId: string) =>
  createHash("sha256").update("retry:" + conversationId).digest("hex").slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")

const TRACKING_MAX_MS = 2 * 86_400_000 // conversation not found or never finished: tracking dropped after 2 days

// Called by the scheduled function. detail(id): ElevenLabs conversation (or null if unavailable).
// Call ended on voicemail, not picked up, line busy or cut off before any exchange → rescheduled (while a try is left, see followUp); otherwise tracking stops.
export async function handleRetries(
  detail: (id: string) => Promise<any>,
  isRetryable: (d: any) => boolean,
  isRunning: (d: any, now: number) => boolean,
  now = new Date(),
  deadline = Infinity, // ms: the remaining calls are checked on the next run
) {
  const { blobs } = await store().list({ prefix: "tracking/" })
  const rescheduled: { id: string; attempt: number; at: string }[] = []
  for (const b of blobs) {
    if (Date.now() > deadline) break
    const s = await store().get(b.key)
    const conv = b.key.slice("tracking/".length)
    if (!s) { await store().delete(b.key); continue }
    let d: any = null
    try { d = await detail(conv) } catch { /* retried on the next run */ }
    if (!d || isRunning(d, now.getTime())) {
      if (now.getTime() - new Date(s.launchedAt).getTime() > TRACKING_MAX_MS) await store().delete(b.key)
      continue
    }
    const next = isRetryable(d) ? followUp(s, now) : null
    if (next) {
      await reschedule(s, next, { id: retryId(conv) })
      rescheduled.push({ id: conv, attempt: next.attempt, at: next.at.toISOString() })
    }
    await store().delete(b.key)
  }
  return rescheduled
}
