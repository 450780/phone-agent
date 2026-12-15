// Tests of /api/call and scheduled calls, with simulated fetch and storage (no real call).
// Phone numbers are fictitious numbers reserved by Arcep (01 99 00 …, 06 39 98 …).
import assert from "node:assert/strict"

const env: Record<string, string> = { DASHBOARD_PASSWORD: "secret", ELEVENLABS_CALL_KEY: "k", MAX_CALLS_PER_DAY: "3", ELEVENLABS_AGENT_ID: "agent_test", ELEVENLABS_PHONE_ID: "phnum_test" }
;(globalThis as any).Netlify = { env: { get: (k: string) => env[k] } }

const lib = await import("../netlify/lib/calls.mts")
const mem = new Map<string, any>()
const versions = new Map<string, number>() // simulated ETags (conditional writes)
let version = 0
const etag = (k: string) => `${versions.get(k) ?? 0}:${JSON.stringify(mem.get(k))}`
lib._setStoreFactory(() => ({
  get: async (k: string) => (mem.has(k) ? structuredClone(mem.get(k)) : null),
  getWithMetadata: async (k: string) => (mem.has(k) ? { data: structuredClone(mem.get(k)), etag: etag(k) } : null),
  setJSON: async (k: string, v: unknown, o?: { onlyIfMatch?: string; onlyIfNew?: boolean }) => {
    if (o?.onlyIfNew && mem.has(k)) return { modified: false }
    if (o?.onlyIfMatch && (!mem.has(k) || etag(k) !== o.onlyIfMatch)) return { modified: false }
    mem.set(k, structuredClone(v)); versions.set(k, ++version)
    return { modified: true }
  },
  delete: async (k: string) => { mem.delete(k) },
  list: async (o?: { prefix?: string }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(o?.prefix ?? "")).map((key) => ({ key })) }),
}))

const sent: any[] = []
let fail = false
globalThis.fetch = (async (u: any, init?: RequestInit) => {
  assert.equal(String(u), "https://api.elevenlabs.io/v1/convai/twilio/outbound-call")
  sent.push({ headers: init?.headers, body: JSON.parse(String(init?.body)) })
  if (fail) return new Response(JSON.stringify({ detail: "Outbound terms not accepted" }), { status: 403 })
  return new Response(JSON.stringify({ success: true, conversation_id: "conv_1", callSid: "CA1" }), { status: 200 })
}) as any

const { default: handler } = await import("../netlify/functions/call.mts")
const req = (method: string, body?: unknown, qs = "", pw = "secret") =>
  handler(new Request("http://x/api/call" + qs, { method, headers: { "x-dashboard-password": pw }, body: body ? JSON.stringify(body) : undefined }))
const mission = "GOAL: ask for the opening hours."
const vars = (s: any) => s.body.conversation_initiation_client_data.dynamic_variables
let ok = 0
const test = async (name: string, fn: () => Promise<void>) => { await fn(); ok++; console.log("✓", name) }

await test("numbers normalized", async () => {
  assert.equal(lib.normalizeNumber("01 99 00 12 34"), "+33199001234")
  assert.equal(lib.normalizeNumber("06.39.98.12.34"), "+33639981234")
  assert.equal(lib.normalizeNumber("+33 6 39 98 56 78"), "+33639985678")
  assert.equal(lib.normalizeNumber("0033639985678"), "+33639985678")
  assert.equal(lib.normalizeNumber("+44 20 7946 0000"), null)
  assert.equal(lib.normalizeNumber("123"), null)
})

await test("wrong password → 401, no call", async () => {
  assert.equal((await req("POST", { to: "0199001234", mission }, "", "nope")).status, 401)
  assert.equal(sent.length, 0)
})

await test("invalid input refused", async () => {
  assert.equal((await req("POST", { to: "123", mission })).status, 400)
  assert.equal((await req("POST", { to: "0199001234", mission: "short" })).status, 400)
  assert.equal((await req("POST", { to: "0199001234", mission, at: new Date(Date.now() + 1000).toISOString() })).status, 400)
  assert.equal(sent.length, 0)
})

