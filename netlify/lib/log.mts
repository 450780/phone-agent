// Call log: lightweight index kept in Netlify Blobs (store "call-log", key "index").
// - Filled by the scheduled function (every 5 min): each finished call gets an entry
//   (date, tag, number, result, mission, duration, Twilio line price).
// - Read by /api/usage: the page shows the whole history without asking ElevenLabs for each call,
//   and it stays visible even if ElevenLabs purges its conversations (the transcript stays at ElevenLabs).
// - Backfill: on the first run, then one page per run, older calls are added.
// Only the scheduled function writes: no concurrent writes.
import { extractFields, isVoicemail, dynamicVar, RUNNING } from "./fields.mts"
import { t } from "./i18n.mts"
import { blobStore, type Store as FullStore } from "./store.mts"
import { elevenLabs, conversationsUrl, conversationPath, twilioFromEnv } from "./http.mts"

export type CallEntry = {
  id: string
  agent: string | null
  fields: Record<string, string>
  mission: string | null
  tag: string | null
  days?: string // opening days of the person called (1 = Monday … 7 = Sunday), absent = every day
  attempt?: number // attempt number of a call rescheduled after voicemail (absent = 1st)
  start: number | null
  durationSecs: number | null
  credits: number | null
  title: string | null
  evaluation: string | null // ElevenLabs evaluation (call_successful)
  status: string | null
  callSid: string | null
  number: string | null
  callResult: string | null
  linePrice?: number | null
  lineCurrency?: string | null
  priceCheck?: number // last Twilio price request (Unix seconds), once the call is over 2 hours old
  noPrice?: true // call not connected on the Twilio side: no price will ever come
  audio?: "none" // no recording at ElevenLabs (has_audio false)
}
export type LogIndex = { entries: CallEntry[]; backfill: { done: boolean; cursor: string | null } }

const MAX_ENTRIES = 1000
const PAGE = 30 // calls read per page (recent, then backfill)
const MAX_DETAILS = 40 // details requested per run at most
const PRICE_DAYS = 3 // Twilio computes the price with a delay: we look for it for 3 days
const MAX_PRICES = 10
const PRICE_EVERY_RUN_SECS = 2 * 3600 // price looked for at every run for 2 hours, then once an hour
const PRICE_INTERVAL_SECS = 3600
const NO_PRICE = ["busy", "no-answer", "failed", "canceled"] // Twilio statuses of a call that never connected
export { RUNNING }

// ---- Storage (replaceable in tests) ----
type Store = Pick<FullStore, "get" | "setJSON">
let storeFactory: () => Store = () => blobStore("call-log")
export function _setStoreFactory(f: () => Store) { storeFactory = f }

export async function readLog(): Promise<CallEntry[]> {
  const j = await storeFactory().get("index", { type: "json" })
  return Array.isArray(j?.entries) ? j.entries : []
}

// Agent card kept between two cold starts of /api/usage (key "agent": { at, value })
export async function readStoredAgent(): Promise<{ at: number; value: any } | null> {
  const a = await storeFactory().get("agent", { type: "json" })
  return a && typeof a.at === "number" && a.value ? a : null
}
export async function writeStoredAgent(a: { at: number; value: any }) {
  await storeFactory().setJSON("agent", a)
}

// ---- Entry of a call (shared with /api/usage) ----
// Mission sent to the agent ({{mission}} variable): only its start is kept in the log (light index).
// The full text stays at ElevenLabs: fullMission() reads it again (GET /api/usage?mission=<id>).
export const MISSION_PREVIEW = 300
export function missionOf(d: any): string | null {
  const m = fullMission(d)
  return m ? m.slice(0, MISSION_PREVIEW) : null
}
export function fullMission(d: any): string | null {
  const m = dynamicVar(d, "mission")
  return typeof m === "string" && m.trim() ? m.trim() : null
}

// Tag chosen on the dashboard ("tag" dynamic variable)
export function tagOf(d: any): string | null {
  const s = dynamicVar(d, "tag")
  return typeof s === "string" && s.trim() ? s.trim().slice(0, 24) : null
}

// Attempt number ("attempt" dynamic variable, sent from the 2nd attempt)
export function attemptOf(d: any): number | null {
  const n = Number(dynamicVar(d, "attempt"))
  return Number.isInteger(n) && n > 1 ? n : null
}

// Opening days ("days" dynamic variable), reused by "Retry"
export function daysOf(d: any): string | null {
  const s = dynamicVar(d, "days")
  return typeof s === "string" && /^[1-7]{1,6}$/.test(s) ? s : null
}

