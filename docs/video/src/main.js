// Page driven from outside: window.frame(t) draws the picture at time t (seconds) and resolves when it is ready.
import * as world from "./world.js"
import { loadFonts } from "./screens.js"
import { TEXTS, LINES, NOTES, LAYERS, INSTALL, T } from "./story.js"
import { ease, out, inOut, inn, clamp } from "./util.js"

const root = document.getElementById("text"), wires = document.getElementById("wires")
const el = (cls, html = "") => { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; root.append(d); return d }

// Lines rise from behind their baseline, one after the other; everything leaves together
const texts = TEXTS.map((x) => {
  const d = el(x.cls, x.lines.map((l) => `<span class="ln"><span>${l}</span></span>`).join(""))
  d.style.left = x.x + "px"; d.style.top = x.y + "px"
  return { ...x, d, ln: [...d.querySelectorAll(".ln > span")] }
})
function drawTexts(t) {
  for (const x of texts) {
    const on = t >= x.a && t < x.b + 0.35
    x.d.style.display = on ? "" : "none"; if (!on) continue
    const k = ease(t, x.b, x.b + 0.32, inn)
    x.d.style.opacity = 1 - k; x.d.style.transform = `translateY(${-26 * k}px)`
    x.ln.forEach((s, i) => { s.style.transform = `translateY(${(1 - ease(t, x.a + i * 0.09, x.a + i * 0.09 + 0.75, out)) * 118}%)` })
  }
}

// Conversation: words appear at the pace of the voice
const says = LINES.map((l) => {
  const d = el(`say ${l.who}`, `<small>${l.who === "a" ? "The agent" : "The practice"}</small>` + l.text.map((s) => `<div>${s.split(" ").map((w, i, a) => `<em>${w}${i < a.length - 1 ? " " : ""}</em>`).join("")}</div>`).join(""))
  d.style.top = "72px"; d.style[l.who === "a" ? "left" : "right"] = "150px"
  return { ...l, d, w: [...d.querySelectorAll("em")] }
})
const rules = NOTES.map((n) => ({ ...n, d: el("rule", n.text) }))
function drawCall(t) {
  says.forEach((l, i) => {
    const end = Math.min((says[i + 1]?.a ?? l.b + 0.9) - 0.25, l.b + 0.75), on = t >= l.a - 0.1 && t < end + 0.25
    l.d.style.display = on ? "" : "none"; if (!on) return
    l.d.style.opacity = Math.min(ease(t, l.a - 0.1, l.a + 0.15), 1 - ease(t, end, end + 0.25))
    const span = (l.b - l.a) * 0.9
    l.w.forEach((w, n) => { const a = l.a + (n / l.w.length) * span, k = ease(t, a, a + 0.22, out); w.style.opacity = k; w.style.transform = `translateY(${(1 - k) * 14}px)` })
  })
  for (const n of rules) {
    const on = t >= n.a && t < n.b + 0.3
    n.d.style.display = on ? "" : "none"; if (!on) continue
    const k = ease(t, n.a, n.a + 0.5, out), q = ease(t, n.b, n.b + 0.3)
    n.d.style.opacity = k * (1 - q); n.d.style.transform = `translateY(${(1 - k) * 18}px)`
  }
}

const lays = LAYERS.map((l) => ({ ...l, d: el("lay", `<b>${l.name}${l.opt ? `<span>${l.opt}</span>` : ""}</b><p>${l.role}</p>`) }))
function drawLayers(t) {
  const on = t > 68.8 && t < 78
  wires.innerHTML = ""
  lays.forEach((l) => { l.d.style.display = on && t > l.a ? "" : "none" })
  if (!on) return
  const at = world.plateAnchors()
  let svg = ""
  lays.forEach((l, i) => {
    if (t <= l.a) return
    const k = ease(t, l.a, l.a + 0.55, inOut), q = 1 - ease(t, 77.4, 77.65), [x, y] = at[i], X1 = 1410
    svg += `<g opacity="${q}"><circle cx="${x + 6}" cy="${y}" r="${6 * Math.min(1, k * 3)}"/><path d="M${x + 6} ${y}H${x + 6 + (X1 - 22 - x) * k}"/></g>`
    const f = ease(t, l.a + 0.3, l.a + 0.8, out)
    l.d.style.left = X1 + "px"; l.d.style.top = y - 28 + "px"; l.d.style.opacity = f * q; l.d.style.transform = `translateX(${(1 - f) * -18}px)`
  })
  wires.innerHTML = svg
}

const cmd = el("cmd"); cmd.style.left = INSTALL.x + "px"; cmd.style.top = INSTALL.y + "px"
function drawCommand(t) {
  const on = t >= INSTALL.a && t < INSTALL.b + 0.35
  cmd.style.display = on ? "" : "none"; if (!on) return
  const k = ease(t, INSTALL.a, INSTALL.a + 0.5, out) * (1 - ease(t, INSTALL.b, INSTALL.b + 0.32, inn)), n = Math.floor(clamp((t - INSTALL.type) / 1.7) * INSTALL.text.length)
  cmd.style.opacity = k; cmd.style.transform = `translateY(${(1 - k) * 20}px)`
  const blink = n < INSTALL.text.length || Math.floor(t * 1.8) % 2 === 0
  // The hidden end of the sentence keeps the box at its final size
  cmd.innerHTML = `${INSTALL.text.slice(0, n)}<u style="opacity:${blink ? 1 : 0};margin-right:-.62em"></u><span style="opacity:0">${INSTALL.text.slice(n)}</span>`
}

await document.fonts.load("600 40px Geist"); await document.fonts.load("500 30px 'Geist Mono'")
await loadFonts()
await world.init(document.getElementById("gl"))
window.frame = async (t, samples) => {
  await world.render(t, samples)
  drawTexts(t); drawCall(t); drawLayers(t); drawCommand(t)
  document.body.style.opacity = 1 - ease(t, T.total - 0.55, T.total - 0.1)
}
window.TOTAL = T.total
window.ready = true
