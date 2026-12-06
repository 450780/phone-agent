// End-of-call push notifications (web app installed on the home screen).
// - Subscriptions stored in Netlify Blobs (store "push", keys sub/<hash>).
// - The scheduled function (every 5 min) calls notifyEndedCalls(): each finished call
//   (successful or not) is notified once; running calls are ignored.
// Netlify variables: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (entered by the owner).
import webpush from "web-push"
import { createHash } from "node:crypto"
import { extractFields, dynamicVar, callState, RUNNING } from "./fields.mts"
import { entryOf } from "./log.mts"
import { t } from "./i18n.mts"
import { blobStore, type Store } from "./store.mts"
import { elevenLabs, conversationPath } from "./http.mts"

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
type State = { since: number; seen: string[] } // since: Unix seconds; seen: conversations already notified

const MAX_SEEN = 200
// Browser push services (Apple, Google, Mozilla, Microsoft)
const HOSTS = ["push.apple.com", "fcm.googleapis.com", "push.services.mozilla.com", "notify.windows.com"]

// ---- Storage (replaceable in tests) ----
let storeFactory: () => Store = () => blobStore("push")
export function _setStoreFactory(f: () => Store) { storeFactory = f }
const store = () => storeFactory()

// VAPID contact: the site's own address (URL is set by Netlify)
const vapidSubject = () => {
  const url = Netlify.env.get("URL"), site = Netlify.env.get("SITE_NAME")
  return url || (site ? `https://${site}.netlify.app` : "")
}

// ---- Sending (replaceable in tests) ----
type Sender = (sub: Subscription, payload: string) => Promise<unknown>
let send: Sender = (sub, payload) => {
  const pub = Netlify.env.get("VAPID_PUBLIC_KEY"), priv = Netlify.env.get("VAPID_PRIVATE_KEY")
  if (!pub || !priv) throw new Error(t("vapidMissing"))
  return webpush.sendNotification(sub, payload, {
    TTL: 86_400,
    urgency: "high",
    vapidDetails: { subject: vapidSubject(), publicKey: pub, privateKey: priv },
  })
}
export function _setSender(f: Sender) { send = f }

export const publicKey = () => Netlify.env.get("VAPID_PUBLIC_KEY") || null
const subId = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 32)

export function validateSubscription(s: any): Subscription | null {
  const endpoint = String(s?.endpoint ?? "")
  const p256dh = String(s?.keys?.p256dh ?? ""), auth = String(s?.keys?.auth ?? "")
  if (endpoint.length > 1000 || !/^[\w-]{10,200}$/.test(p256dh) || !/^[\w-]{10,100}$/.test(auth)) return null
  let u: URL
  try { u = new URL(endpoint) } catch { return null }
  if (u.protocol !== "https:" || !HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h))) return null
  return { endpoint, keys: { p256dh, auth } }
}

async function readState(): Promise<State | null> {
  return (await store().get("state", { type: "json" })) ?? null
}

async function listSubscriptions(): Promise<{ key: string; sub: Subscription }[]> {
  const { blobs } = await store().list({ prefix: "sub/" })
  const all = await Promise.all(blobs.map(async (b) => ({ key: b.key, sub: await store().get(b.key, { type: "json" }) })))
  return all.filter((x) => x.sub)
}

// Saves the subscription. If nobody was subscribed, we start from now:
// calls that ended before the subscription are not notified.
export async function subscribe(sub: Subscription) {
  const before = await listSubscriptions()
  if (!before.length) {
    const s = await readState()
    await store().setJSON("state", { since: Math.floor(Date.now() / 1000), seen: s?.seen ?? [] })
  }
  await store().setJSON(`sub/${subId(sub.endpoint)}`, sub)
}

export async function unsubscribe(endpoint: string) {
  await store().delete(`sub/${subId(endpoint)}`)
}

// Sends to one subscription; deletes those the push service reports as expired (404/410).
async function deliver(key: string, sub: Subscription, notif: Notif): Promise<boolean> {
  try {
    await send(sub, JSON.stringify(notif))
    return true
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) await store().delete(key)
    else console.log("Push failed:", e?.statusCode ?? "", String(e?.body ?? e?.message ?? e).slice(0, 200))
    return false
  }
}

export type Notif = { title: string; body: string; tag: string; url: string }

// Confirmation notification, sent to the subscription that has just been turned on
export async function notifyActivation(sub: Subscription) {
  try {
    await send(sub, JSON.stringify({ title: t("pushOnTitle"), body: t("pushOnBody"), tag: "activation", url: "/" }))
    return null
  } catch (e: any) {
    return t("pushRefused", e?.statusCode)
  }
}