await test("immediate call: agent, number and mission sent", async () => {
  const d = await (await req("POST", { to: "01 99 00 12 34", mission })).json()
  assert.equal(d.ok, true)
  assert.equal(d.conversationId, "conv_1")
  const b = sent[0].body
  assert.equal(b.agent_id, "agent_test")
  assert.equal(b.agent_phone_number_id, "phnum_test")
  assert.equal(b.to_number, "+33199001234")
  assert.equal(vars(sent[0]).mission, mission)
  assert.equal(sent[0].headers["xi-api-key"], "k")
})

await test("tag: sent when chosen, refused when invalid", async () => {
  assert.equal("tag" in vars(sent[0]), false)
  assert.equal((await req("POST", { to: "0199001234", mission, tag: "<b>x</b>" })).status, 400)
  const n = sent.length
  const counters = [...mem.entries()].filter(([k]) => k.startsWith("counter/"))
  await req("POST", { to: "0199001234", mission, tag: "Médecin" })
  assert.equal(vars(sent[n]).tag, "Médecin")
  for (const [k, v] of counters) mem.set(k, v) // limit unchanged for the next test
})

await test("ElevenLabs error → readable message", async () => {
  fail = true
  const r = await req("POST", { to: "0199001234", mission })
  fail = false
  assert.equal(r.status, 502)
  assert.match((await r.json()).error, /Outbound terms not accepted/)
})

await test("daily limit", async () => {
  const r = await req("POST", { to: "0199001234", mission }) // 3rd call of the day: still allowed
  assert.equal(r.status, 200)
  const r2 = await req("POST", { to: "0199001234", mission })
  assert.equal(r2.status, 502)
  assert.match((await r2.json()).error, /Limit of 3 calls/)
  for (const k of [...mem.keys()]) if (k.startsWith("counter/")) mem.delete(k)
})

await test("missing key or agent → readable error", async () => {
  delete env.ELEVENLABS_CALL_KEY
  let r = await req("POST", { to: "0199001234", mission })
  env.ELEVENLABS_CALL_KEY = "k"
  assert.match((await r.json()).error, /ELEVENLABS_CALL_KEY/)
  delete env.ELEVENLABS_AGENT_ID
  r = await req("POST", { to: "0199001234", mission })
  env.ELEVENLABS_AGENT_ID = "agent_test"
  assert.match((await r.json()).error, /ELEVENLABS_AGENT_ID is not set/)
})

await test("schedule, list, due time, cancel", async () => {
  sent.length = 0
  const at = new Date(Date.now() + 3600e3).toISOString()
  const p = (await (await req("POST", { to: "0639981234", mission, at, tag: "Family" })).json()).scheduled
  assert.equal(p.tag, "Family")
  assert.equal(sent.length, 0) // nothing placed right away
  const p2 = (await (await req("POST", { to: "0639985678", mission, at })).json()).scheduled
  let l = await (await req("GET")).json()
  assert.equal(l.scheduled.length, 2)
  // Cancel the second one
  await req("DELETE", undefined, `?id=${p2.id}`)
  l = await (await req("GET")).json()
  assert.deepEqual(l.scheduled.map((x: any) => x.id), [p.id])
  // Not time yet
  assert.deepEqual(await lib.placeDueCalls(new Date()), [])
  // Time has come: placed once
  const r = await lib.placeDueCalls(new Date(Date.now() + 2 * 3600e3))
  assert.deepEqual(r, [{ id: p.id, ok: true }])
  assert.equal(sent.length, 1)
  assert.equal(sent[0].body.to_number, "+33639981234")
  assert.equal(vars(sent[0]).tag, "Family")
  assert.deepEqual(await lib.placeDueCalls(new Date(Date.now() + 3 * 3600e3)), [])
  assert.equal((await (await req("GET")).json()).scheduled.length, 0)
})

