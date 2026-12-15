// Tests of end-of-call push notifications, with simulated fetch, storage and sending (nothing really sent).
import assert from "node:assert/strict"

const env: Record<string, string> = { DASHBOARD_PASSWORD: "secret", ELEVENLABS_API_KEY: "k", VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" }
;(globalThis as any).Netlify = { env: { get: (k: string) => env[k] } }

const lib = await import("../netlify/lib/push.mts")
const mem = new Map<string, any>()
lib._setStoreFactory(() => ({
  get: async (k: string) => (mem.has(k) ? structuredClone(mem.get(k)) : null),
  setJSON: async (k: string, v: unknown) => { mem.set(k, structuredClone(v)) },
  delete: async (k: string) => { mem.delete(k) },
  list: async (o?: { prefix?: string }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(o?.prefix ?? "")).map((key) => ({ key })) }),
}))

const sends: { endpoint: string; notif: any }[] = []
let expired = "" // endpoint the push service reports as expired (410)
lib._setSender(async (sub, payload) => {
  if (sub.endpoint === expired) throw Object.assign(new Error("Gone"), { statusCode: 410 })
  sends.push({ endpoint: sub.endpoint, notif: JSON.parse(payload) })
})

const now = () => Math.floor(Date.now() / 1000)
let conversations: any[] = []
const details: Record<string, any> = {}
const hits: string[] = []
const r = (o: any) => new Response(JSON.stringify(o), { status: 200 })
globalThis.fetch = (async (u: any) => {
  const url = String(u)
  hits.push(url)
  const m = url.match(/conversations\/([\w-]+)$/)
  if (m) return details[m[1]] ? r(details[m[1]]) : new Response("{}", { status: 404 })
  if (url.includes("/convai/conversations?")) return r({ conversations })
  return new Response("nope", { status: 404 })
}) as any

const { default: handler } = await import("../netlify/functions/push.mts")
const req = (method: string, body?: unknown, pw = "secret") =>
  handler(new Request("http://x/api/push", { method, headers: { "x-dashboard-password": pw }, body: body ? JSON.stringify(body) : undefined }))

const sub = (n: number) => ({ endpoint: `https://web.push.apple.com/QK${n}abcdefghijklmnop`, keys: { p256dh: "B" + "x".repeat(86), auth: "a".repeat(22) } })
let ok = 0
const test = async (name: string, fn: () => Promise<void>) => { await fn(); ok++; console.log("✓", name) }

await test("no subscriber: no API call", async () => {
  const n = await lib.notifyEndedCalls()
  assert.equal(n.sent, 0)
  assert.equal(hits.length, 0)
})

await test("wrong password → 401", async () => {
  assert.equal((await req("GET", undefined, "nope")).status, 401)
})

await test("public key returned", async () => {
  assert.deepEqual(await (await req("GET")).json(), { publicKey: "pub" })
})

await test("invalid subscription refused (unknown host, missing keys)", async () => {
  assert.equal((await req("POST", { subscription: { ...sub(1), endpoint: "https://evil.example.com/x" } })).status, 400)
  assert.equal((await req("POST", { subscription: { endpoint: sub(1).endpoint } })).status, 400)
  assert.equal([...mem.keys()].filter((k) => k.startsWith("sub/")).length, 0)
})

await test("subscription + confirmation notification", async () => {
  const res = await req("POST", { subscription: sub(1), confirm: true })
  assert.equal(res.status, 200)
  assert.equal(sends.length, 1)
  assert.match(sends[0].notif.title, /Notifications on/)
  assert.ok(mem.get("state").since >= now() - 2)
  // Resync (without "confirm"): no notification
  await req("POST", { subscription: sub(1) })
  assert.equal(sends.length, 1)
  sends.length = 0
})

await test("calls ended before the subscription: ignored", async () => {
  conversations = [{ conversation_id: "old", status: "done", start_time_unix_secs: now() - 3600, call_duration_secs: 40 }]
  details.old = { status: "done", analysis: { call_successful: "success" } }
  const n = await lib.notifyEndedCalls()
  assert.equal(n.sent, 0)
})

