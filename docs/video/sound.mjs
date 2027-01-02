// Soundtrack, synthesised from the times of the script (src/story.js): node sound.mjs out.wav
// Real French telephone tones, a few plucked notes, a quiet pad. No sample, no recording.
import fs from "node:fs"
import { T, LINES, RING, HOPS, LAYERS, INSTALL } from "./src/story.js"

const SR = 48000, N = Math.ceil(T.total * SR), L = new Float32Array(N), R = new Float32Array(N), wetL = new Float32Array(N), wetR = new Float32Array(N)
const hz = (n) => 440 * 2 ** ((n - 69) / 12) // MIDI note → frequency
// fn(t) → sample, over [at, at + dur]; pan −1..1; wet: share sent to the reverb
function play(at, dur, vol, fn, pan = 0, wet = 0.25) {
  const i0 = Math.max(0, Math.round(at * SR)), n = Math.min(N - i0, Math.round(dur * SR)), l = Math.cos((pan + 1) * Math.PI / 4), r = Math.sin((pan + 1) * Math.PI / 4)
  for (let i = 0; i < n; i++) { const s = fn(i / SR) * vol; L[i0 + i] += s * l; R[i0 + i] += s * r; wetL[i0 + i] += s * l * wet; wetR[i0 + i] += s * r * wet }
}
const TAU = Math.PI * 2, sin = (f, t) => Math.sin(TAU * f * t)
const gate = (t, d, a = 0.012) => Math.min(1, t / a, Math.max(0, (d - t) / a))
// Soft mallet: fundamental, octave, a short bright attack
const note = (at, n, vol = 0.12, pan = 0, len = 1.6) => { const f = hz(n); play(at, len, vol, (t) => Math.min(1, t / 0.004) * (sin(f, t) * Math.exp(-t * 4.2) + 0.28 * sin(2 * f, t) * Math.exp(-t * 7) + 0.1 * sin(4.01 * f, t) * Math.exp(-t * 22)) * Math.min(1, (len - t) * 8), pan, 0.45) }
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
const tick = (at, vol = 0.05, pan = 0.3) => { let y = 0; play(at, 0.03, vol, (t) => { y += 0.35 * (rnd() - y); return y * Math.exp(-t * 260) }, pan, 0.1) }
const click = (at, vol = 0.2, pan = 0) => { let y = 0; play(at, 0.09, vol, (t) => { y += 0.2 * (rnd() - y); return (y * 1.4 + 0.6 * sin(170, t)) * Math.exp(-t * 60) }, pan, 0.2) }
// Moving air: noise without its lows and highs, swelling then fading
const air = (at, dur, vol, from = -0.6, to = 0.6) => { for (const [ch, side] of [[L, -1], [R, 1]]) { let y = 0, z = 0, low = 0; const i0 = Math.round(at * SR), n = Math.round(dur * SR)
  for (let i = 0; i < n && i0 + i < N; i++) { const k = i / n, e = Math.sin(Math.PI * k) ** 2, c = 0.012 + 0.05 * e; y += c * (rnd() - y); z += c * (y - z); low += 0.02 * (z - low); const p = from + (to - from) * k; ch[i0 + i] += (z - low) * e * vol * (1 + side * p * 0.6) } } }

// ---- Hook: busy tone, voicemail beep, ringing tone (440 Hz, as in France) ----
const line = (t, f = 440) => 0.9 * sin(f, t) + 0.08 * sin(3 * f, t)
for (let i = 0; i < 2; i++) play(2.12 + i * 0.5, 0.25, 0.05, (t) => line(t) * gate(t, 0.25), 0.45, 0.3)
play(3.35, 0.4, 0.045, (t) => line(t, 1000) * gate(t, 0.4), 0.45, 0.3)
play(4.35, 1.5, 0.05, (t) => line(t) * gate(t, 1.5, 0.03), 0.45, 0.3)

// ---- The agent wakes up, the light spreads ----
note(7.38, 86, 0.07, 0.4, 2)
air(T.light - 0.15, 1.1, 0.8, 0.25, -0.1)
;[50, 57, 62, 66, 69].forEach((n, i) => note(T.light + 0.03 + i * 0.045, n, 0.085, -0.3 + i * 0.15, 3))
note(11.4, 81, 0.05, 0.4); note(11.52, 86, 0.05, 0.4)

// ---- Pad under the bright scenes: one chord for each scene, very quiet ----
const pad = (a, b, notes) => notes.forEach((n, i) => { const f = hz(n), d = b - a + 1.6; play(a - 0.4, d, 0.0095, (t) => Math.min(1, t / 1.6, (d - t) / 1.6) * (sin(f, t) + 0.6 * sin(f * 1.003, t) + 0.25 * sin(f * 2, t)) * (0.85 + 0.15 * sin(0.17 + i * 0.05, t)), (i % 2 ? 1 : -1) * 0.5, 0.5) })
pad(T.light, T.mission, [50, 57, 66, 69]); pad(T.mission, T.call, [55, 62, 66, 71]); pad(T.call, 36, [47, 54, 62, 66]); pad(36, T.result, [52, 59, 62, 67])
pad(T.result, T.retry, [50, 57, 66, 69]); pad(T.retry, HOPS.at(-1).t, [47, 54, 62, 69]); pad(HOPS.at(-1).t, T.hood, [55, 62, 66, 71]); pad(T.hood, T.end, [52, 59, 67, 71]); pad(T.end, T.night + 0.6, [50, 57, 66, 69])

// ---- Camera moves ----
for (const a of [13.75, 23.8, 46.5, 54.85, 66.05, 77.85]) air(a, 1.5, 0.45)

