import type { Config } from "@netlify/functions"
import { json, checkPassword } from "../lib/calls.mts"
import { elevenLabsAudio, validId } from "../lib/audio.mts"
import { t } from "../lib/i18n.mts"

// GET /api/audio?id=<conversation_id> (same password as the dashboard)
// Returns the MP3 recording of the call, passed on as a stream from ElevenLabs (read-only key).
// No copy is kept on Netlify.
export default async (req: Request) => {
  const denied = checkPassword(req)
  if (denied) return denied
  const id = new URL(req.url).searchParams.get("id") ?? ""
  if (!validId(id)) return json({ error: t("invalidId") }, 400)

  try {
    const key = Netlify.env.get("ELEVENLABS_API_KEY")
    if (!key) return json({ error: t("missingVar", "ELEVENLABS_API_KEY") }, 500)
    const audio = await elevenLabsAudio(id, key)
    if (!audio) return json({ error: t("noRecording") }, 404)
    // The size lets the page show the download progress
    const headers: Record<string, string> = { "content-type": "audio/mpeg", "cache-control": "private, no-store" }
    if (audio.size != null) headers["content-length"] = String(audio.size)
    return new Response(audio.body, { headers })
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 502)
  }
}

export const config: Config = {
  path: "/api/audio",
  method: "GET",
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
