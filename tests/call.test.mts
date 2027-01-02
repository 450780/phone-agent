// Tests of /api/call and scheduled calls, with simulated fetch and storage (no real call).
// Phone numbers are fictitious numbers reserved by Arcep (01 99 00 …, 06 39 98 …).
import assert from "node:assert/strict"

const env = Object.assign(process.env, { DASHBOARD_PASSWORD: "secret", ELEVENLABS_CALL_KEY: "k", ELEVENLABS_AGENT_ID: "agent_test", ELEVENLABS_PHONE_ID: "phnum_test" })

const lib = await import("../server/lib/calls.mts")
const mem = new Map<string, any>()
const memStore = () => ({
  get: async (k: string) => (mem.has(k) ? structuredClone(mem.get(k)) : null),
  setJSON: async (k: string, v: unknown) => { mem.set(k, structuredClone(v)) },
  delete: async (k: string) => { mem.delete(k) },
  list: async (o?: { prefix?: string }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(o?.prefix ?? "")).map((key) => ({ key })) }),
})
lib._setStoreFactory(memStore)

const sent: any[] = []
let fail: boolean | number | "timeout" = false
let conversation: any = null // answer of GET /convai/conversations/<id> (hang up test)
let twilioAnswer: () => Response = () => new Response("{}")
const hungUp: { url: string; init: any }[] = []
globalThis.fetch = (async (u: any, init?: RequestInit) => {
  if (conversation && /\/convai\/conversations\/\w+$/.test(String(u))) return new Response(JSON.stringify(conversation))
  if (String(u).startsWith("https://api.twilio.com/")) { hungUp.push({ url: String(u), init }); return twilioAnswer() }
  assert.equal(String(u), "https://api.elevenlabs.io/v1/convai/twilio/outbound-call")
  sent.push({ headers: init?.headers, body: JSON.parse(String(init?.body)) })
  if (fail === "timeout") throw new Error("timeout")
  if (typeof fail === "number") return new Response("{}", { status: fail })
  if (fail) return new Response(JSON.stringify({ detail: "Outbound terms not accepted" }), { status: 403 })
  return new Response(JSON.stringify({ success: true, conversation_id: "conv_1", callSid: "CA1" }), { status: 200 })
}) as any

const { default: handler } = await import("../server/api/call.mts")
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
  await req("POST", { to: "0199001234", mission, tag: "Médecin" })
  assert.equal(vars(sent[n]).tag, "Médecin")
})

await test("ElevenLabs error → readable message", async () => {
  fail = true
  const r = await req("POST", { to: "0199001234", mission })
  fail = false
  assert.equal(r.status, 502)
  assert.match((await r.json()).error, /Outbound terms not accepted/)
})