// ---- Building the message ----
// Same status as the call log (callState in fields.mts). code: see the status keys in i18n.
export function callStatus(c: any, d: any): { ok: boolean | null; code: string; label: string } {
  const { code } = callState(entryOf(c, d))
  const shown = code === "none" || code === "running" ? "ended" : code
  return { ok: code === "success" ? true : shown === "ended" ? null : false, code: shown, label: t(shown) }
}

// GOAL section of the mission (as in the call log), otherwise its first line.
// Accepts the English (GOAL / OBJECTIVE) and French (OBJECTIF) templates.
const GOAL_RE = /^(GOAL|OBJECTIVE|OBJECTIF)\s*:\s*/i
export function goal(m: string): string {
  const ls = String(m ?? "").split("\n").map((l) => l.trim()).filter(Boolean)
  if (!GOAL_RE.test(ls[0] || "")) return ls[0] || ""
  const out = [ls[0].replace(GOAL_RE, "")]
  for (const l of ls.slice(1)) {
    if (/^[A-ZÀ-ÖØ-Þ0-9' ,/-]{3,}\s*:/.test(l)) break
    out.push(l)
  }
  return out.join(" ")
}

const shorten = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s)

export function message(c: any, d: any): Notif {
  const n = Number(dynamicVar(d, "attempt"))
  const attempt = n > 1 ? `#${n}` : ""
  const tagVar = dynamicVar(d, "tag"), missionVar = dynamicVar(d, "mission")
  const tag = [typeof tagVar === "string" ? tagVar.trim() : "", attempt].filter(Boolean).join(" ")
  const mission = typeof missionVar === "string" ? goal(missionVar) : ""
  const result = extractFields(d?.analysis?.data_collection_results ?? {}).result?.replace(/\n/g, " · ") ?? ""
  const s = callStatus(c, d)
  const icon = s.ok === true ? "✅" : s.ok === false ? "❌" : "📞"
  const title = s.ok === false ? s.label : result || s.label
  return {
    title: shorten(`${icon} ${[tag, title].filter(Boolean).join(" · ")}`, 120),
    // Success: the goal; failure: the reason given by the agent, otherwise the goal
    body: shorten((s.ok === false ? result || mission : mission) || t("callEnded"), 180),
    tag: String(c.conversation_id),
    url: "/#log",
  }
}

// ---- Scheduled check ----
// snapshot: list and details already read by the call log update (avoids asking again)
export async function notifyEndedCalls(snapshot?: { conversations: any[]; details: Map<string, any> }): Promise<{ sent: number; calls: string[] }> {
  const subs = await listSubscriptions()
  if (!subs.length) return { sent: 0, calls: [] } // nobody subscribed: no API call
  const key = Netlify.env.get("ELEVENLABS_API_KEY")
  if (!key) throw new Error(t("missingVar", "ELEVENLABS_API_KEY"))

  let state = await readState()
  if (!state) {
    state = { since: Math.floor(Date.now() / 1000), seen: [] }
    await store().setJSON("state", state)
  }

  const el = elevenLabs(key)
  const page = snapshot ?? await el("/convai/conversations?page_size=20")
  // Calls ended after "since" (end = start + duration), not notified yet
  const candidates = (page.conversations ?? []).filter((c: any) =>
    c?.conversation_id &&
    !RUNNING.includes(c.status) &&
    !state!.seen.includes(String(c.conversation_id)) &&
    Number(c.start_time_unix_secs ?? 0) + Number(c.call_duration_secs ?? 0) >= state!.since,
  )

  const notifs: Notif[] = []
  for (const c of candidates) {
    let d: any = snapshot?.details.get(String(c.conversation_id))
    if (!d) try {
      d = await el(conversationPath(String(c.conversation_id)))
    } catch { continue } // retried on the next run
    if (RUNNING.includes(d?.status)) continue // analysis not finished yet: wait for the result
    notifs.push(message(c, d))
  }
  if (!notifs.length) return { sent: 0, calls: [] }

  // Marked as notified BEFORE sending: never the same notification twice
  state.seen = [...notifs.map((n) => n.tag), ...state.seen].slice(0, MAX_SEEN)
  await store().setJSON("state", state)

  let sent = 0
  for (const n of notifs) {
    for (const { key: k, sub } of subs) if (await deliver(k, sub, n)) sent++
  }
  return { sent, calls: notifs.map((n) => n.tag) }
}
