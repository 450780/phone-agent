// Small deterministic toolbox: every value of the film is a pure function of the time t (seconds).
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a, b, k) => a + (b - a) * k
export const seg = (t, a, b) => clamp((t - a) / (b - a))
export const inOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)
export const out = (x) => 1 - (1 - x) ** 4
export const inn = (x) => x * x * x
export const smooth = (x) => x * x * (3 - 2 * x)
// Overshoots slightly, then settles
export const back = (x) => { const c = 1.5; return x <= 0 ? 0 : x >= 1 ? 1 : 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2 }
export const ease = (t, a, b, f = inOut) => f(seg(t, a, b))
export const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b) } return r }
// Loudness of a voice: syllables at about 5 Hz, never quite regular
export const syllables = (t) => Math.abs(Math.sin(t * 15.1)) * (0.55 + 0.3 * Math.sin(t * 6.3 + 1) + 0.25 * Math.sin(t * 2.7))