// c: row of the conversation list; d: conversation detail (or null)
export function entryOf(c: any, d: any): CallEntry {
  const phone = d?.metadata?.phone_call ?? null
  const attempt = attemptOf(d), days = daysOf(d)
  return {
    id: String(c.conversation_id),
    agent: c.agent_name ?? null,
    fields: extractFields(d?.analysis?.data_collection_results ?? {}),
    mission: missionOf(d),
    tag: tagOf(d),
    ...(attempt ? { attempt } : {}),
    ...(days ? { days } : {}),
    start: c.start_time_unix_secs ?? d?.metadata?.start_time_unix_secs ?? null,
    durationSecs: c.call_duration_secs ?? d?.metadata?.call_duration_secs ?? null,
    credits: c.cost ?? d?.metadata?.cost ?? null,
    title: c.call_summary_title ?? d?.analysis?.call_summary_title ?? c.agent_name ?? null,
    evaluation: c.call_successful ?? d?.analysis?.call_successful ?? null,
    status: c.status ?? d?.status ?? null,
    callSid: phone?.call_sid ?? null,
    number: phone?.external_number ?? null,
    callResult: isVoicemail(d) ? "voicemail" : phone?.call_result ?? null,
    ...(d?.has_audio === false ? { audio: "none" as const } : {}),
  }
}

// ---- Scheduled update ----
export type Snapshot = { conversations: any[]; details: Map<string, any> }

// deadline (ms): no new detail or price request after it (the rest waits for the next run)
export async function updateLog(deadline = Infinity, priceDeadline = deadline): Promise<Snapshot & { added: number; prices: number }> {
  const key = Netlify.env.get("ELEVENLABS_API_KEY")
  if (!key) throw new Error(t("missingVar", "ELEVENLABS_API_KEY"))
  const el = elevenLabs(key)
  const page = (cursor: string | null) => el(conversationsUrl(PAGE, cursor))
  const store = storeFactory()
  const j: LogIndex = (await store.get("index", { type: "json" })) ?? { entries: [], backfill: { done: false, cursor: null } }
  j.backfill ??= { done: false, cursor: null }
  const known = new Set(j.entries.map((f) => f.id))

  // Recent calls, then one older page as long as the backfill is not done
  const first = await page(null)
  const recent: any[] = first.conversations ?? []
  let older: any = null
  if (!j.backfill.done) older = j.backfill.cursor ? await page(j.backfill.cursor) : first
  const olderCalls: any[] = older && older !== first ? older.conversations ?? [] : []

  const toIndex = (c: any) => c?.conversation_id && !RUNNING.includes(c.status) && !known.has(String(c.conversation_id))
  const seen = new Set<string>()
  const candidates = [...recent, ...olderCalls].filter((c) => {
    const id = String(c?.conversation_id)
    if (!toIndex(c) || seen.has(id)) return false
    seen.add(id)
    return true
  }).slice(0, MAX_DETAILS)

  const details = new Map<string, any>()
  const failures = new Set<string>()
  for (let i = 0; i < candidates.length; i += 5) {
    if (Date.now() > deadline) break
    await Promise.all(candidates.slice(i, i + 5).map(async (c) => {
      const id = String(c.conversation_id)
      try {
        const d = await el(conversationPath(id))
        details.set(id, d)
        if (RUNNING.includes(d?.status)) return // analysis not finished: next run
        j.entries.push(entryOf(c, d))
        known.add(id)
      } catch { failures.add(id) }
    }))
  }
  const added = details.size - [...details.values()].filter((d) => RUNNING.includes(d?.status)).length

  // The backfill only moves on once the whole older page is indexed
  if (older) {
    const left = (older.conversations ?? []).some((c: any) => toIndex(c) && (failures.has(String(c.conversation_id)) || !details.has(String(c.conversation_id))))
    if (!left) j.backfill = older.has_more && older.next_cursor ? { done: false, cursor: String(older.next_cursor) } : { done: true, cursor: null }
  }

  // Twilio line price (computed with a delay): at every run for 2 hours, then once an hour, for 3 days.
  // A call that never connected (busy, no answer…) has no price: no longer looked for.
  let prices = 0, checked = 0
  const tw = twilioFromEnv()
  if (tw && Date.now() <= priceDeadline) {
    const now = Date.now() / 1000
    const noPrice = j.entries.filter((f) => {
      if (!f.callSid || f.linePrice != null || f.noPrice || (f.start ?? 0) <= now - PRICE_DAYS * 86400) return false
      return now - (f.start ?? 0) < PRICE_EVERY_RUN_SECS || now - (f.priceCheck ?? 0) >= PRICE_INTERVAL_SECS
    }).slice(0, MAX_PRICES)
    await Promise.all(noPrice.map(async (f) => {
      try {
        const call = await tw(`/Calls/${encodeURIComponent(f.callSid!)}.json`)
        if (call.price != null && call.price !== "") {
          f.linePrice = Math.abs(Number(call.price))
          f.lineCurrency = String(call.price_unit ?? "USD").toUpperCase()
          delete f.priceCheck
          prices++
        } else if (NO_PRICE.includes(call.status)) {
          f.noPrice = true
          delete f.priceCheck
          checked++
        } else if (now - (f.start ?? 0) >= PRICE_EVERY_RUN_SECS) {
          f.priceCheck = Math.floor(now)
          checked++
        }
      } catch { /* retried on the next run */ }
    }))
  }

  if (added || prices || checked || older) {
    j.entries.sort((a, b) => (b.start ?? 0) - (a.start ?? 0))
    j.entries = j.entries.slice(0, MAX_ENTRIES)
    await store.setJSON("index", j)
  }
  return { conversations: recent, details, added, prices }
}
