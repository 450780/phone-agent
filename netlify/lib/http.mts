// HTTP helpers shared by the functions: JSON responses, password check,
// JSON requests with a timeout, ElevenLabs and Twilio access.
import { timingSafeEqual, createHash } from "node:crypto"
import { t } from "./i18n.mts"

// ---- Responses and password (every route) ----
export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } })

export function samePassword(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}

// Password check shared by every route: null if OK, otherwise the error response
export function checkPassword(req: Request): Response | null {
  const expected = Netlify.env.get("DASHBOARD_PASSWORD")
  if (!expected) return json({ error: t("missingVar", "DASHBOARD_PASSWORD") }, 500)
  if (!samePassword(req.headers.get("x-dashboard-password") ?? "", expected)) return json({ error: t("wrongPassword") }, 401)
  return null
}

export const TIMEOUT_MS = 5000 // maximum time per API request (Netlify stops a function at 10 s)

// fetch with a timeout: a slow API gives a readable error instead of a 502
export async function getJson(url: string | URL, headers: Record<string, string>, label: string, timeoutMs = TIMEOUT_MS) {
  let res: Response
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (e: any) {
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError"
    throw new Error(timeout ? t("timeout", label, timeoutMs / 1000) : t("unreachable", label))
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
export function twilio(sid: string, token: string): TwilioGet {
  const headers = { Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64") }
  const base = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}`
  return (path: string) => getJson(base + path, headers, "Twilio")
}
// Twilio client from the Netlify variables, null if they are missing
export function twilioFromEnv(): TwilioGet | null {
  const sid = Netlify.env.get("TWILIO_ACCOUNT_SID"), token = Netlify.env.get("TWILIO_AUTH_TOKEN")
  return sid && token ? twilio(sid, token) : null
}
