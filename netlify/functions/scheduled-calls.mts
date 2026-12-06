import type { Config } from "@netlify/functions"
import { placeDueCalls, handleVoicemails } from "../lib/calls.mts"
import { isVoicemail, RUNNING } from "../lib/fields.mts"
import { notifyEndedCalls } from "../lib/push.mts"
import { updateLog, type Snapshot } from "../lib/log.mts"
import { elevenLabs, conversationPath } from "../lib/http.mts"

// Every 5 minutes:
// 1. places the scheduled calls that are due;
// 2. updates the call log (index of the page's log, in Netlify Blobs);
// 3. reschedules, on the next open day at the same time, scheduled calls that reached voicemail;
// 4. sends a push notification for each finished call (successful or not), once.
// Each step is independent: one failing does not stop the others.
// Time budget: Netlify stops a scheduled function at 30 s. Each step starts no new external request
// after its deadline (a request lasts 5 s at most, a call 6 s); what is left waits for the next run.
const BUDGET = { place: 10_000, details: 16_000, prices: 18_000, voicemails: 22_000, notifications: 24_000 }

export default async () => {
  const t0 = Date.now()
  const by = (ms: number) => t0 + ms
  try {
    const r = await placeDueCalls(new Date(), by(BUDGET.place))
    if (r.length) console.log("Scheduled calls:", JSON.stringify(r))
  } catch (e: any) {
    console.log("Scheduled calls: ", String(e?.message ?? e))
  }
  let snapshot: Snapshot | undefined
  try {
    const j = await updateLog(by(BUDGET.details), by(BUDGET.prices))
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
      return key ? elevenLabs(key)(conversationPath(id)) : null
    }
    const r = await handleVoicemails(detail, isVoicemail, RUNNING, new Date(), by(BUDGET.voicemails))
    if (r.length) console.log("Voicemails rescheduled:", JSON.stringify(r))
  } catch (e: any) {
    console.log("Voicemails: ", String(e?.message ?? e))
  }
  try {
    const n = await notifyEndedCalls(snapshot, by(BUDGET.notifications))
    if (n.calls.length) console.log("End-of-call notifications:", JSON.stringify(n))
  } catch (e: any) {
    console.log("Notifications: ", String(e?.message ?? e))
  }
}

export const config: Config = {
  schedule: "*/5 * * * *",
}
