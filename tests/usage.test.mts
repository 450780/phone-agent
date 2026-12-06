// Tests of /api/usage, with a simulated fetch (no real network call).
// Run: npm test
import assert from "node:assert/strict"

const env: Record<string, string> = { DASHBOARD_PASSWORD: "secret", ELEVENLABS_API_KEY: "k", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", ELEVENLABS_AGENT_ID: "agent_test" }
;(globalThis as any).Netlify = { env: { get: (k: string) => env[k] } }

const hits: string[] = []
let slow = "" // URL that never answers (timeout test)
let customMode = false // agent in Custom mode (LLM + TTS) instead of Realtime
const r = (o: any) => new Response(JSON.stringify(o), { status: 200 })
globalThis.fetch = (async (u: any, init?: RequestInit) => {
  const url = String(u)
  hits.push(url)
  if (slow && url.includes(slow)) {
    return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))
  }
  if (url.includes("/convai/agents/")) return r({ name: "Assistant", conversation_config: {
    agent: { first_message: "Hello", prompt: { llm: "deepseek-flash-4.1", prompt: "You are the assistant…" } },
    tts: { voice_id: "v1", model_id: "eleven_v4_turbo" },
    realtime_model: customMode ? null : "eleven_realtime_v1_max",
  }, platform_settings: { analysis_llm: "gemini-3.5-flash" } })
  if (url.includes("/v1/voices/v1")) return r({ name: "Lucie - Support Agent" })
  if (url.includes("/user/subscription")) return r({ tier: "starter", character_count: 1200, character_limit: 30000, next_character_count_reset_unix: 1767225600, pending_change: { kind: "cancellation", timestamp_seconds: 1798329600 } })
  if (url.match(/conversations\/c1$/)) return r({
    status: "done",
    metadata: { cost: 420, phone_call: { call_sid: "CA1", external_number: "+33199001234", call_result: "answered" } },
    conversation_initiation_client_data: { dynamic_variables: { mission: "GOAL: find out if the book is in stock\n1. …", tag: "Shop" } },
    analysis: { call_successful: "success", data_collection_results: {
      aitem_1: { value: "in stock · 18 €", json_schema: { description: "Call result in one short line" } },
      aitem_3: { value: "null", json_schema: { description: "Appointment time" } },
      aitem_4: { value: "12 €", json_schema: { description: "Price of the haircut. In euros." } },
    } },
  })
  if (url.match(/conversations\/c2$/)) return r({ status: "in-progress", metadata: {}, analysis: {} })
  if (url.match(/conversations\/c3$/)) return r({ status: "done", metadata: {}, analysis: {} })
  if (url.includes("/convai/conversations")) {
    if (url.includes("cursor=p2")) return r({ conversations: [{ conversation_id: "c3", call_duration_secs: 0, cost: 10 }], has_more: false })
    return r({ conversations: [
      { conversation_id: "c1", agent_name: "Assistant", start_time_unix_secs: 1764542340, call_duration_secs: 56, cost: 420, status: "done", call_successful: "success" },
      { conversation_id: "c2", agent_name: "Assistant", status: "in-progress" },
    ], has_more: true, next_cursor: "p2" })
  }
  if (url.includes("/Balance.json")) return r({ balance: "19.87", currency: "USD" })
  if (url.includes("Category=totalprice")) return r({ usage_records: [{ price: "0.13" }] })
  if (url.includes("/Calls/CA1.json")) return r({ price: "-0.04", price_unit: "USD" })
  return new Response("nope", { status: 404 })
}) as any

// Simulated call log (Netlify Blobs): an older call already indexed, with its price
const log = await import("../netlify/lib/log.mts")
let index: any = { entries: [
  { id: "c0", agent: "Assistant", fields: { result: "open Monday" }, mission: "GOAL: opening hours", tag: "Garage", start: 1764400000, durationSecs: 30, credits: 200, title: null, evaluation: "success", status: "done", callSid: "CA0", number: "+33199005678", callResult: "answered", linePrice: 0.03, lineCurrency: "USD" },
] }
let storedAgent: any = null
const memory = () => ({
  get: async (k: string) => structuredClone(k === "agent" ? storedAgent : index),
  setJSON: async (k: string, v: unknown) => { if (k === "agent") storedAgent = v; else index = v },
})
log._setStoreFactory(memory)

// Simulated "calls" store (scheduled and failed calls, sent with the response)
const calls = await import("../netlify/lib/calls.mts")
const callsMem = new Map<string, any>([
  ["scheduled/s1", { id: "s1", to: "+33199001234", mission: "OBJECTIF : prendre rendez-vous\nQUESTIONS : quand ?", at: "2030-01-01T09:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z" }],
])
calls._setStoreFactory(() => ({
  get: async (k: string) => structuredClone(callsMem.get(k) ?? null),
  setJSON: async (k: string, v: unknown) => { callsMem.set(k, v) },
  delete: async (k: string) => { callsMem.delete(k) },
  list: async (o?: { prefix?: string }) => ({ blobs: [...callsMem.keys()].filter((k) => k.startsWith(o?.prefix ?? "")).map((key) => ({ key })) }),
}))

