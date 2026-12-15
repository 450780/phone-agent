// Shared by /api/call and the scheduled function: placing a call through the ElevenLabs agent,
// storing scheduled calls, daily limit, voicemail retries.
import { createHash } from "node:crypto"
import { agentId, phoneId, maxCallsPerDay, timeZone, TAG_RE } from "./settings.mts"
import { t } from "./i18n.mts"
import { blobStore, type Store } from "./store.mts"
import { ELEVENLABS } from "./http.mts"
import { goal } from "./fields.mts"

export const MISSION_MAX = 4000
export const MAX_ATTEMPTS = 10 // voicemail: default number of attempts (rescheduled on the next open day up to the 10th included)
export const ATTEMPT_CHOICES = [2, 3, 5, 10, 15, 20] // values offered by the dashboard (↻ menu); "off" = retry: false

// Number of attempts chosen in the dashboard: null = default (absent), false = invalid
export function normalizeAttempts(raw: unknown): number | null | false {
  if (raw === undefined || raw === null || raw === "") return null
  const n = Number(raw)
  return ATTEMPT_CHOICES.includes(n) ? n : false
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

// Netlify Blobs storage (replaceable in tests)
export type { Store }
let storeFactory: (name: string) => Store = blobStore
export function _setStoreFactory(f: (name: string) => Store) { storeFactory = f }
export const callsStore = () => storeFactory("calls")
const store = callsStore

// French number → international format (+33…). Anything else is refused (cost, typing errors).
export function normalizeNumber(raw: string): string | null {
  let n = String(raw ?? "").replace(/[\s.\-()]/g, "")
  if (n.startsWith("0033")) n = "+33" + n.slice(4)
  if (/^0[1-9]\d{8}$/.test(n)) n = "+33" + n.slice(1)
  return /^\+33[1-9]\d{8}$/.test(n) ? n : null
}

export function config() {
  return {
    key: Netlify.env.get("ELEVENLABS_CALL_KEY") ?? null,
    agentId: agentId(),
    phoneId: phoneId(),
    maxPerDay: maxCallsPerDay(),
  }
}

const localDay = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: timeZone() })

// Daily limit: counts the calls placed today (local time).
// Conditional write (ETag): two calls placed at the same moment can never both take the last slot.
export async function reserveQuota(max: number): Promise<boolean> {
  const k = `counter/${localDay()}`
  const s = store()
  for (let i = 0; i < 5; i++) {
    const cur = s.getWithMetadata ? await s.getWithMetadata(k, { type: "json" }) : { data: await s.get(k, { type: "json" }) }
    const n = Number(cur?.data?.count ?? 0)
    if (n >= max) return false
    const r = await s.setJSON(k, { count: n + 1 }, cur?.etag ? { onlyIfMatch: cur.etag } : { onlyIfNew: true })
    if (!r || r.modified !== false) return true // written (or store without conditional writes)
  }
  throw new Error(t("busyRetry"))
}

// Places the call. Returns the conversation ID (link to the transcript).
// attempt > 1 and days: sent as dynamic variables (not in the prompt, read by the call log and "Retry")
export async function placeCall(to: string, mission: string, tag: string | null = null, extra: { attempt?: number; days?: string | null } = {}) {
  const attempt = extra.attempt ?? 1
  const c = config()
  if (!c.key) throw new Error(t("missingVar", "ELEVENLABS_CALL_KEY"))
  if (!c.agentId) throw new Error(t("missingVar", "ELEVENLABS_AGENT_ID"))
  if (!c.phoneId) throw new Error(t("missingVar", "ELEVENLABS_PHONE_ID"))
  if (!(await reserveQuota(c.maxPerDay))) throw new Error(t("dailyLimit", c.maxPerDay))
  let res: Response
  try {
    res = await fetch(ELEVENLABS + "/convai/twilio/outbound-call", {
      method: "POST",
      headers: { "xi-api-key": c.key, "content-type": "application/json" },
      body: JSON.stringify({
        agent_id: c.agentId,
        agent_phone_number_id: c.phoneId,
        to_number: to,
        conversation_initiation_client_data: {
          dynamic_variables: { mission, ...(tag ? { tag } : {}), ...(attempt > 1 ? { attempt } : {}), ...(extra.days ? { days: extra.days } : {}) },
        },
      }),
      // 6 s: the call API answers before Netlify stops the function (10 s), so the page never shows
      // an error for a call that was placed anyway (so the user never calls twice by mistake)
      signal: AbortSignal.timeout(6000),
    })
  } catch {
    throw new Error(t("noResponse", "ElevenLabs"))
  }
  const d: any = await res.json().catch(() => ({}))
  if (!res.ok || d.success === false) {
    const detail = typeof d.detail === "string" ? d.detail : d.detail?.message ?? d.message ?? ""
    throw new Error(`ElevenLabs: ${detail || "HTTP " + res.status}`)
  }
  return { conversationId: d.conversation_id ?? null }
}