await test("time budget passed: due call kept for the next run", async () => {
  const at = new Date(Date.now() + 3600e3).toISOString()
  const p = (await (await req("POST", { to: "0199001234", mission, at })).json()).scheduled
  const later = new Date(Date.now() + 2 * 3600e3)
  assert.deepEqual(await lib.placeDueCalls(later, Date.now() - 1), []) // deadline passed: nothing placed
  assert.deepEqual((await (await req("GET")).json()).scheduled.map((x: any) => x.id), [p.id]) // still scheduled
  sent.length = 0
  assert.deepEqual(await lib.placeDueCalls(later), [{ id: p.id, ok: true }]) // next run
  assert.equal(sent.length, 1)
  sent.length = 0
})

await test("failed due call → kept and clearable", async () => {
  fail = true
  const at = new Date(Date.now() + 3600e3).toISOString()
  const p = (await (await req("POST", { to: "0199001234", mission, at })).json()).scheduled
  const r = await lib.placeDueCalls(new Date(Date.now() + 2 * 3600e3))
  fail = false
  assert.equal(r[0].ok, false)
  let l = await (await req("GET")).json()
  assert.equal(l.failed.length, 1)
  await req("DELETE", undefined, `?id=${p.id}`)
  l = await (await req("GET")).json()
  assert.equal(l.failed.length, 0)
})

await test("next day at the same Paris time, daylight saving change included", async () => {
  const h = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })
  const t0 = new Date("2026-12-03T09:30:00Z") // 10:30 in Paris
  assert.equal(h(lib.nextDaySameTime(t0, t0)), "04/12/2026 10:30:00")
  const summer = new Date("2026-03-28T09:30:00Z") // Saturday 10:30, summer time starts that night
  assert.equal(h(lib.nextDaySameTime(summer, summer)), "29/03/2026 10:30:00")
  // Due call placed late: always in the future
  assert.equal(h(lib.nextDaySameTime(t0, new Date("2026-12-05T08:00:00Z"))), "05/12/2026 10:30:00")
})

await test("voicemail on a scheduled call → rescheduled the next day, attempt +1, up to 10", async () => {
  for (const k of [...mem.keys()]) if (k.startsWith("counter/") || k.startsWith("tracking/")) mem.delete(k)
  sent.length = 0
  const at = new Date(Date.now() + 3600e3)
  const p = (await (await req("POST", { to: "0639981234", mission, at: at.toISOString(), tag: "Doctor" })).json()).scheduled
  await lib.placeDueCalls(new Date(at.getTime() + 60e3))
  assert.ok(mem.has("tracking/conv_1"))
  const { callRunning } = await import("../netlify/lib/fields.mts")
  const running = (d: any, now: number) => callRunning(null, d, now)
  const vm = (d: any) => d?.metadata?.phone_call?.call_result === "voicemail"
  let d: any = { status: "in-progress" }
  const now = new Date(at.getTime() + 5 * 60e3)
  // Call not finished: nothing
  assert.deepEqual(await lib.handleRetries(async () => d, vm, running, now), [])
  assert.ok(mem.has("tracking/conv_1"))
  // Voicemail: rescheduled
  d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  const r = await lib.handleRetries(async () => d, vm, running, now)
  assert.equal(r.length, 1)
  assert.equal(r[0].attempt, 2)
  assert.equal(new Date(r[0].at).getTime() - at.getTime() >= 23 * 3600e3, true)
  assert.equal(mem.has("tracking/conv_1"), false)
  const l = (await (await req("GET")).json()).scheduled
  assert.equal(l.length, 1)
  assert.equal(l[0].attempt, 2)
  assert.equal(l[0].tag, "Doctor")
  assert.notEqual(l[0].id, p.id)
  assert.match(l[0].id, /^[0-9a-f-]{36}$/)
  // Attempt 2 placed: "attempt" variable sent
  await lib.placeDueCalls(new Date(new Date(l[0].at).getTime() + 60e3))
  assert.equal(vars(sent.at(-1)).attempt, 2)
  // Successful call: tracking ends, no rescheduling
  d = { status: "done", metadata: { phone_call: { call_result: "answered" } } }
  assert.deepEqual(await lib.handleRetries(async () => d, vm, running, now), [])
  assert.equal((await (await req("GET")).json()).scheduled.length, 0)
  // 10th attempt on voicemail: no more rescheduling
  for (const k of [...mem.keys()]) if (k.startsWith("counter/")) mem.delete(k)
  mem.set("tracking/conv_x", { ...p, attempt: 10, launchedAt: now.toISOString() })
  d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  assert.deepEqual(await lib.handleRetries(async () => d, vm, running, now), [])
  assert.equal(mem.has("tracking/conv_x"), false)
})

