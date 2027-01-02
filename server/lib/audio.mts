// Call recordings (MP3): no copy is kept, they stay only at ElevenLabs (encrypted at rest).
// /api/audio passes them on live, as a stream, at each playback or download.
import { ELEVENLABS, conversationPath } from "./http.mts"

const MAX_BYTES = 10 * 1024 * 1024 // safeguard: a call of a few minutes is under 2 MB
const TIMEOUT_MS = 8000 // time to get the answer of ElevenLabs (the stream itself is not cut)

export const validId = (id: string) => /^[A-Za-z0-9_-]{1,100}$/.test(id)

// MP3 of a conversation at ElevenLabs: stream and size (null if unknown), null if no recording,
// exception on a transient error
export async function elevenLabsAudio(id: string, key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number | null } | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${ELEVENLABS}${conversationPath(id)}/audio`, { headers: { "xi-api-key": key }, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
  if (res.status === 404 || res.status === 422) return null
  if (!res.ok) throw new Error(`ElevenLabs audio: HTTP ${res.status}`)
  const size = res.headers.get("content-length") != null ? Number(res.headers.get("content-length")) : null
  if (size === 0 || !res.body) return null
  if (size != null && size > MAX_BYTES) {
    res.body.cancel().catch(() => {})
    throw new Error("ElevenLabs audio: file too large")
  }
  return { body: res.body, size }
}
