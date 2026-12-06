// Tests of /api/audio, with a simulated fetch (no real call).
import assert from "node:assert/strict"

const env: Record<string, string> = { DASHBOARD_PASSWORD: "secret", ELEVENLABS_API_KEY: "k" }
;(globalThis as any).Netlify = { env: { get: (k: string) => env[k] } }

const hits: string[] = []
globalThis.fetch = (async (u: any) => {
  hits.push(String(u))
  if (String(u).endsWith("/c2/audio")) return new Response(new Uint8Array([7, 7, 7]), { status: 200 })
  if (String(u).endsWith("/c4/audio")) return new Response("err", { status: 500 })
  if (String(u).endsWith("/c5/audio")) return new Response(new Uint8Array([1, 2]), { status: 200, headers: { "content-length": "2" } })
  if (String(u).endsWith("/c6/audio")) return new Response(new Uint8Array([1]), { status: 200, headers: { "content-length": String(20 * 1024 * 1024) } })
  return new Response("{}", { status: 404 })
}) as any
const fn = (await import("../netlify/functions/audio.mts")).default
const get = (id: string, pw = "secret") => fn(new Request(`https://x/api/audio?id=${id}`, { headers: { "x-dashboard-password": pw } }))

let ok = 0
const test = async (name: string, f: () => Promise<void>) => { await f(); ok++; console.log("✓", name) }

await test("wrong password → 401", async () => {
  assert.equal((await get("c1", "no")).status, 401)
  assert.equal(hits.length, 0)
})
await test("invalid ID → 400", async () => {
  assert.equal((await get("../x")).status, 400)
})
await test("read live at ElevenLabs", async () => {
  const res = await get("c2")
  assert.equal(res.headers.get("content-type"), "audio/mpeg")
  assert.equal(res.headers.get("cache-control"), "private, no-store")
  assert.equal((await res.arrayBuffer()).byteLength, 3)
})
await test("no recording → 404", async () => {
  assert.equal((await get("c3")).status, 404)
})
await test("ElevenLabs error → 502", async () => {
  assert.equal((await get("c4")).status, 502)
})
await test("streamed: size passed on for the progress ring", async () => {
  const res = await get("c5")
  assert.equal(res.headers.get("content-length"), "2")
  assert.equal((await res.arrayBuffer()).byteLength, 2)
})
await test("file too large → 502", async () => {
  assert.equal((await get("c6")).status, 502)
})
console.log(`\n${ok} tests passed`)