await test("nobody picks up (left \"initiated\" by ElevenLabs): ends as no answer, tracking stopped", async () => {
  const { callRunning, callState } = await import("../netlify/lib/fields.mts")
  const now = new Date(), s = Math.floor(now.getTime() / 1000)
  const d = (start: number, call_result?: string, status = "initiated") => ({ status, metadata: { start_time_unix_secs: start, phone_call: { call_result } } })
  assert.equal(callRunning(null, d(s - 60)), true) // still ringing
  assert.equal(callRunning(null, d(s - 60, "busy")), false) // final result of the line: no wait
  assert.equal(callRunning(null, d(s - 3600)), false)
  assert.equal(callRunning(null, d(s - 3600, undefined, "processing")), true) // analysis: unchanged
  const e = { status: "initiated", callResult: null, callSid: "CA1", durationSecs: 0, fields: {}, evaluation: null }
  assert.equal(callState({ ...e, start: s - 60 }).code, "running")
  assert.equal(callState({ ...e, start: s - 3600 }).code, "no_answer")
  assert.equal(callState({ ...e, start: s - 60, callResult: "busy" }).code, "busy")
  assert.equal(callState({ ...e, start: null }).code, "running")
  mem.set("tracking/conv_na", { to: "+33199001234", mission: "x", at: now.toISOString(), launchedAt: now.toISOString() })
  assert.deepEqual(await lib.handleRetries(async () => d(s - 3600), () => false, (x, n) => callRunning(null, x, n), now), [])
  assert.equal(mem.has("tracking/conv_na"), false)
})

await test("nobody picks up or line busy: rescheduled like a voicemail (not failed or answered)", async () => {
  const { callRunning, isRetryable } = await import("../netlify/lib/fields.mts")
  const clear = () => { for (const k of [...mem.keys()]) if (k.startsWith("scheduled/") || k.startsWith("tracking/")) mem.delete(k) }
  const now = new Date(), s = Math.floor(now.getTime() / 1000)
  const d = (call_result?: string, status = "initiated", start = s - 3600) => ({ status, metadata: { start_time_unix_secs: start, call_duration_secs: 0, phone_call: { call_result } } })
  const running = (x: any, n: number) => callRunning(null, x, n)
  const track = (extra = {}) => { clear(); mem.set("tracking/conv_nr", { to: "+33199001234", mission: "x", at: now.toISOString(), launchedAt: now.toISOString(), days: "12345", ...extra }) }
  for (const x of [d(), d("no_answer"), d("no_answer", "initiated", s - 60), d("no_answer", "failed"), d("busy"), d("busy", "initiated", s - 60), d("busy", "failed")]) {
    track()
    const r = await lib.handleRetries(async () => x, isRetryable, running, now)
    assert.equal(r.length, 1)
    assert.equal(r[0].attempt, 2)
    assert.ok(lib.localWeekday(new Date(r[0].at)) <= 5)
    assert.equal(mem.has("tracking/conv_nr"), false)
  }
  // Still ringing: tracking kept
  track()
  assert.deepEqual(await lib.handleRetries(async () => d(undefined, "initiated", s - 60), isRetryable, running, now), [])
  assert.equal(mem.has("tracking/conv_nr"), true)
  // Failed, answered; last attempt; retry off
  for (const x of [d("failed"), d("answered", "done")]) {
    track()
    assert.deepEqual(await lib.handleRetries(async () => x, isRetryable, running, now), [])
  }
  for (const e of [{ attempt: 10 }, { attempt: 3, attempts: 3 }, { retry: false }]) {
    track(e)
    assert.deepEqual(await lib.handleRetries(async () => d("no_answer"), isRetryable, running, now), [])
    assert.equal(mem.has("tracking/conv_nr"), false)
  }
  clear()
})

