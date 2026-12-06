import type { Config, Context } from "@netlify/functions"
import { listPending } from "../lib/calls.mts"
import { entryOf, readLog, readStoredAgent, writeStoredAgent, fullMission, MISSION_PREVIEW, type CallEntry } from "../lib/log.mts"
import { validId } from "../lib/audio.mts"
import { agentId, pageSettings } from "../lib/settings.mts"
import { t } from "../lib/i18n.mts"
import { callState, goal } from "../lib/fields.mts"
import { json, checkPassword, elevenLabs, conversationsUrl, conversationPath, twilioFromEnv, type TwilioGet } from "../lib/http.mts"

// GET /api/usage: credits, agent card, calls, scheduled calls and page settings, in one response.
// GET /api/usage?older=<Unix seconds>: next page of the call log only (calls started before that time).
// GET /api/usage?mission=<conversation_id>: full mission of a call (the log keeps only its start), for "Retry".
// Netlify variables (scope: Functions):
//   DASHBOARD_PASSWORD   dashboard password
//   ELEVENLABS_API_KEY   ElevenLabs API key (read access to User + ElevenAgents)
//   TWILIO_ACCOUNT_SID   Twilio account ID (AC...)
//   TWILIO_AUTH_TOKEN    Twilio auth token
//   TWILIO_DEPOSIT       (optional) reference deposit in USD for the gauge, 20 by default

const PAGE_SIZE = 10 // calls read live (the most recent); the rest comes from the call log
const SENT = 200 // calls sent per response ("Show more" asks for the next ones)

// In-memory cache (kept while the function instance stays warm).
// Only final data is kept: detail of a finished call.
const MAX_CACHE = 200
const detailCache = new Map<string, any>()
function remember<V>(map: Map<string, V>, key: string, value: V) {
  if (map.size >= MAX_CACHE) map.delete(map.keys().next().value as string)
  map.set(key, value)
}

// "deepseek-flash-4.1" → "DeepSeek Flash 4.1" (same style as the analysis model)
function modelName(id: string) {
  return id.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
    .replace(/\bDeepseek\b/g, "DeepSeek").replace(/\bGpt\b/g, "GPT")
}