await test("no daily limit: 30 calls the same day all placed", async () => {
  const n = sent.length
  for (let i = 0; i < 30; i++) assert.equal((await req("POST", { to: "0199001234", mission })).status, 200)
  assert.equal(sent.length, n + 30)
  assert.equal([...mem.keys()].some((k) => k.startsWith("counter/")), false)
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
  const r = await lib.placeDueCalls(new Date(Date.now() + 3660e3))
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
  const later = new Date(Date.now() + 3660e3)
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
  const r = await lib.placeDueCalls(new Date(Date.now() + 3660e3))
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

await test("voicemail on a scheduled call → rescheduled the next day, attempt +1, up to the safety limit", async () => {
  for (const k of [...mem.keys()]) if (k.startsWith("tracking/")) mem.delete(k)
  sent.length = 0
  const at = new Date(Date.now() + 3600e3)
  const p = (await (await req("POST", { to: "0639981234", mission, at: at.toISOString(), tag: "Doctor", until: new Date(at.getTime() + 14 * 86400e3).toISOString().slice(0, 10) })).json()).scheduled
  await lib.placeDueCalls(new Date(at.getTime() + 60e3))
  assert.ok(mem.has("tracking/conv_1"))
  const { callRunning } = await import("../server/lib/fields.mts")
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
  // 20th call on voicemail: no more rescheduling
  mem.set("tracking/conv_x", { ...p, attempt: lib.MAX_CALLS, launchedAt: now.toISOString() })
  d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  assert.deepEqual(await lib.handleRetries(async () => d, vm, running, now), [])
  assert.equal(mem.has("tracking/conv_x"), false)
})

await test("nobody picks up (left \"initiated\" by ElevenLabs): ends as no answer, tracking stopped", async () => {
  const { callRunning, callState } = await import("../server/lib/fields.mts")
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
  const { callRunning, isRetryable } = await import("../server/lib/fields.mts")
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
  const { isVoicemail, resultFailure } = await import("../server/lib/fields.mts")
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
  const push = await import("../server/lib/push.mts"), { entryOf } = await import("../server/lib/log.mts")
  const callStatus = (c: any, d: any) => push.callStatus(entryOf(c, d))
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
  for (const k of [...mem.keys()]) if (k.startsWith("scheduled/") || k.startsWith("tracking/")) mem.delete(k)
  at = new Date(at.getTime() + 86400e3) // Thursday
  const p = (await (await req("POST", { to: "0199009876", mission, at: at.toISOString(), days: "1245", until: new Date(at.getTime() + 7 * 86400e3).toISOString().slice(0, 10) })).json()).scheduled
  assert.equal(p.days, "1245")
  await lib.placeDueCalls(new Date(at.getTime() + 60e3))
  assert.equal(vars(sent.at(-1)).days, "1245")
  const d = { status: "done", metadata: { phone_call: { call_result: "voicemail" } } }
  const rs = await lib.handleRetries(async () => d, () => true, () => false, new Date(at.getTime() + 5 * 60e3))
  assert.equal(lib.localWeekday(new Date(rs[0].at)), 5) // Thursday → Friday
  const l = (await (await req("GET")).json()).scheduled
  assert.equal(l[0].days, "1245")
})

await test("end date: validated, stored, kept by each rescheduled call, nothing after it", async () => {
  const thursday = new Date("2026-12-03T13:00:00Z")
  assert.equal(lib.normalizeUntil(undefined, thursday), "2026-12-03")
  assert.equal(lib.normalizeUntil("2026-12-10", thursday), "2026-12-10")
  for (const bad of ["2026-12-02", "2027-02-01", "2026-13-40", "soon", 7]) assert.equal(lib.normalizeUntil(bad, thursday), false, String(bad))
  assert.equal(lib.normalizeUntil("", new Date("2026-12-03T23:30:00Z")), "2026-12-04") // local day
  const clear = () => { for (const k of [...mem.keys()]) if (/^(scheduled|tracking|failed)\//.test(k)) mem.delete(k) }
  clear()
  const body = { to: "0199009876", mission, at: new Date(Date.now() + 3600e3).toISOString() }
  assert.equal((await req("POST", { ...body, until: "2020-01-01" })).status, 400)
  const day = new Date(body.at).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" })
  const one = (await (await req("POST", body)).json()).scheduled
  assert.equal(one.until, day) // absent: the day of the call only
  // Places every call of a mission that nobody answers; returns their local times
  const runAll = async (extra: object) => {
    clear()
    mem.set(`scheduled/${one.id}`, { ...one, at: thursday.toISOString(), ...extra })
    const times: string[] = []
    for (let p; (p = (await lib.listScheduled())[0]); ) {
      times.push(new Date(p.at).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }).slice(0, 16))
      assert.equal(p.attempt ?? 1, times.length)
      const now = new Date(new Date(p.at).getTime() + 120e3)
      await lib.placeDueCalls(now)
      await lib.handleRetries(async () => ({ status: "done" }), () => true, () => false, new Date(now.getTime() + 600e3))
    }
    return times
  }
  assert.deepEqual(await runAll({ until: "2026-12-03" }), ["03/12/2026 14:00"])
  assert.deepEqual(await runAll({ until: "2026-12-03", perDay: 2 }), ["03/12/2026 14:00", "03/12/2026 15:00"])
  assert.deepEqual(await runAll({ until: "2026-12-07", days: "12345" }), ["03/12/2026 14:00", "04/12/2026 14:00", "07/12/2026 14:00"])
  assert.equal((await runAll({ until: "2026-12-16", perDay: 4 })).length, lib.MAX_CALLS) // safety limit
  // Scheduled before end dates existed: number of attempts, 10 by default, none if retry is off
  assert.equal((await runAll({ until: undefined })).length, 10)
  assert.equal((await runAll({ until: undefined, attempts: 3 })).length, 3)
  assert.equal((await runAll({ until: undefined, retry: false })).length, 1)
  clear()
})

await test("several calls per day: one hour apart, then the next open day at the first time", async () => {
  assert.equal(lib.normalizePerDay(undefined), null)
  assert.equal(lib.normalizePerDay(1), null)
  assert.equal(lib.normalizePerDay("4"), 4)
  assert.equal(lib.normalizePerDay(5), false)
  assert.equal(lib.normalizePerDay(0), false)
  const h = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })
  const min = (d: Date, n: number) => new Date(d.getTime() + n * 60e3)
  // Friday 14:00, 4 per day, closed at the weekend: 15:00, 16:00, 17:00, then Monday 14:00
  const o: { days: string; perDay: number; slot?: number } = { days: "12345", perDay: 4 }
  let at = new Date("2026-12-04T13:00:00Z")
  const seen: string[] = []
  for (let i = 0; i < 5; i++) {
    const r = lib.nextTry(at, min(at, 10), o)
    seen.push(h(r.at)); at = r.at; o.slot = r.slot
  }
  assert.deepEqual(seen, ["04/12/2026 15:00:00", "04/12/2026 16:00:00", "04/12/2026 17:00:00", "07/12/2026 14:00:00", "07/12/2026 15:00:00"])
  // Handled late: slots already gone or too close are skipped; never past midnight
  const t0 = new Date("2026-12-03T13:00:00Z")
  assert.deepEqual(lib.nextTry(t0, min(t0, 45), { perDay: 3 }), { at: min(t0, 120), slot: 3 })
  assert.equal(h(lib.nextTry(t0, min(t0, 300), { perDay: 3 }).at), "04/12/2026 14:00:00")
  assert.equal(h(lib.nextTry(new Date("2026-12-03T22:30:00Z"), new Date("2026-12-03T22:40:00Z"), { perDay: 4 }).at), "04/12/2026 23:30:00")
  // Default: next day, as before
  assert.equal(h(lib.nextTry(t0, min(t0, 10)).at), "04/12/2026 14:00:00")

  // Through the API: validated, stored, kept by each rescheduled call, max attempts respected, stops once answered
  const clear = () => { for (const k of [...mem.keys()]) if (/^(scheduled|tracking)\//.test(k)) mem.delete(k) }
  clear()
  const body = { to: "0199009876", mission, at: new Date(Date.now() + 3600e3).toISOString() }
  assert.equal((await req("POST", { ...body, perDay: 9 })).status, 400)
  const one = (await (await req("POST", { ...body, perDay: 1 })).json()).scheduled
  assert.equal("perDay" in one, false)
  const four = (await (await req("POST", { ...body, perDay: 4 })).json()).scheduled
  assert.equal(four.perDay, 4)
  clear()
  const vm = { status: "done" }
  const step = async (retryable: boolean) => {
    const p = (await lib.listScheduled())[0], now = min(new Date(p.at), 2)
    await lib.placeDueCalls(now)
    return lib.handleRetries(async () => vm, () => retryable, () => false, min(now, 10))
  }
  mem.set(`scheduled/${four.id}`, { ...four, at: t0.toISOString(), until: undefined, attempts: 5 })
  const times: string[] = []
  for (let i = 0; i < 5; i++) {
    for (const r of await step(true)) times.push(`#${r.attempt} ${h(new Date(r.at))}`)
  }
  assert.deepEqual(times, ["#2 03/12/2026 15:00:00", "#3 03/12/2026 16:00:00", "#4 03/12/2026 17:00:00", "#5 04/12/2026 14:00:00"])
  assert.deepEqual(await lib.listScheduled(), []) // 5 attempts reached
  clear()
  mem.set(`scheduled/${four.id}`, { ...four, at: t0.toISOString() })
  assert.deepEqual(await step(false), []) // answered: no other call that day
  assert.deepEqual(await lib.listScheduled(), [])
  clear()
})

await test("cut off before any exchange: rescheduled; after a real exchange: never", async () => {
  const { isRetryable } = await import("../server/lib/fields.mts")
  const d = (result: string | null, transcript?: any[], status = "done") => ({
    status, transcript, metadata: { phone_call: { call_result: "answered" } },
    analysis: { data_collection_results: result === null ? {} : { resultat: { value: result } } },
  })
  const spoke = [{ role: "user", message: "Allô ?" }, { role: "agent", message: "Bonjour" }]
  for (const r of ["appel interrompu", "La personne a raccroché", "appel coupé", "call dropped"]) assert.equal(isRetryable(d(r, spoke)), true, r)
  assert.equal(isRetryable(d(null, [])), true) // picked up, hung up at once
  assert.equal(isRetryable(d(null, [{ role: "agent", message: "Bonjour" }, { role: "user", message: "..." }])), true)
  for (const r of [
    "rdv mardi 10 h", "appel interrompu · rdv mardi 10 h", "raccroché · Questions for the user : date de naissance ?",
    "a refusé et raccroché", "rappeler lundi, appel interrompu", "faux numéro, a raccroché", "numéro non attribué", "échec",
  ]) assert.equal(isRetryable(d(r, spoke)), false, r)
  assert.equal(isRetryable(d(null, spoke)), false) // spoke, no result: in doubt, not called again
  assert.equal(isRetryable(d(null)), false)
  assert.equal(isRetryable(d(null, [], "failed")), false)
})

await test("call that cannot be placed: postponed, within the number of attempts", async () => {
  const h = (d: string) => new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })
  const clear = () => { for (const k of [...mem.keys()]) if (/^(scheduled|tracking|failed)\//.test(k)) mem.delete(k) }
  const at = "2026-12-03T13:00:00.000Z", now = new Date("2026-12-03T13:02:00Z") // Thursday 14:00
  const base = { id: "00000000-0000-4000-8000-000000000001", to: "+33199001234", mission, at, createdAt: at, perDay: 4, tag: "Doctor" }
  const run = async (extra: object, f: typeof fail) => {
    clear(); mem.set(`scheduled/${base.id}`, { ...base, ...extra })
    fail = f
    const r = await lib.placeDueCalls(now)
    fail = false
    return { r, s: (await lib.listScheduled())[0], ko: (await lib.listFailed())[0] }
  }
  // Not responding, overloaded: next slot
  for (const f of ["timeout", 503, 429] as const) {
    const { s, ko } = await run({}, f)
    assert.equal(h(s.at), "03/12/2026 15:00:00")
    assert.deepEqual([s.attempt, s.slot, s.perDay, s.tag, ko], [2, 2, 4, "Doctor", undefined])
    assert.ok(s.postponed)
    assert.equal(!!s.unsure, f !== 429)
  }
  // Last attempt, retry off, or error to fix by hand: failed, as before
  for (const [extra, f] of [[{ attempt: 10 }, 503], [{ attempt: 3, attempts: 3 }, 503], [{ retry: false }, 503], [{ until: "2026-12-03", perDay: 1 }, 503], [{}, true]] as const) {
    const { s, ko } = await run(extra, f)
    assert.equal(s, undefined)
    assert.equal(ko.id, base.id)
  }
  // Placed anyway despite the missing response: found, tracked as the real call, no second call
  const conv = (o: { number?: string; mission?: string; start?: number } = {}) => ({
    status: "done", metadata: { start_time_unix_secs: o.start ?? now.getTime() / 1000 + 3, phone_call: { external_number: o.number ?? base.to } },
    conversation_initiation_client_data: { dynamic_variables: { mission: o.mission ?? mission } },
  })
  await run({}, "timeout")
  for (const o of [{ number: "+33199005678" }, { mission: "other" }, { start: now.getTime() / 1000 - 3600 }])
    assert.deepEqual(await lib.adoptUnsureCalls(new Map([["conv_z", conv(o)]])), [])
  assert.deepEqual(await lib.adoptUnsureCalls(new Map([["conv_z", conv()]])), ["conv_z"])
  assert.deepEqual(await lib.listScheduled(), [])
  const tr = mem.get("tracking/conv_z")
  assert.deepEqual([tr.at, tr.attempt, tr.slot, tr.perDay, "postponed" in tr], [at, 1, 1, 4, false])
  assert.deepEqual(await lib.handleRetries(async () => conv(), () => false, () => false, now), [])
  assert.equal(mem.has("tracking/conv_z"), false)
  clear()
})

await test("date and time of the call sent to the agent, local, in the chosen language", async () => {
  const d = new Date("2026-12-03T23:30:00Z") // already Friday in Paris
  assert.match(lib.localNow(d), /^Friday,? 4 December 2026 at 00:30$/)
  env.LANGUAGE = "fr"
  assert.match(lib.localNow(d), /^vendredi 4 décembre 2026 à 00:30$/)
  delete env.LANGUAGE
  sent.length = 0
  await req("POST", { to: "0199001234", mission })
  assert.match(vars(sent[0]).now, /20\d\d at \d\d:\d\d$/)
})

await test("immediate call without a confirmation: flagged as perhaps placed; refused call: not", async () => {
  for (const [f, unsure] of [["timeout", true], [503, true], [429, undefined], [true, undefined]] as const) {
    fail = f
    const r = await req("POST", { to: "0199001234", mission })
    fail = false
    assert.equal(r.status, 502)
    const d = await r.json()
    assert.equal(d.unsure, unsure, String(f))
    assert.equal(/may have been placed/.test(d.error), !!unsure)
  }
})

await test("immediate call: retried only if asked, like a scheduled call", async () => {
  const clear = () => { for (const k of [...mem.keys()]) if (/^(scheduled|tracking|failed)\//.test(k)) mem.delete(k) }
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" })
  const until = new Date(Date.parse(today) + 7 * 86400e3).toISOString().slice(0, 10)
  const body = { to: "0199001234", mission, tag: "Doctor" }
  clear()
  assert.equal("retry" in await (await req("POST", body)).json(), false)
  assert.equal(mem.has("tracking/conv_1"), false) // not asked: never called again
  sent.length = 0
  for (const bad of [{ until: "2020-01-01" }, { until, days: "9" }, { until, perDay: 9 }]) assert.equal((await req("POST", { ...body, ...bad })).status, 400)
  assert.equal(sent.length, 0)
  const r = await (await req("POST", { ...body, until, perDay: 2, days: "12345" })).json()
  assert.equal(r.retry, true)
  assert.equal(vars(sent[0]).days, "12345")
  const tr = mem.get("tracking/conv_1")
  assert.deepEqual([tr.to, tr.mission, tr.tag, tr.until, tr.perDay, tr.days], ["+33199001234", mission, "Doctor", until, 2, "12345"])
  const [x] = await lib.handleRetries(async () => ({ status: "done" }), () => true, () => false, new Date(Date.now() + 5 * 60e3))
  assert.equal(x.attempt, 2)
  const [p] = await lib.listScheduled()
  assert.deepEqual([p.to, p.tag, p.until, p.perDay, p.attempt], ["+33199001234", "Doctor", until, 2, 2])
  clear()
  // Storage down once the call is placed: not shown as a failed call
  lib._setStoreFactory(() => ({ get: async () => null, setJSON: async () => { throw new Error("File unavailable") }, delete: async () => {}, list: async () => ({ blobs: [] }) }))
  const s = await req("POST", { ...body, until })
  lib._setStoreFactory(memStore)
  assert.equal(s.status, 200)
  assert.equal((await s.json()).retry, false)
})

await test("hang up: line closed at Twilio, no retry afterwards", async () => {
  const clear = () => { for (const k of [...mem.keys()]) if (/^(scheduled|tracking|failed)\//.test(k)) mem.delete(k) }
  Object.assign(env, { ELEVENLABS_API_KEY: "r", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t" })
  const secs = Math.floor(Date.now() / 1000)
  const live = (o: any = {}) => ({ status: "in-progress", metadata: { start_time_unix_secs: secs, phone_call: { call_sid: "CA9", external_number: "+33199001234" } }, conversation_initiation_client_data: { dynamic_variables: { mission } }, ...o })
  const hang = (id = "conv_h") => req("DELETE", undefined, `?running=${id}`)
  const track = () => { clear(); mem.set("tracking/conv_h", { to: "+33199001234", mission, at: new Date().toISOString(), launchedAt: new Date().toISOString() }) }
  track()
  conversation = live()
  assert.equal((await req("DELETE", undefined, "?running=conv_h", "nope")).status, 401)
  assert.equal((await hang("bad%20id")).status, 400)
  assert.equal(hungUp.length, 0)
  // Twilio error: shown, and the retry is kept since the call goes on
  twilioAnswer = () => new Response(JSON.stringify({ code: 20003, message: "Authenticate" }), { status: 401 })
  let r = await hang()
  assert.equal(r.status, 502)
  assert.match((await r.json()).error, /Twilio: Authenticate/)
  assert.equal(mem.has("tracking/conv_h"), true)
  // Hung up; ended by itself at the same moment: fine too
  for (const a of [() => new Response("{}"), () => new Response(JSON.stringify({ code: 21220 }), { status: 400 })]) {
    track(); hungUp.length = 0; twilioAnswer = a
    assert.equal((await hang()).status, 200)
    assert.equal(hungUp[0].url, "https://api.twilio.com/2010-04-01/Accounts/AC1/Calls/CA9.json")
    assert.equal(hungUp[0].init.method, "POST")
    assert.equal(hungUp[0].init.body, "Status=completed")
    assert.equal(mem.has("tracking/conv_h"), false)
  }
  // Scheduled call postponed after a missing response, but placed anyway: hanging it up also drops the postponed one
  clear()
  mem.set("scheduled/u", { id: "u", to: "+33199001234", mission, at: new Date(Date.now() + 3600e3).toISOString(), postponed: "x", unsure: { at: new Date().toISOString(), attempt: 1, slot: 1, launchedAt: new Date().toISOString() } })
  assert.equal((await hang()).status, 200)
  assert.equal([...mem.keys()].some((k) => /^(scheduled|tracking)\//.test(k)), false)
  // Already ended, analysis under way, or line not open yet: nothing sent to Twilio
  hungUp.length = 0
  for (const c of [live({ status: "done" }), live({ status: "processing" }), live({ status: "initiated", metadata: { start_time_unix_secs: secs } })]) {
    conversation = c
    assert.equal((await hang()).status, 409)
  }
  assert.equal(hungUp.length, 0)
  conversation = null
})

console.log(`\n${ok} tests passed`)