await test("voicemail detection (Twilio result, agent tool or result, French and English)", async () => {
  const { isVoicemail, resultFailure } = await import("../netlify/lib/fields.mts")
  assert.equal(isVoicemail({ metadata: { phone_call: { call_result: "voicemail" } } }), true)
  assert.equal(isVoicemail({ transcript: [{ role: "agent", tool_calls: [{ tool_name: "voicemail_detection" }] }] }), true)
  assert.equal(isVoicemail({ metadata: { termination_reason: "Voicemail detected" } }), true)
  assert.equal(isVoicemail({ metadata: { phone_call: { call_result: "answered" } }, transcript: [] }), false)
  const dc = (v: string, id = "resultat") => ({ analysis: { data_collection_results: { [id]: { value: v } } } })
  assert.equal(isVoicemail(dc("répondeur")), true)
  assert.equal(isVoicemail(dc("answering machine", "result")), true)
  assert.equal(isVoicemail(dc("pas encore prête · 13 janvier 2027")), false)
  assert.equal(resultFailure("répondeur"), "voicemail")
  assert.equal(resultFailure("Messagerie, pas de message laissé"), "voicemail")
  assert.equal(resultFailure("Voicemail, no message left"), "voicemail")
  assert.equal(resultFailure("pas de réponse"), "not_reached")
  assert.equal(resultFailure("pas de r ponse"), "not_reached")
  assert.equal(resultFailure("appel interrompu"), "not_reached")
  assert.equal(resultFailure("ligne occupée"), "not_reached")
  assert.equal(resultFailure("no answer"), "not_reached")
  assert.equal(resultFailure("call dropped"), "not_reached")
  assert.equal(resultFailure("pas encore prête · 13 janvier 2027"), null)
  assert.equal(resultFailure("rdv mardi 10 h · coupe et couleur"), null)
  assert.equal(resultFailure("s'occupe du dossier · rappel lundi"), null)
  assert.equal(resultFailure("table for two at 8 pm · terrace"), null)
  assert.equal(resultFailure(""), null)
  const { callStatus } = await import("../netlify/lib/push.mts")
  assert.deepEqual(callStatus({ call_successful: "success", call_duration_secs: 11 }, { ...dc("appel interrompu"), metadata: { phone_call: { call_sid: "CA1" } } }), { ok: false, code: "not_reached", label: "Not reached" })
  assert.deepEqual(callStatus({ call_successful: "success", call_duration_secs: 48 }, dc("pas encore prête · 13 janvier 2027")), { ok: true, code: "success", label: "Succeeded" })
})

await test("opening days: validated, closed day refused, retry on the next open day", async () => {
  assert.equal(lib.normalizeDays(""), null)
  assert.equal(lib.normalizeDays("7654321"), null)
  assert.equal(lib.normalizeDays("5421"), "1245")
  assert.equal(lib.normalizeDays("18"), false)
  const h = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })
  const tuesday = new Date("2026-12-01T09:30:00Z") // Tuesday 10:30; closed Wednesday, Saturday, Sunday
  assert.equal(h(lib.nextDaySameTime(tuesday, tuesday, "1245")), "03/12/2026 10:30:00")
  const friday = new Date("2026-12-04T09:30:00Z")
  assert.equal(h(lib.nextDaySameTime(friday, friday, "1245")), "07/12/2026 10:30:00")
  // Scheduling on a closed day: refused
  let at = new Date(Date.now() + 86400e3)
  while (lib.localWeekday(at) !== 3) at = new Date(at.getTime() + 86400e3)
  const r = await req("POST", { to: "0199009876", mission, at: at.toISOString(), days: "1245" })
  assert.equal(r.status, 400)
  // Open day: kept with the schedule, passed on to the call and to the retry
  for (const k of [...mem.keys()]) if (k.startsWith("counter/") || k.startsWith("scheduled/") || k.startsWith("tracking/")) mem.delete(k)
  at = new Date(at.getTime() + 86400e3) // Thursday
  const p = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString(), days: "1245" })).json()).scheduled
  assert.equal(p.days, "1245")
  await lib.placeDueCalls(new Date(at.getTime() + 60e3))
  assert.equal(vars(sent.at(-1)).days, "1245")
  const d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  const rs = await lib.handleRetries(async () => d, () => true, () => false, new Date(at.getTime() + 5 * 60e3))
  assert.equal(lib.localWeekday(new Date(rs[0].at)), 5) // Thursday → Friday
  const l = (await (await req("GET")).json()).scheduled
  assert.equal(l[0].days, "1245")
})

