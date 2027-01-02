// HTTP helpers shared by the functions: JSON responses, password check,
// JSON requests with a timeout, ElevenLabs and Twilio access.
import { timingSafeEqual, createHash } from "node:crypto"
import { env } from "./settings.mts"
import { t } from "./i18n.mts"

// ---- Responses and password (every route) ----
export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } })

function samePassword(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}

// Password check shared by every route: null if OK, otherwise the error response
export function checkPassword(req: Request): Response | null {
  const expected = env("DASHBOARD_PASSWORD")
  if (!expected) return json({ error: t("missingVar", "DASHBOARD_PASSWORD") }, 500)
  if (!samePassword(req.headers.get("x-dashboard-password") ?? "", expected)) return json({ error: t("wrongPassword") }, 401)
  return null
}

const TIMEOUT_MS = 5000 // maximum time per API request

// fetch with a timeout: a slow API gives a readable error instead of a 502
async function getJson(url: string | URL, headers: Record<string, string>, label: string) {
  let res: Response
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (e: any) {
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError"
    throw new Error(timeout ? t("timeout", label, TIMEOUT_MS / 1000) : t("unreachable", label))
  }
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`)
  return res.json()
}

// ---- ElevenLabs ----
export const ELEVENLABS = "https://api.elevenlabs.io/v1"
export const elevenLabs = (key: string) => (path: string | URL) =>
  getJson(typeof path === "string" ? ELEVENLABS + path : path, { "xi-api-key": key }, "ElevenLabs")

// Conversation list (most recent first); cursor: next page
export function conversationsUrl(pageSize: number, cursor: string | null = null) {
  const u = new URL(ELEVENLABS + "/convai/conversations")
  u.searchParams.set("page_size", String(pageSize))
  if (cursor) u.searchParams.set("cursor", cursor)
  return u
}
export const conversationPath = (id: string) => `/convai/conversations/${encodeURIComponent(id)}`

// ---- Twilio ----
export type TwilioGet = (path: string) => Promise<any>
const twilioBase = (sid: string) => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}`
const twilioAuth = (sid: string, token: string) => ({ Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64") })
function twilio(sid: string, token: string): TwilioGet {
  return (path: string) => getJson(twilioBase(sid) + path, twilioAuth(sid, token), "Twilio")
}
// Ends a call, ringing or in progress. A call that has just ended by itself (Twilio error 21220) is fine too.
export async function hangUpLine(callSid: string) {
  const sid = env("TWILIO_ACCOUNT_SID"), token = env("TWILIO_AUTH_TOKEN")
  if (!sid || !token) throw new Error(t("twilioMissing"))
  let res: Response
  try {
    res = await fetch(`${twilioBase(sid)}/Calls/${encodeURIComponent(callSid)}.json`, {
      method: "POST",
      headers: { ...twilioAuth(sid, token), "content-type": "application/x-www-form-urlencoded" },
      body: "Status=completed",
      signal: AbortSignal.timeout(4000), // after a conversation request (5 s)
    })
  } catch {
    throw new Error(t("noResponse", "Twilio"))
  }
  if (res.ok) return
  const d: any = await res.json().catch(() => ({}))
  if (d?.code !== 21220) throw new Error(`Twilio: ${d?.message || "HTTP " + res.status}`)
}
// Twilio client from the variables, null if they are missing
export function twilioFromEnv(): TwilioGet | null {
  const sid = env("TWILIO_ACCOUNT_SID"), token = env("TWILIO_AUTH_TOKEN")
  return sid && token ? twilio(sid, token) : null
}
