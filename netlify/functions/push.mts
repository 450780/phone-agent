import type { Config } from "@netlify/functions"
import { json, checkPassword } from "../lib/calls.mts"
import { subscribe, publicKey, unsubscribe, notifyActivation, validateSubscription } from "../lib/push.mts"
import { t } from "../lib/i18n.mts"

// /api/push (same password as the dashboard)
//   GET                       VAPID public key (null if not configured)
//   POST {subscription}       saves the device and sends a confirmation notification
//   DELETE {endpoint}         unsubscribes the device
// Netlify variables: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.

export default async (req: Request) => {
  const denied = checkPassword(req)
  if (denied) return denied

  try {
    if (req.method === "GET") return json({ publicKey: publicKey() })

    const body: any = await req.json().catch(() => null)
    if (req.method === "DELETE") {
      const endpoint = String(body?.endpoint ?? "")
      if (!endpoint || endpoint.length > 1000) return json({ error: t("invalidSubscription") }, 400)
      await unsubscribe(endpoint)
      return json({ ok: true })
    }

    if (!publicKey() || !Netlify.env.get("VAPID_PRIVATE_KEY")) return json({ error: t("vapidMissing") }, 500)
    const sub = validateSubscription(body?.subscription)
    if (!sub) return json({ error: t("invalidSubscription") }, 400)
    await subscribe(sub)
    // First activation: confirmation notification (works as a test). Simple resync: nothing.
    const error = body?.confirm ? await notifyActivation(sub) : null
    return error ? json({ error }, 502) : json({ ok: true })
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 502)
  }
}

export const config: Config = {
  path: "/api/push",
  method: ["GET", "POST", "DELETE"],
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