await test("retry off (↻ off): voicemail → nothing rescheduled", async () => {
  for (const k of [...mem.keys()]) if (k.startsWith("counter/") || k.startsWith("scheduled/") || k.startsWith("tracking/")) mem.delete(k)
  const at = new Date(Date.now() + 3600e3)
  const p = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString(), retry: false })).json()).scheduled
  assert.equal(p.retry, false)
  // By default (field absent): no "retry" stored
  const q = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString() })).json()).scheduled
  assert.equal("retry" in q, false)
  await req("DELETE", null, `?id=${q.id}`)
  await lib.placeDueCalls(new Date(at.getTime() + 60e3))
  const d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  assert.deepEqual(await lib.handleRetries(async () => d, () => true, () => false, new Date(at.getTime() + 5 * 60e3)), [])
  assert.equal((await (await req("GET")).json()).scheduled.length, 0)
  assert.equal([...mem.keys()].some((k) => k.startsWith("tracking/")), false)
})

await test("number of attempts (↻ menu): validated, stored, kept by each rescheduled call", async () => {
  assert.equal(lib.normalizeAttempts(undefined), null)
  assert.equal(lib.normalizeAttempts(3), 3)
  assert.equal(lib.normalizeAttempts("20"), 20)
  assert.equal(lib.normalizeAttempts(4), false)
  assert.equal(lib.normalizeAttempts(99), false)
  for (const k of [...mem.keys()]) if (k.startsWith("counter/") || k.startsWith("scheduled/") || k.startsWith("tracking/")) mem.delete(k)
  const at = new Date(Date.now() + 3600e3)
  // Invalid value: refused
  assert.equal((await req("POST", { to: "0199009876", mission, at: at.toISOString(), attempts: 7 })).status, 400)
  // Default value (10): not stored
  const q = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString(), attempts: 10 })).json()).scheduled
  assert.equal("attempts" in q, false)
  await req("DELETE", null, `?id=${q.id}`)
  // 3 attempts: stored, passed on to attempt 2, stops after the 3rd
  const p = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString(), attempts: 3 })).json()).scheduled
  assert.equal(p.attempts, 3)
  await lib.placeDueCalls(new Date(at.getTime() + 60e3))
  const d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  const now = new Date(at.getTime() + 5 * 60e3)
  const r = await lib.handleRetries(async () => d, () => true, () => false, now)
  assert.equal(r[0].attempt, 2)
  const l = (await (await req("GET")).json()).scheduled
  assert.equal(l[0].attempts, 3)
  mem.set("tracking/conv_a3", { ...l[0], attempt: 3, launchedAt: now.toISOString() })
  for (const k of [...mem.keys()]) if (k.startsWith("scheduled/")) mem.delete(k)
  for (const k of [...mem.keys()]) if (k.startsWith("tracking/") && k !== "tracking/conv_a3") mem.delete(k)
  assert.deepEqual(await lib.handleRetries(async () => d, () => true, () => false, now), [])
  // Attempts ignored when retry is off
  const o = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString(), retry: false, attempts: 5 })).json()).scheduled
  assert.equal(o.retry, false)
  assert.equal("attempts" in o, false)
  await req("DELETE", null, `?id=${o.id}`)
})

await test("daily limit: two calls at the same moment never both take the last slot", async () => {
  for (const k of [...mem.keys()]) if (k.startsWith("counter/")) mem.delete(k)
  assert.equal(await lib.reserveQuota(3), true)
  assert.equal(await lib.reserveQuota(3), true)
  const both = await Promise.all([lib.reserveQuota(3), lib.reserveQuota(3)])
  assert.deepEqual(both.sort(), [false, true])
  for (const k of [...mem.keys()]) if (k.startsWith("counter/")) mem.delete(k)
})

console.log(`\n${ok} tests passed`)