const { default: handler } = await import("../netlify/functions/usage.mts")
const call = (pw: string, qs = "") => handler(new Request("http://x/api/usage" + qs, { headers: { "x-dashboard-password": pw } }))
let ok = 0
const test = async (name: string, fn: () => Promise<void>) => { await fn(); ok++; console.log("✓", name) }

await test("wrong password → 401", async () => {
  assert.equal((await call("nope")).status, 401)
})

await test("full response", async () => {
  const d = await (await call("secret")).json()
  assert.equal(d.elevenlabs.ok, true)
  assert.equal(d.elevenlabs.used, 1200)
  assert.equal(d.elevenlabs.tier, "starter")
  assert.equal(d.elevenlabs.endsAt, 1798329600) // pending cancellation
  assert.equal(d.twilio.balance, 19.87)
  assert.deepEqual(d.agent, { ok: true, name: "Assistant", llm: "Realtime v1 Max", voice: "Lucie", tts: null, analysis: "Gemini 3.5 Flash", prompt: "You are the assistant…", id: "agent_test" })
  assert.equal(d.twilio.deposit, 20)
  assert.equal(d.settings.language, "en")
  assert.equal(d.settings.tags[0], "Doctor")
  assert.equal(d.settings.cardLimit, null)
  assert.equal(d.calls.length, 3) // 2 read live + 1 from the log
  assert.deepEqual(d.calls.map((c: any) => c.id), ["c2", "c1", "c0"]) // running (no date) first, then newest to oldest
  const c0 = d.calls[2]
  assert.equal(c0.linePrice, 0.03)
  assert.equal(c0.hasLine, true)
  assert.equal("callSid" in c0, false)
  const c1 = d.calls[1]
  assert.equal(c1.linePrice, null) // not in the log yet: price read later by the scheduled task
  assert.equal(c1.hasLine, true)
  assert.equal(c1.number, "+33199001234")
  assert.equal("callSid" in c1, false)
  assert.deepEqual(c1.fields, {
    result: "in stock · 18 €",
    "price of the haircut": "12 €",
  })
  assert.equal(c1.mission, "GOAL: find out if the book is in stock\n1. …")
  assert.equal(d.calls[0].mission, null)
  assert.equal(c1.tag, "Shop")
  assert.equal(d.calls[0].tag, null)
  // Status computed by the server
  assert.equal(d.calls[0].state, "running")
  assert.equal(c1.state, "success")
  assert.equal(c0.state, "success")
  assert.equal("fromResult" in c1, false)
  // Goal computed by the server
  assert.equal(c1.goal, "find out if the book is in stock 1. …") // up to the next heading (same rule as before on the page)
  assert.equal("goal" in d.calls[0], false)
  assert.equal(d.more, false)
  // Scheduled calls in the same response (no second request)
  assert.equal(d.pending.scheduled.length, 1)
  assert.equal(d.pending.scheduled[0].goal, "prendre rendez-vous")
  assert.deepEqual(d.pending.failed, [])
})

await test("cache: finished call not asked again, no Twilio price request", async () => {
  hits.length = 0
  await call("secret")
  assert.equal(hits.some((u) => /conversations\/c1$/.test(u)), false)
  assert.equal(hits.some((u) => u.includes("/Calls/")), false)
  assert.equal(hits.some((u) => /conversations\/c2$/.test(u)), true) // running: asked again
  assert.equal(hits.some((u) => u.includes("/convai/agents/") || u.includes("/voices/")), false) // agent card cached
})

await test("log: a known price avoids the Twilio request", async () => {
  hits.length = 0
  await call("secret")
  assert.equal(hits.some((u) => u.includes("/Calls/CA0.json")), false)
})

await test("call already in the log: taken from the log, no detail request", async () => {
  const { default: h } = await import("../netlify/functions/usage.mts?log") // fresh module: empty detail cache
  const before = structuredClone(index)
  index.entries.push({ id: "c1", agent: "Assistant", fields: { result: "in stock" }, mission: "GOAL: book", tag: "Shop", start: 1764542340, durationSecs: 56, credits: 420, title: null, evaluation: "success", status: "done", callSid: "CA1", number: "+33199001234", callResult: "answered", linePrice: 0.04, lineCurrency: "USD", audio: "none" })
  hits.length = 0
  const d = await (await h(new Request("http://x/api/usage", { headers: { "x-dashboard-password": "secret" } }))).json()
  index = before
  assert.equal(hits.some((u) => /conversations\/c1$/.test(u)), false)
  assert.equal(hits.some((u) => u.includes("/convai/agents/")), false) // agent card read back from Blobs
  const c1 = d.calls.find((c: any) => c.id === "c1")
  assert.equal(c1.linePrice, 0.04)
  assert.equal(c1.audio, "none")
  assert.equal(d.calls.filter((c: any) => c.id === "c1").length, 1)
  assert.equal(d.agent.llm, "Realtime v1 Max")
})

