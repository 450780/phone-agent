import type { Config } from "@netlify/functions"
import { placeDueCalls, handleVoicemails } from "../lib/calls.mts"
import { isVoicemail } from "../lib/fields.mts"
import { notifyEndedCalls } from "../lib/push.mts"
import { updateLog, RUNNING, type Snapshot } from "../lib/log.mts"

// Every 5 minutes:
// 1. places the scheduled calls that are due;
// 2. updates the call log (index of the page's log, in Netlify Blobs);
// 3. reschedules, on the next open day at the same time, scheduled calls that reached voicemail;
// 4. sends a push notification for each finished call (successful or not), once.
// Each step is independent: one failing does not stop the others.
export default async () => {
  try {
    const r = await placeDueCalls()
    if (r.length) console.log("Scheduled calls:", JSON.stringify(r))
  } catch (e: any) {
    console.log("Scheduled calls: ", String(e?.message ?? e))
  }
  let snapshot: Snapshot | undefined
  try {
    const j = await updateLog()
    snapshot = j
    if (j.added || j.prices) console.log("Call log:", JSON.stringify({ added: j.added, prices: j.prices }))
  } catch (e: any) {
    console.log("Call log: ", String(e?.message ?? e))
  }
  try {
    const key = Netlify.env.get("ELEVENLABS_API_KEY")
    const detail = async (id: string) => {
      const d = snapshot?.details.get(id)
      if (d) return d
      if (!key) return null
      const res = await fetch(`https://api.elevenlabs.io/v1/convai/conversations/${encodeURIComponent(id)}`, { headers: { "xi-api-key": key }, signal: AbortSignal.timeout(5000) })
      return res.ok ? res.json() : null
    }
    const r = await handleVoicemails(detail, isVoicemail, RUNNING)
    if (r.length) console.log("Voicemails rescheduled:", JSON.stringify(r))
  } catch (e: any) {
    console.log("Voicemails: ", String(e?.message ?? e))
  }
  try {
    const n = await notifyEndedCalls(snapshot)
    if (n.calls.length) console.log("End-of-call notifications:", JSON.stringify(n))
  } catch (e: any) {
    console.log("Notifications: ", String(e?.message ?? e))
  }
}

export const config: Config = {
  schedule: "*/5 * * * *",
}