// ---- Scheduled calls ----
// attempt: 1 when scheduled from the dashboard, then +1 at each rescheduling
// days: opening days (see normalizeDays), absent = every day
// retry: false = never rescheduled (↻ off), absent = retry on voicemail, no answer or busy line
// attempts: max number of attempts, absent = MAX_ATTEMPTS; kept by each rescheduled call
export type ScheduledCall = { id: string; to: string; mission: string; tag?: string | null; at: string; createdAt: string; attempt?: number; days?: string; retry?: false; attempts?: number }

export async function schedule(
  to: string, mission: string, at: Date, tag: string | null = null,
  o: { attempt?: number; id?: string; days?: string | null; retry?: boolean; attempts?: number | null } = {},
): Promise<ScheduledCall> {
  const attempt = o.attempt ?? 1
  const p: ScheduledCall = {
    id: o.id ?? crypto.randomUUID(), to, mission, tag, at: at.toISOString(), createdAt: new Date().toISOString(),
    ...(attempt > 1 ? { attempt } : {}), ...(o.days ? { days: o.days } : {}),
    ...(o.retry === false ? { retry: false as const } : {}),
    ...(o.retry !== false && o.attempts && o.attempts !== MAX_ATTEMPTS ? { attempts: o.attempts } : {}),
  }
  await store().setJSON(`scheduled/${p.id}`, p)
  return p
}

export async function listScheduled(): Promise<ScheduledCall[]> {
  const { blobs } = await store().list({ prefix: "scheduled/" })
  const all = await Promise.all(blobs.map((b) => store().get(b.key, { type: "json" })))
  return (all.filter(Boolean) as ScheduledCall[]).sort((a, b) => a.at.localeCompare(b.at))
}

export async function cancel(id: string) {
  await store().delete(`scheduled/${id}`)
}

// Called by the scheduled function: places the calls that are due.
// deadline (ms): no new call placed after it; the others wait for the next run (5 min later).
export async function placeDueCalls(now = new Date(), deadline = Infinity) {
  const due = (await listScheduled()).filter((p) => new Date(p.at) <= now)
  const results: { id: string; ok: boolean; error?: string }[] = []
  for (const p of due) {
    if (Date.now() > deadline) break
    await cancel(p.id) // removed first: never placed twice
    try {
      const { conversationId } = await placeCall(p.to, p.mission, p.tag ?? null, { attempt: p.attempt ?? 1, days: p.days ?? null })
      results.push({ id: p.id, ok: true })
      // Tracked until the call ends: rescheduled if it reaches voicemail
      if (conversationId) await store().setJSON(`tracking/${conversationId}`, { ...p, launchedAt: now.toISOString() })
    } catch (e: any) {
      results.push({ id: p.id, ok: false, error: String(e?.message ?? e) })
      await store().setJSON(`failed/${p.id}`, { ...p, error: String(e?.message ?? e), failedAt: now.toISOString() })
    }
  }
  return results
}

export async function listFailed(): Promise<(ScheduledCall & { error: string })[]> {
  const { blobs } = await store().list({ prefix: "failed/" })
  return (await Promise.all(blobs.map((b) => store().get(b.key, { type: "json" })))).filter(Boolean)
}

// Scheduled + failed calls, as sent to the page (with the goal of each mission)
export async function listPending() {
  const [scheduled, failed] = await Promise.all([listScheduled(), listFailed()])
  const withGoal = <T extends { mission: string }>(p: T) => ({ ...p, goal: goal(p.mission) })
  return { scheduled: scheduled.map(withGoal), failed: failed.map(withGoal) }
}

export async function forgetFailed(id: string) {
  await store().delete(`failed/${id}`)
}

// ---- Voicemail: rescheduled on the next open day, same local time ----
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

// Stable ID (UUID format): the same call is never rescheduled twice
const retryId = (conversationId: string) =>
  createHash("sha256").update("retry:" + conversationId).digest("hex").slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")

const TRACKING_MAX_MS = 2 * 86_400_000 // conversation not found or never finished: tracking dropped after 2 days

// Called by the scheduled function. detail(id): ElevenLabs conversation (or null if unavailable).
// Call ended on voicemail, not picked up or line busy → rescheduled (except at the last attempt or with retry off); otherwise tracking stops.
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
    const s = await store().get(b.key, { type: "json" })
    const conv = b.key.slice("tracking/".length)
    if (!s) { await store().delete(b.key); continue }
    let d: any = null
    try { d = await detail(conv) } catch { /* retried on the next run */ }
    if (!d || isRunning(d, now.getTime())) {
      if (now.getTime() - new Date(s.launchedAt).getTime() > TRACKING_MAX_MS) await store().delete(b.key)
      continue
    }
    const attempt = (s.attempt ?? 1) + 1
    if (s.retry !== false && isRetryable(d) && attempt <= (s.attempts ?? MAX_ATTEMPTS)) {
      const at = nextDaySameTime(new Date(s.at), now, s.days ?? null)
      await schedule(s.to, s.mission, at, s.tag ?? null, { attempt, id: retryId(conv), days: s.days ?? null, attempts: s.attempts ?? null })
      rescheduled.push({ id: conv, attempt, at: at.toISOString() })
    }
    await store().delete(b.key)
  }
  return rescheduled
}