await test("stale agent card: returned at once, read again in the background", async () => {
  const { default: h } = await import("../netlify/functions/usage.mts?stale")
  storedAgent = { at: Date.now() - 11 * 60 * 1000, value: { ...storedAgent.value, llm: "Old" } }
  const waiting: Promise<unknown>[] = []
  const ctx: any = { waitUntil: (p: Promise<unknown>) => waiting.push(p) }
  const d = await (await h(new Request("http://x/api/usage", { headers: { "x-dashboard-password": "secret" } }), ctx)).json()
  assert.equal(d.agent.llm, "Old")
  assert.equal(waiting.length, 1)
  await Promise.all(waiting)
  assert.equal(storedAgent.value.llm, "Realtime v1 Max")
  assert.ok(Date.now() - storedAgent.at < 5000)
})

await test("unreadable log → live calls anyway", async () => {
  log._setStoreFactory(() => ({ get: async () => { throw new Error("Blobs unavailable") }, setJSON: async () => {} }))
  const d = await (await call("secret")).json()
  assert.deepEqual(d.calls.map((c: any) => c.id), ["c2", "c1"])
  log._setStoreFactory(memory)
})

await test("slow API → readable error, no crash", async () => {
  slow = "Balance.json"
  const keepAlive = setInterval(() => {}, 1000) // the AbortSignal.timeout timer does not keep Node alive
  const t = Date.now()
  const d = await (await call("secret")).json()
  clearInterval(keepAlive)
  slow = ""
  assert.ok(Date.now() - t < 7000)
  assert.equal(d.twilio.ok, false)
  assert.match(d.twilio.error, /no response within 5 s/)
  assert.equal(d.elevenlabs.ok, true)
})

await test("missing variable → readable error, in the chosen language", async () => {
  delete env.TWILIO_AUTH_TOKEN
  let d = await (await call("secret")).json()
  assert.equal(d.twilio.ok, false)
  assert.match(d.twilio.error, /Twilio credentials missing/)
  env.LANGUAGE = "fr"
  env.CALL_TAGS = "Médecin, Famille, <x>"
  env.CARD_LIMIT = "5 €"
  d = await (await call("secret")).json()
  assert.match(d.twilio.error, /Identifiants Twilio manquants/)
  assert.deepEqual(d.settings, { language: "fr", tags: ["Médecin", "Famille"], cardLimit: "5 €" })
  delete env.LANGUAGE; delete env.CALL_TAGS; delete env.CARD_LIMIT
  env.TWILIO_AUTH_TOKEN = "t"
})

await test("Custom mode: LLM + TTS model shown", async () => {
  customMode = true
  storedAgent = null // no card kept in Blobs
  const { default: h2 } = await import("../netlify/functions/usage.mts?custom") // fresh module: empty agent cache
  const d = await (await h2(new Request("http://x/api/usage", { headers: { "x-dashboard-password": "secret" } }))).json()
  assert.equal(d.agent.llm, "DeepSeek Flash 4.1")
  assert.equal(d.agent.tts, "V4 Turbo")
  customMode = false
})

await test("long history: 200 calls sent, the next ones with ?older=", async () => {
  const saved = index
  const many = Array.from({ length: 450 }, (_, i) => ({ ...saved.entries[0], id: "h" + i, start: 1700000000 - i * 60 }))
  index = { entries: many }
  hits.length = 0
  const d = await (await call("secret")).json()
  assert.equal(d.calls.length, 200)
  assert.equal(d.more, true)
  const last = d.calls[d.calls.length - 1].start
  const p2 = await (await call("secret", `?older=${last}`)).json()
  assert.equal(p2.calls.length, 200)
  assert.ok(p2.calls.every((c: any) => c.start < last))
  assert.equal(p2.more, true)
  const p3 = await (await call("secret", `?older=${p2.calls[199].start}`)).json()
  assert.equal(p3.more, false)
  assert.equal(new Set([...d.calls, ...p2.calls, ...p3.calls].map((c: any) => c.id)).size, d.calls.length + p2.calls.length + p3.calls.length)
  hits.length = 0
  await call("secret", "?older=1700000000")
  assert.equal(hits.length, 0) // next page: Blobs only, no external request
  index = saved
})

await test("full mission (?mission=): read from ElevenLabs; cut missions are flagged", async () => {
  const d = await (await call("secret", "?mission=c1")).json()
  assert.equal(d.mission, "GOAL: find out if the book is in stock\n1. …")
  assert.equal((await call("secret", "?mission=c3")).status, 404) // no mission
  assert.equal((await call("secret", "?mission=bad%20id")).status, 400)
  assert.equal((await call("nope", "?mission=c1")).status, 401)
  const saved = index
  index = { entries: [{ ...saved.entries[0], mission: "y".repeat(300) }] }
  const all = await (await call("secret")).json()
  assert.equal(all.calls.find((c: any) => c.id === "c0").missionCut, true)
  assert.equal("missionCut" in all.calls.find((c: any) => c.id === "c1"), false)
  index = saved
})

console.log(`\n${ok} tests passed`)
