// Tests of the call log (Netlify Blobs index), with simulated fetch and storage (no real call).
import assert from "node:assert/strict"

const env: Record<string, string> = { ELEVENLABS_API_KEY: "k", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" }
;(globalThis as any).Netlify = { env: { get: (k: string) => env[k] } }

const lib = await import("../netlify/lib/log.mts")
let index: any = null
let writes = 0
lib._setStoreFactory(() => ({
  get: async () => (index ? structuredClone(index) : null),
  setJSON: async (_k: string, v: unknown) => { index = structuredClone(v); writes++ },
}))

const now = Math.floor(Date.now() / 1000)
const conv = (id: string, start: number, status = "done") => ({ conversation_id: id, start_time_unix_secs: start, call_duration_secs: 40, status, call_successful: "success" })
const detail = (id: string, status = "done") => ({
  status,
  metadata: { phone_call: { call_sid: "CA" + id, external_number: "+33199001234", call_result: "answered" } },
  conversation_initiation_client_data: { dynamic_variables: { mission: "GOAL: test " + id, tag: "Garage" } },
  analysis: { call_successful: "success", data_collection_results: { result: { value: "ok " + id } } },
})

// Page 1: two recent calls (one running); page 2: an older call
let page1 = [conv("a3", now - 60, "in-progress"), conv("a2", now - 3600)]
const page2 = [conv("a1", now - 86400 * 10)]
const details: Record<string, any> = { a1: detail("a1"), a2: detail("a2"), a3: detail("a3", "in-progress") }
let priceKnown = false
const hits: string[] = []
const r = (o: any) => new Response(JSON.stringify(o), { status: 200 })
globalThis.fetch = (async (u: any) => {
  const url = String(u)
  hits.push(url)
  const m = url.match(/conversations\/(\w+)$/)
  if (m) return details[m[1]] ? r(details[m[1]]) : new Response("{}", { status: 404 })
  if (url.includes("/convai/conversations?")) {
    if (url.includes("cursor=p2")) return r({ conversations: page2, has_more: false })
    return r({ conversations: page1, has_more: true, next_cursor: "p2" })
  }
  if (url.includes("/Calls/CAz")) return r({ price: null, status: "no-answer" })
  if (url.includes("/Calls/")) return r(priceKnown ? { price: "-0.05", price_unit: "USD" } : { price: null, status: "completed" })
  return new Response("nope", { status: 404 })
}) as any

let ok = 0
const test = async (name: string, fn: () => Promise<void>) => { await fn(); ok++; console.log("✓", name) }

await test("first run: finished calls indexed, running call ignored", async () => {
  const res = await lib.updateLog()
  assert.deepEqual(index.entries.map((f: any) => f.id), ["a2"])
  const f = index.entries[0]
  assert.equal(f.fields.result, "ok a2")
  assert.equal(f.tag, "Garage")
  assert.equal(f.number, "+33199001234")
  assert.equal(f.linePrice, undefined) // Twilio has not computed the price yet
  assert.deepEqual(index.backfill, { done: false, cursor: "p2" })
  assert.equal(res.details.has("a2"), true) // details passed on to notifications
})

await test("second run: older calls backfilled, no duplicate", async () => {
  hits.length = 0
  await lib.updateLog()
  assert.deepEqual(index.entries.map((f: any) => f.id), ["a2", "a1"])
  assert.deepEqual(index.backfill, { done: true, cursor: null })
  assert.equal(hits.some((u) => /conversations\/a2$/.test(u)), false) // already indexed: not asked again
})

await test("Twilio price added once computed (last 3 days only)", async () => {
  priceKnown = true
  hits.length = 0
  await lib.updateLog()
  assert.equal(index.entries[0].linePrice, 0.05)
  assert.equal(index.entries[1].linePrice, undefined) // a1 is 10 days old: no longer looked for
  assert.equal(hits.some((u) => u.includes("/Calls/CAa1.json")), false)
})

await test("call ended: indexed on the next run; nothing new → no write", async () => {
  page1 = [conv("a3", now - 60), conv("a2", now - 3600)]
  details.a3 = detail("a3")
  await lib.updateLog()
  assert.deepEqual(index.entries.map((f: any) => f.id), ["a3", "a2", "a1"])
  const before = writes
  await lib.updateLog()
  assert.equal(writes, before)
})

await test("audio: no MP3 fetched during the update", async () => {
  hits.length = 0
  await lib.updateLog()
  assert.equal(hits.some((u) => /\/audio$/.test(u)), false)
})

await test("audio: has_audio false in the detail → \"none\" without a request", async () => {
  assert.equal(lib.entryOf({ conversation_id: "x" }, { has_audio: false }).audio, "none")
  assert.equal(lib.entryOf({ conversation_id: "x" }, { has_audio: true }).audio, undefined)
})

await test("Twilio price: call never connected → no longer looked for", async () => {
  index.entries.push({ ...index.entries[0], id: "z1", callSid: "CAz1", linePrice: undefined, start: now - 600 })
  hits.length = 0
  await lib.updateLog()
  assert.equal(hits.filter((u) => u.includes("/Calls/CAz1.json")).length, 1)
  assert.equal(index.entries.find((f: any) => f.id === "z1").noPrice, true)
  hits.length = 0
  await lib.updateLog()
  assert.equal(hits.some((u) => u.includes("/Calls/CAz1.json")), false)
  index.entries = index.entries.filter((f: any) => f.id !== "z1")
})

await test("Twilio price: after 2 hours, looked for once an hour", async () => {
  priceKnown = false
  index.entries.push({ ...index.entries[0], id: "y1", callSid: "CAy1", linePrice: undefined, start: now - 3 * 3600 })
  hits.length = 0
  await lib.updateLog()
  assert.equal(hits.filter((u) => u.includes("/Calls/CAy1.json")).length, 1)
  assert.equal(typeof index.entries.find((f: any) => f.id === "y1").priceCheck, "number")
  hits.length = 0
  await lib.updateLog()
  assert.equal(hits.some((u) => u.includes("/Calls/CAy1.json")), false) // checked less than an hour ago
  index.entries = index.entries.filter((f: any) => f.id !== "y1")
})

await test("time budget passed: no detail request, backfill does not move on", async () => {
  const saved = structuredClone(index)
  page1 = [conv("b9", now - 30), ...page1]
  details.b9 = detail("b9")
  hits.length = 0
  const j = await lib.updateLog(Date.now() - 1)
  assert.equal(j.added, 0)
  assert.equal(hits.some((u) => u.endsWith("/b9")), false)
  assert.equal(hits.some((u) => u.includes("/Calls/")), false) // prices: same deadline
  const k = await lib.updateLog() // next run
  assert.equal(k.added, 1)
  page1 = page1.slice(1)
  index = saved
})

await test("mission: start kept in the log, full text readable", async () => {
  const long = "GOAL: " + "x".repeat(500)
  const d = { conversation_initiation_client_data: { dynamic_variables: { mission: long } } }
  assert.equal(lib.missionOf(d)!.length, lib.MISSION_PREVIEW)
  assert.equal(lib.fullMission(d), long)
})

await test("readLog", async () => {
  assert.equal((await lib.readLog()).length, 3)
})

console.log(`\n${ok} tests passed`)
