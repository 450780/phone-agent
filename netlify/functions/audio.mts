import type { Config } from "@netlify/functions"
import { json, checkPassword } from "../lib/calls.mts"
import { elevenLabsAudio, validId } from "../lib/audio.mts"
import { t } from "../lib/i18n.mts"

// GET /api/audio?id=<conversation_id> (same password as the dashboard)
// Returns the MP3 recording of the call, read live at ElevenLabs (read-only key).
// No copy is kept on Netlify.
export default async (req: Request) => {
  const denied = checkPassword(req)
  if (denied) return denied
  const id = new URL(req.url).searchParams.get("id") ?? ""
  if (!validId(id)) return json({ error: t("invalidId") }, 400)

  try {
    const key = Netlify.env.get("ELEVENLABS_API_KEY")
    if (!key) return json({ error: t("missingVar", "ELEVENLABS_API_KEY") }, 500)
    const buf = await elevenLabsAudio(id, key)
    if (!buf) return json({ error: t("noRecording") }, 404)
    return new Response(buf, {
      headers: { "content-type": "audio/mpeg", "cache-control": "private, no-store", "content-length": String(buf.byteLength) },
    })
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 502)
  }
}

export const config: Config = {
  path: "/api/audio",
  method: "GET",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
