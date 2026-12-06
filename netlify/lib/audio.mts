// Call recordings (MP3): no copy is kept, they stay only at ElevenLabs (encrypted at rest).
// /api/audio reads them live at each playback or download.

const MAX_BYTES = 10 * 1024 * 1024 // safeguard: a call of a few minutes is under 2 MB
const TIMEOUT_MS = 8000

export const validId = (id: string) => /^[A-Za-z0-9_-]{1,100}$/.test(id)

// MP3 of a conversation at ElevenLabs: ArrayBuffer, null if no recording, exception on a transient error
export async function elevenLabsAudio(id: string, key: string): Promise<ArrayBuffer | null> {
  const res = await fetch(`https://api.elevenlabs.io/v1/convai/conversations/${encodeURIComponent(id)}/audio`, {
    headers: { "xi-api-key": key },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (res.status === 404 || res.status === 422) return null
  if (!res.ok) throw new Error(`ElevenLabs audio: HTTP ${res.status}`)
  const buf = await res.arrayBuffer()
  if (!buf.byteLength) return null
  if (buf.byteLength > MAX_BYTES) throw new Error("ElevenLabs audio: file too large")
  return buf
}