// "eleven_v4_turbo" → "V4 Turbo", "eleven_flash_v2_5" → "Flash V2.5"
function ttsName(id: string) {
  return id.replace(/^eleven_/i, "").replace(/(v\d+)_(\d+)/gi, "$1.$2").split("_")
    .map((w) => /^v\d/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
}

// Agent card (models, voice, prompt): rarely changes. Kept in memory and in Blobs;
// a card older than 10 min is returned as is, then read again in the background.
const AGENT_TTL_MS = 10 * 60 * 1000
let agentCache: { at: number; value: any } | null = null
let agentPending: Promise<any> | null = null

async function getAgent(apiKey: string, id: string, background: (p: Promise<unknown>) => void) {
  if (!agentCache || agentCache.value?.id !== id) {
    try {
      const a = await readStoredAgent()
      if (a && a.value?.id === id) agentCache = a
    } catch { /* Blobs unavailable: direct read */ }
  }
  if (agentCache && agentCache.value?.id === id) {
    if (Date.now() - agentCache.at >= AGENT_TTL_MS && !agentPending) background(reloadAgent(apiKey, id).catch(() => {}))
    return agentCache.value
  }
  return reloadAgent(apiKey, id)
}

function reloadAgent(apiKey: string, id: string) {
  agentPending ??= readAgentLive(apiKey, id).finally(() => { agentPending = null })
  return agentPending
}

async function readAgentLive(apiKey: string, id: string) {
  const el = elevenLabs(apiKey)
  const a = await el(`/convai/agents/${encodeURIComponent(id)}`)
  const cfg = a?.conversation_config ?? {}
  const voiceId = cfg.tts?.voice_id ?? null
  let voice: string | null = null
  if (voiceId) {
    try {
      const v = await el(`/voices/${encodeURIComponent(voiceId)}`)
      voice = v?.name ? String(v.name).split(" - ")[0].trim() : null
    } catch { /* key without access to voices: no voice name */ }
  }
  // In Realtime mode (speech-to-speech), the active model is conversation_config.realtime_model
  // (null in Custom mode); the saved LLM is then ignored by ElevenLabs.
  const prompt = cfg.agent?.prompt ?? {}
  const realtime = typeof cfg.realtime_model === "string" && cfg.realtime_model ? cfg.realtime_model : null
  const llm = realtime
    ? realtime.replace(/^eleven_realtime_/i, "Realtime ").replace(/_/g, " ").replace(/\b(mini|max)\b/i, (m: string) => m[0].toUpperCase() + m.slice(1))
    : typeof prompt.llm === "string" && prompt.llm ? modelName(prompt.llm) : null
  // Analysis model: runs after the call (result field, criteria), platform_settings.analysis_llm
  const al = a?.platform_settings?.analysis_llm
  const analysis = typeof al === "string" && al ? modelName(al) : null
  // Text-to-speech model: conversation_config.tts.model_id, only in Custom mode
  // (in Realtime, the speech-to-speech model speaks itself: no separate TTS)
  const tm = cfg.tts?.model_id
  const tts = !realtime && typeof tm === "string" && tm ? ttsName(tm) : null
  const value = {
    id,
    name: a?.name ?? null,
    llm,
    voice,
    tts,
    analysis,
    // System prompt (read-only, shown by the "System prompt" toggle)
    prompt: typeof prompt.prompt === "string" && prompt.prompt.trim() ? prompt.prompt : null,
  }
  agentCache = { at: Date.now(), value }
  try { await writeStoredAgent(agentCache) } catch { /* stays in memory */ }
  return value
}

async function getSubscription(apiKey: string) {
  const sub = await elevenLabs(apiKey)("/user/subscription")
  return {
    tier: sub.tier ?? null,
    used: sub.character_count ?? null,
    limit: sub.character_limit ?? null,
    nextReset: sub.next_character_count_reset_unix ?? null,
    endsAt: cancellationOf(sub),
  }
}

// Date (Unix seconds) the plan ends, when a cancellation is pending; null otherwise.
// pending_change has two variants (plan switch, cancellation): only the cancellation counts.
// A plan cancelled while an unpaid invoice is collected (cancels_immediately) ends now.
function cancellationOf(sub: any): number | null {
  const pc = sub?.pending_change
  if (pc && /cancel/i.test(String(pc.kind ?? pc.type ?? ""))) {
    const at = Number(pc.timestamp_seconds ?? pc.timestamp ?? pc.effective_at_unix)
    return at > 0 ? at : sub.next_character_count_reset_unix ?? null
  }
  return null
}

// Most recent calls, read live (up-to-date state, running calls included).
// A call already in the log (so finished) is taken from the log: no detail request.
async function getCalls(apiKey: string, log: Promise<CallEntry[]>): Promise<CallEntry[]> {
  const el = elevenLabs(apiKey)
  const [page, known] = await Promise.all([el(conversationsUrl(PAGE_SIZE)), log.catch(() => [] as CallEntry[])])
  const byId = new Map(known.map((f) => [f.id, f]))
  const list: any[] = page.conversations ?? []

  // Detail of the other calls (Twilio SID, number, data collection); cached once the call has ended
  return Promise.all(
    list.map(async (c: any) => {
      const id = String(c.conversation_id)
      const j = byId.get(id)
      if (j) return j
      if (detailCache.has(id)) return entryOf(c, detailCache.get(id))
      try {
        const d = await el(conversationPath(id))
        const status = d?.status ?? c.status
        if (status === "done" || status === "failed") remember(detailCache, id, d)
        return entryOf(c, d)
      } catch {
        return entryOf(c, null)
      }
    }),
  )
}

async function getTwilio(get: TwilioGet) {
  const [balance, usage] = await Promise.all([
    get("/Balance.json"),
    get("/Usage/Records/ThisMonth.json?Category=totalprice"),
  ])
  const total = usage.usage_records?.[0]
  return {
    balance: balance.balance != null ? Number(balance.balance) : null,
    currency: (balance.currency ?? "USD").toUpperCase(),
    spentThisMonth: total?.price != null ? Number(total.price) : null,
  }
}

const rejected = (message: string) => {
  const p = Promise.reject(new Error(message))
  p.catch(() => {})
  return p
}

// Call as sent to the page: status computed here (callState), so the page has no copy of the rule;
// goal of the mission computed here too (same rule as the notifications)
type Price = { linePrice: number | null; lineCurrency: string | null }
const priceOf = (f: CallEntry): Price => ({ linePrice: f.linePrice ?? null, lineCurrency: f.linePrice != null ? f.lineCurrency ?? "USD" : null })
function output(f: CallEntry, price: Price) {
  const { callSid, priceCheck, noPrice, ...rest } = f
  const { code, fromResult } = callState(f)
  return {
    ...rest, ...(f.mission ? { goal: goal(f.mission) } : {}),
    // missionCut: the full text must be asked for (?mission=) before being reused
    ...(f.mission && f.mission.length >= MISSION_PREVIEW ? { missionCut: true } : {}), state: code, ...(fromResult ? { fromResult } : {}),
    hasLine: Boolean(callSid), ...price,
  }
}

export default async (req: Request, context?: Context) => {
  const denied = checkPassword(req)
  if (denied) return denied

  const params = new URL(req.url).searchParams

  // Full mission of a call, read from ElevenLabs (the log keeps only its start)
  const missionId = params.get("mission")
  if (missionId != null) {
    if (!validId(missionId)) return json({ error: t("invalidId") }, 400)
    const key = Netlify.env.get("ELEVENLABS_API_KEY")
    if (!key) return json({ error: t("missingVar", "ELEVENLABS_API_KEY") }, 500)
    try {
      const mission = fullMission(await elevenLabs(key)(conversationPath(missionId)))
      return mission ? json({ mission }) : json({ error: t("noMission") }, 404)
    } catch (e: any) {
      return json({ error: String(e?.message ?? e) }, 502)
    }
  }

  // Next page of the call log: read from Blobs only, no external request
  const older = Number(params.get("older"))
  if (older > 0) {
    try {
      const rest = (await readLog()).filter((f) => f.start != null && f.start < older)
      return json({ calls: rest.slice(0, SENT).map((f) => output(f, priceOf(f))), more: rest.length > SENT })
    } catch (e: any) {
      return json({ error: String(e?.message ?? e) }, 502)
    }
  }

  const elKey = Netlify.env.get("ELEVENLABS_API_KEY")
  const tw = twilioFromEnv()
  const deposit = Number(Netlify.env.get("TWILIO_DEPOSIT") ?? "") || 20
  const agent = agentId()

  // Task after the response (agent card reload); without context (tests): simply started
  const background = (p: Promise<unknown>) => { if (context?.waitUntil) context.waitUntil(p) }
  const logP = readLog()
  logP.catch(() => {})

  const noKey = () => rejected(t("missingVar", "ELEVENLABS_API_KEY"))
  const [callsR, logR, subR, twR, agentR, pendingR] = await Promise.allSettled([
    elKey ? getCalls(elKey, logP) : noKey(),
    logP,
    elKey ? getSubscription(elKey) : noKey(),
    tw ? getTwilio(tw) : rejected(t("twilioMissing")),
    !elKey ? noKey() : !agent ? rejected(t("missingVar", "ELEVENLABS_AGENT_ID")) : getAgent(elKey, agent, background),
    listPending(),
  ])

  // Merge: calls read live come first; the log brings the whole history and the prices
  // (the Twilio price is only read by the scheduled task, every 5 min)
  const log = logR.status === "fulfilled" ? logR.value : []
  const byId = new Map(log.map((f) => [f.id, f]))
  const live = callsR.status === "fulfilled" ? callsR.value : []
  const liveIds = new Set(live.map((f) => f.id))
  const all = [
    ...live.map((f) => output(f, priceOf(byId.get(f.id) ?? f))),
    ...log.filter((f) => !liveIds.has(f.id)).map((f) => output(f, priceOf(f))),
  ].sort((a, b) => (b.start ?? 9e12) - (a.start ?? 9e12)) // no date (running): first

  const fail = (r: PromiseRejectedResult) => ({ ok: false, error: String(r.reason?.message ?? r.reason) })
  const callsError = callsR.status === "rejected" ? fail(callsR).error : null
  if (logR.status === "rejected") console.log("Call log unreadable:", String(logR.reason?.message ?? logR.reason))
  if (pendingR.status === "rejected") console.log("Scheduled calls unreadable:", String(pendingR.reason?.message ?? pendingR.reason))
  return json({
    fetchedAt: new Date().toISOString(),
    settings: pageSettings(),
    calls: all.slice(0, SENT),
    more: all.length > SENT,
    callsError,
    pending: pendingR.status === "fulfilled" ? pendingR.value : null,
    elevenlabs: subR.status === "fulfilled" ? { ok: true, ...subR.value } : fail(subR as PromiseRejectedResult),
    agent: agentR.status === "fulfilled" ? { ok: true, ...agentR.value } : fail(agentR as PromiseRejectedResult),
    twilio: twR.status === "fulfilled" ? { ok: true, deposit, ...twR.value } : fail(twR as PromiseRejectedResult),
  })
}

export const config: Config = {
  path: "/api/usage",
  method: "GET",
  // Limits password attempts: 20 requests per minute and per IP
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