await test("call nobody picked up (left initiated): notified as no answer", async () => {
  const t = now()
  mem.set("state", { ...mem.get("state"), since: t - 7200 })
  conversations = [{ conversation_id: "na", status: "initiated", start_time_unix_secs: t - 1200, call_duration_secs: 0 }]
  details.na = { status: "initiated", metadata: { phone_call: { call_sid: "CA9" } }, conversation_initiation_client_data: { dynamic_variables: { mission: "GOAL: x", tag: "Doctor" } } }
  assert.deepEqual((await lib.notifyEndedCalls()).calls, ["na"])
  assert.equal(sends[0].notif.title, "❌ Doctor · No answer")
  sends.length = 0
})

await test("success, failure, running: right messages, no duplicate", async () => {
  const t = now()
  mem.set("state", { ...mem.get("state"), since: t - 120 }) // subscribed 2 min ago
  conversations = [
    { conversation_id: "ok1", status: "done", start_time_unix_secs: t - 30, call_duration_secs: 45, call_successful: "success" },
    { conversation_id: "ko1", status: "done", start_time_unix_secs: t - 20, call_duration_secs: 0 },
    { conversation_id: "run", status: "in-progress", start_time_unix_secs: t - 10 },
    { conversation_id: "ana", status: "done", start_time_unix_secs: t - 60, call_duration_secs: 70 },
  ]
  details.ok1 = {
    status: "done",
    metadata: { phone_call: { call_sid: "CA1", call_result: "answered" } },
    conversation_initiation_client_data: { dynamic_variables: { mission: "GOAL: book a table\nfor two\nQUESTIONS:\n1. …", tag: "Restaurant" } },
    analysis: { call_successful: "success", data_collection_results: { aitem_1: { value: "table at 8 pm · terrace", json_schema: { description: "Call result in one line" } } } },
  }
  details.ko1 = {
    status: "done",
    metadata: { phone_call: { call_sid: "CA2", call_result: "no_answer" } },
    conversation_initiation_client_data: { dynamic_variables: { mission: "OBJECTIF : horaires", tag: "Doctor" } },
    analysis: {},
  }
  details.ana = { status: "processing" } // analysis not finished: retried later
  const n = await lib.notifyEndedCalls()
  assert.deepEqual(n.calls, ["ok1", "ko1"])
  assert.equal(sends[0].notif.title, "✅ Restaurant · table at 8 pm · terrace")
  assert.equal(sends[0].notif.body, "book a table for two")
  assert.equal(sends[0].notif.url, "/#log")
  assert.equal(sends[1].notif.title, "❌ Doctor · No answer")
  assert.equal(sends[1].notif.body, "horaires") // French template still read

  // Second run: nothing new
  sends.length = 0
  assert.equal((await lib.notifyEndedCalls()).sent, 0)

  // Analysis ends: notified once, in the chosen language
  env.LANGUAGE = "fr"
  details.ana = { status: "done", metadata: { phone_call: { call_sid: "CA3", call_result: "voicemail" } }, analysis: {} }
  assert.deepEqual((await lib.notifyEndedCalls()).calls, ["ana"])
  delete env.LANGUAGE
  assert.equal(sends[0].notif.title, "❌ Répondeur")
  assert.equal(sends[0].notif.body, "Appel terminé")
  sends.length = 0
  assert.equal((await lib.notifyEndedCalls()).sent, 0)
})

await test("two devices; expired subscription deleted", async () => {
  await req("POST", { subscription: sub(2) })
  expired = sub(1).endpoint
  const t = now()
  conversations = [{ conversation_id: "f1", status: "failed", start_time_unix_secs: t, call_duration_secs: 0 }]
  details.f1 = { status: "failed", metadata: {}, analysis: {} }
  const n = await lib.notifyEndedCalls()
  assert.equal(n.sent, 1)
  assert.equal(sends[0].endpoint, sub(2).endpoint)
  assert.equal(sends[0].notif.title, "❌ Failed")
  assert.equal([...mem.keys()].filter((k) => k.startsWith("sub/")).length, 1)
})

await test("unsubscribe", async () => {
  assert.equal((await req("DELETE", { endpoint: sub(2).endpoint })).status, 200)
  assert.equal([...mem.keys()].filter((k) => k.startsWith("sub/")).length, 0)
})

console.log(`\n${ok} tests passed`)
