// Tests of the storage and of the HTTP server, in a temporary folder (no real network call but localhost).
import assert from "node:assert/strict"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AddressInfo } from "node:net"

const DATA_DIR = await mkdtemp(join(tmpdir(), "phone-"))
Object.assign(process.env, { DATA_DIR, DASHBOARD_PASSWORD: "secret", ELEVENLABS_API_KEY: "k" })
const { fileStore } = await import("../server/lib/store.mts")
const { schedule, placeDueCalls, listPending } = await import("../server/lib/calls.mts")
const { server } = await import("../server/server.mts")
const test = async (name: string, fn: () => Promise<void>) => { await fn(); console.log("✓", name) }

await test("storage: write, read, list, delete, nothing left aside", async () => {
  const s = fileStore("demo")
  assert.equal(await s.get("state"), null)
  assert.deepEqual(await s.list({ prefix: "sub/" }), { blobs: [] })
  await s.setJSON("sub/a", { n: "é" }); await s.setJSON("sub/a", { n: 2 }); await s.setJSON("state", 1)
  assert.deepEqual(await s.get("sub/a"), { n: 2 })
  assert.deepEqual(await s.list({ prefix: "sub/" }), { blobs: [{ key: "sub/a" }] })
  assert.deepEqual(await readdir(join(DATA_DIR, "demo/sub")), ["a.json"])
  await s.delete("sub/a"); await s.delete("sub/a")
  assert.equal(await s.get("sub/a"), null)
})

await test("storage: no way out of the folder", async () => {
  const s = fileStore("demo")
  for (const key of ["../x", "a/../../x", "/etc/x", "a/b/c", ""]) await assert.rejects(async () => s.get(key), /Invalid storage key/)
})

// Any request to the outside would be a bug here
const realFetch = globalThis.fetch
const outside: string[] = []
globalThis.fetch = (async (u: any, init?: any) => {
  if (String(u).startsWith("http://127.0.0.1:")) return realFetch(u, init)
  outside.push(String(u))
  if (String(u).endsWith("/audio")) return new Response("MP3", { headers: { "content-length": "3" } })
  return new Response("{}", { status: 500 })
}) as any

await test("call missed by hours (server off): not placed, next open day or failed", async () => {
  const at = new Date("2026-12-07T10:00:00Z"), late = new Date("2026-12-07T22:00:00Z")
  await schedule("+33199001234", "GOAL: ask for the opening hours.", at, null, { until: "2026-12-07" })
  await schedule("+33199005678", "GOAL: ask for the opening hours.", at, null, { until: "2026-12-09" })
  const r = await placeDueCalls(late)
  assert.deepEqual(r.map((x) => x.ok), [false, false])
  assert.deepEqual(outside, [])
  const { scheduled, failed } = await listPending()
  assert.deepEqual(scheduled.map((p) => [p.to, p.at]), [["+33199005678", "2026-12-08T10:00:00.000Z"]])
  assert.deepEqual(failed.map((p) => p.to), ["+33199001234"])
  assert.match(failed[0].error, /server was off/)
})

await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
const ask = (path: string, init: any = {}, ip = "192.0.2.1", password = "secret") =>
  fetch(base + path, { ...init, headers: { "x-dashboard-password": password, "x-forwarded-for": ip } })

await test("server: unknown address, wrong method, wrong password", async () => {
  assert.equal((await ask("/api/nope")).status, 404)
  assert.equal((await ask("/api/constructor")).status, 404)
  assert.equal((await ask("/api/usage", { method: "POST" })).status, 405)
  assert.equal((await ask("/api/call", {}, "192.0.2.1", "nope")).status, 401)
})

await test("server: body received, scheduled call cancelled, recording passed on", async () => {
  const bad = await ask("/api/call", { method: "POST", body: JSON.stringify({ to: "123" }) })
  assert.equal(bad.status, 400)
  assert.equal(bad.headers.get("cache-control"), "no-store")
  assert.match((await bad.json()).error, /Invalid number/)
  const [p] = (await (await ask("/api/call")).json()).scheduled
  assert.equal((await ask("/api/call?id=" + p.id, { method: "DELETE" })).status, 200)
  assert.deepEqual((await (await ask("/api/call")).json()).scheduled, [])
  const mp3 = await ask("/api/audio?id=conv_1")
  assert.deepEqual([mp3.status, mp3.headers.get("content-type"), mp3.headers.get("content-length"), await mp3.text()], [200, "audio/mpeg", "3", "MP3"])
})

await test("server: 20 requests per minute and per address", async () => {
  const codes: number[] = []
  for (let i = 0; i < 45; i++) codes.push((await ask("/api/push", {}, "192.0.2.9", "nope")).status)
  assert.ok(codes.filter((c) => c === 401).length <= 40) // 40: the minute changed on the way
  assert.ok(codes.includes(429))
  assert.equal((await ask("/api/push", {}, "192.0.2.10")).status, 200)
})

server.close()
await rm(DATA_DIR, { recursive: true })