// ---- Mission: typing, the button, the number being dialled ----
for (let i = 0; i < 10; i++) tick(T.mission + 1.72 + i * 0.09, 0.09)
for (let i = 0, t = T.mission + 3.02; t < T.mission + 7.35; i++) { if (i % 6 !== 5) tick(t, 0.05 + 0.03 * Math.abs(rnd())); t += 0.085 + 0.03 * Math.abs(rnd()) }
click(T.mission + 8.35, 0.3, 0.35); note(T.mission + 8.4, 74, 0.08, 0.35)
const ROW = [697, 770, 852, 941], COLS = [1209, 1336, 1477]
;[..."0199001234"].forEach((d, i) => { const k = d === "0" ? 10 : d - 1, a = ROW[Math.floor(k / 3)], b = COLS[k % 3]; play(T.mission + 8.95 + i * 0.105, 0.07, 0.022, (t) => (sin(a, t) + sin(b, t)) * gate(t, 0.07, 0.006), -0.2 + i * 0.05, 0.35) })

// ---- The call: two bells, the handset, then one note per word (high: the agent, low: the practice) ----
for (let t = RING.a; t < RING.b; t += 1.1) play(t, Math.min(0.72, RING.b - t) + 0.5, 0.05, (u) => { const on = u < 0.72 ? 1 : Math.exp(-(u - 0.72) * 14), s = Math.floor(u * 26) % 2, k = (u * 26) % 1; return on * Math.exp(-k * 1.6) * (sin(s ? 1180 : 1420, u) + 0.4 * sin(s ? 2950 : 3480, u)) * Math.min(1, u / 0.005) }, 0.45, 0.35)
click(RING.up, 0.28, 0.45); click(RING.down + 0.55, 0.32, 0.45)
const SCALE = { a: [69, 71, 74, 76, 78, 81], h: [50, 54, 57, 59, 62] }
for (const l of LINES) { const w = l.text.join(" ").split(" "), s = SCALE[l.who]; w.forEach((x, i) => { const up = /[?]$/.test(l.text.at(-1)) && i >= w.length - 3 ? i - w.length + 4 : 0; note(l.a + (i / w.length) * (l.b - l.a) * 0.9, s[(i * 2 + x.length + up) % s.length], l.who === "a" ? 0.045 : 0.075, l.who === "a" ? -0.5 : 0.5, 0.9) }) }

// ---- Result ----
note(T.result + 1.5, 81, 0.09, 0.35, 2); note(T.result + 1.64, 86, 0.09, 0.35, 2.4)
air(T.result + 3.4, 0.8, 0.25, 0.3, 0.4); click(T.result + 4.9, 0.16, 0.35)

// ---- Retry: a dull note for each failure, a chord when somebody answers ----
HOPS.forEach((h, i) => { const pan = -0.6 + h.d * 0.25; if (!h.ok) { click(h.t, 0.16, pan); note(h.t, [54, 52, 54, 52][i], 0.12, pan, 0.8) } else [62, 66, 69, 74, 78].forEach((n, k) => note(h.t + k * 0.06, n, 0.09, pan + k * 0.08, 2.6)) })

// ---- Under the hood: the wire lights up the plates from the bottom ----
;[...LAYERS].reverse().forEach((l, i) => note(l.a, [59, 64, 67, 74][i], 0.11, 0.1 + i * 0.1, 2.4))

// ---- End ----
for (let i = 0; i < INSTALL.text.length; i++) if (INSTALL.text[i] !== " ") tick(INSTALL.type + (i / INSTALL.text.length) * 1.7, 0.06, -0.3)
air(T.night - 0.1, 0.9, 0.45, 0, 0.5); click(T.night + 0.6, 0.16, 0.3)
;[50, 57, 62, 66].forEach((n, i) => note(T.night + 1.0 + i * 0.07, n, 0.07, -0.2 + i * 0.12, 3))
note(89.7, 81, 0.06, 0.4, 2); note(89.82, 86, 0.06, 0.4, 2.2)

// ---- Small room: four combs and two all-passes per side ----
const reverb = (x, dry, off) => {
  const y = new Float32Array(N)
  for (const d of [1557, 1617, 1491, 1422, 1277]) { const b = new Float32Array(d + off); let p = 0, lp = 0; for (let i = 0; i < N; i++) { const o = b[p]; lp += 0.55 * (o - lp); b[p] = x[i] + lp * 0.83; y[i] += o * 0.2; p = (p + 1) % b.length } }
  for (const d of [556, 441]) { const b = new Float32Array(d + off); let p = 0; for (let i = 0; i < N; i++) { const o = b[p], v = y[i] + o * 0.5; b[p] = v; y[i] = o - v * 0.5; p = (p + 1) % b.length } }
  for (let i = 0; i < N; i++) dry[i] += y[i]
}
reverb(wetL, L, 0); reverb(wetR, R, 23)

let peak = 0; for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
const g = 0.6 / peak, out = Buffer.alloc(44 + N * 4)
out.write("RIFF", 0); out.writeUInt32LE(36 + N * 4, 4); out.write("WAVEfmt ", 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22)
out.writeUInt32LE(SR, 24); out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(N * 4, 40)
for (let i = 0; i < N; i++) { const f = Math.min(1, (N - i) / (SR * 0.5)); out.writeInt16LE(Math.round(L[i] * g * f * 32767), 44 + i * 4); out.writeInt16LE(Math.round(R[i] * g * f * 32767), 46 + i * 4) }
fs.writeFileSync(process.argv[2] ?? "sound.wav", out)
console.log("peak before gain", peak.toFixed(3))
