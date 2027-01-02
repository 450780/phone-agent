// HTTP server of the API, behind Caddy (which serves the page itself, in site/).
// systemd gives the listening socket: only Caddy can open it, there is no port.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import audio from "./api/audio.mts"
import call from "./api/call.mts"
import push from "./api/push.mts"
import usage from "./api/usage.mts"
import { json } from "./lib/http.mts"
import { t } from "./lib/i18n.mts"

// limit: requests per minute and per IP address, also a limit to password attempts
type Route = { handler: (req: Request) => Promise<Response>; methods: string[]; limit: number }
const ROUTES: Record<string, Route> = {
  "/api/audio": { handler: audio, methods: ["GET"], limit: 30 },
  "/api/call": { handler: call, methods: ["GET", "POST", "DELETE"], limit: 20 },
  "/api/push": { handler: push, methods: ["GET", "POST", "DELETE"], limit: 20 },
  "/api/usage": { handler: usage, methods: ["GET"], limit: 20 },
}

let minute = 0
const hits = new Map<string, number>()
function tooMany(key: string, limit: number): boolean {
  const now = Math.floor(Date.now() / 60_000)
  if (now !== minute) { minute = now; hits.clear() }
  const n = (hits.get(key) ?? 0) + 1
  hits.set(key, n)
  return n > limit
}

async function respond(req: IncomingMessage): Promise<Response> {
  const url = new URL("http://localhost" + req.url), method = req.method ?? "GET"
  const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : null
  if (!route) return json({ error: "Not found" }, 404)
  if (!route.methods.includes(method)) return json({ error: "Method not allowed" }, 405)
  // Written by Caddy, which ignores what the visitor sends
  if (tooMany(`${url.pathname} ${req.headers["x-forwarded-for"]}`, route.limit)) return json({ error: t("tooMany") }, 429)

  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c) // size limited by Caddy
  return route.handler(new Request(url, {
    method,
    headers: { "x-dashboard-password": String(req.headers["x-dashboard-password"] ?? "") },
    ...(chunks.length && method !== "GET" ? { body: Buffer.concat(chunks) } : {}),
  }))
}

export const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  try {
    const r = await respond(req)
    res.writeHead(r.status, Object.fromEntries(r.headers))
    if (r.body) await pipeline(Readable.fromWeb(r.body as any), res)
    else res.end()
  } catch (e: any) {
    if (e?.code === "ERR_STREAM_PREMATURE_CLOSE") return // the visitor left during a recording
    console.log("Request failed:", String(e?.message ?? e))
    if (res.headersSent) res.destroy()
    else res.writeHead(500, { "content-type": "application/json" }).end('{"error":"Internal error"}')
  }
})

if (import.meta.main) {
  server.listen({ fd: 3 }) // socket given by systemd
  // Restart: the requests in progress end first, a call being placed must be saved
  process.on("SIGTERM", () => server.close(() => process.exit()))
}
