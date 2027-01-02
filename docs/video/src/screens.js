// Phone screens: plain HTML/CSS drawn into a three.js texture (SVG foreignObject → canvas).
import * as THREE from "three"
import { clamp, ease, out, inOut, seg } from "./util.js"
import { T } from "./story.js"

let FONT = ""
export async function loadFonts() {
  const face = async (family, url) => {
    const b = new Uint8Array(await (await fetch(url)).arrayBuffer())
    let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
    return `@font-face{font-family:${family};font-weight:100 900;src:url(data:font/woff2;base64,${btoa(s)}) format("woff2")}`
  }
  FONT = (await Promise.all([
    face("Geist", "/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"),
    face("GeistMono", "/node_modules/@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2"),
  ])).join("")
}

export class HtmlTexture {
  constructor(w, h, css, scale = 1.5) {
    Object.assign(this, { w, h, css, key: null })
    this.canvas = document.createElement("canvas")
    this.canvas.width = Math.round(w * scale); this.canvas.height = Math.round(h * scale)
    this.ctx = this.canvas.getContext("2d")
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    this.texture.anisotropy = 8
    this.texture.generateMipmaps = true
    this.texture.minFilter = THREE.LinearMipmapLinearFilter
  }
  async draw(html) {
    if (html === this.key) return
    const first = this.key === null
    this.key = html
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${this.canvas.width}" height="${this.canvas.height}" viewBox="0 0 ${this.w} ${this.h}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" class="root"><style>${FONT}*{box-sizing:border-box;margin:0}.root{width:${this.w}px;height:${this.h}px;font-family:Geist,sans-serif;position:relative;overflow:hidden}${this.css}</style>${html}</div></foreignObject></svg>`
    // First time twice: the embedded font may only be ready on the second decoding
    for (let i = 0; i < (first ? 2 : 1); i++) {
      const img = new Image()
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)
      await img.decode()
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
      this.ctx.drawImage(img, 0, 0, this.canvas.width, this.canvas.height)
    }
    this.texture.needsUpdate = true
  }
}

export const SCREEN = { w: 590, h: 1280 }
export const PHONE_CSS = `
.root{background:#fbfbf9;color:#161615;font-size:32px;line-height:1.35;letter-spacing:-.01em}
.pad{padding:84px 40px 0}
h2{font-size:42px;font-weight:650;letter-spacing:-.025em}
.tags{display:flex;gap:12px;margin:30px 0 38px}
.tag{border:2px solid #dededa;border-radius:40px;padding:9px 24px;font-size:28px;color:#6f6f6a}
.tag.on{background:#161615;border-color:#161615;color:#fbfbf9}
.lab{color:#767670;font-size:27px;margin-bottom:8px}
.num{font-size:46px;letter-spacing:-.01em;border-bottom:2px solid #dededa;height:74px;margin-bottom:36px;font-variant-numeric:tabular-nums}
.box{border:2px solid #dededa;border-radius:18px;height:470px;padding:22px 26px;font-size:36px;line-height:1.38;white-space:pre-wrap}
.car{display:inline-block;width:3px;height:1em;background:#ff5a1f;vertical-align:-.14em;margin-left:2px}
.when{display:flex;gap:34px;margin:36px 0 34px;font-size:29px;color:#6f6f6a}
.when i{display:inline-block;width:28px;height:28px;border-radius:50%;border:3px solid #a5a5a0;margin-right:12px;vertical-align:-5px}
.when .on{color:#161615}.when .on i{border:8px solid #161615}
.btn{background:#161615;color:#fff;text-align:center;border-radius:20px;height:112px;line-height:112px;font-size:42px;font-weight:600;position:relative;overflow:hidden}
.tap{position:absolute;border-radius:50%;background:#ff5a1f}
.day{font-size:26px;font-weight:600;color:#767670;border-bottom:2px solid #e6e6e2;padding:32px 0 12px}
.row{border-bottom:2px solid #e6e6e2;padding:26px 0 24px;position:relative}
.row small{display:block;color:#767670;font-size:27px;margin-bottom:6px}
.row b{display:block;font-size:37px;font-weight:620;letter-spacing:-.02em;line-height:1.2}
.row p{color:#767670;font-size:28px;margin-top:8px;line-height:1.3}
.play{display:flex;align-items:center;gap:18px;margin-top:18px;font-size:27px;color:#767670;font-variant-numeric:tabular-nums}
.play svg{width:58px;height:58px;flex:none}
.bar{flex:1;height:44px;display:flex;align-items:center;gap:5px}
.bar u{flex:1;border-radius:4px;background:#cfcfca}.bar u.f{background:#ff5a1f}
.f{display:flex;gap:10px;margin-top:26px}.f span{border:2px solid #dededa;border-radius:40px;padding:7px 22px;font-size:27px;color:#6f6f6a}.f .on{background:#161615;border-color:#161615;color:#fbfbf9}
.lock{position:absolute;inset:0;background:#161615;color:#fbfbf9;text-align:center;padding-top:150px}
.lock .d{font-size:34px;color:#b9b9b4}.lock .h{font-size:168px;font-weight:560;letter-spacing:-.05em;line-height:1.05;font-variant-numeric:tabular-nums}
.notif{position:absolute;left:22px;right:22px;top:500px;background:#fbfbf9;color:#161615;border-radius:34px;padding:28px 30px;text-align:left}
.notif .app{display:flex;align-items:center;gap:14px;color:#767670;font-size:26px;margin-bottom:14px}
.notif .app s{width:36px;height:36px;border-radius:10px;background:#161615;position:relative}.notif .app s:after{content:"";position:absolute;left:12px;top:12px;width:12px;height:12px;border-radius:50%;background:#ff5a1f}
.notif b{display:flex;gap:14px;font-size:36px;font-weight:640;letter-spacing:-.02em;line-height:1.22}.notif b svg{width:40px;height:40px;flex:none;margin-top:3px}
.notif p{color:#5d5d58;font-size:29px;margin-top:10px;line-height:1.3}
.slide{position:absolute;inset:0;background:#fbfbf9}
`
const NUMBER = "01 99 00 12 34"
const MISSION = "Book an appointment for Alex, for a check-up.\n\nTuesday or Wednesday, after 5\u00a0pm.\n\nTo note: day, date and exact time."

// The form, being filled in. Times are absolute.
export const PRESS = T.mission + 8.35
export function missionScreen(t) {
  const n = Math.floor(clamp((t - T.mission - 1.7) / 0.9) * NUMBER.length)
  const m = Math.floor(clamp((t - T.mission - 3.0) / 4.4) * MISSION.length)
  const caret = (on) => (on ? '<span class="car"></span>' : "")
  const press = seg(t, PRESS, PRESS + 0.55)
  const typingNum = n < NUMBER.length, typing = m < MISSION.length
  const r = Math.round(ease(t, PRESS, PRESS + 0.5, out) * 330)
  return `<div class="pad"><h2>Agent</h2>
<div class="tags"><span class="tag">Doctor</span><span class="tag on">Dentist</span><span class="tag">Garage</span></div>
<div class="lab">Number</div><div class="num">${NUMBER.slice(0, n)}${caret(typingNum)}</div>
<div class="lab">Mission</div><div class="box">${MISSION.slice(0, m)}${caret(!typingNum && press === 0 && (typing || Math.floor(t * 2) % 2 === 0))}</div>
<div class="when"><span class="on"><i></i>Now</span><span><i></i>Schedule</span></div>
<div class="btn">${press > 0 ? `<span class="tap" style="left:${255 - r}px;top:${56 - r}px;width:${2 * r}px;height:${2 * r}px"></span>` : ""}<span style="position:relative">${press > 0 ? "Call placed" : "Call"}</span></div></div>`
}

const OK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#1f9d5b"/><path d="M11 21l6.5 6.5L30 14" fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const BARS = Array.from({ length: 34 }, (_, i) => 18 + Math.round(82 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.61 + 0.4))))
export function resultScreen(t) {
  const t0 = T.result
  const drop = ease(t, t0 + 1.0, t0 + 1.6, out)
  const slide = ease(t, t0 + 3.4, t0 + 4.1, inOut)
  const p = clamp((t - t0 - 4.9) / 3.6)
  const sec = Math.floor(p * 21)
  const journal = `<div class="slide" style="transform:translateY(${Math.round((1 - slide) * 1280)}px)"><div class="pad"><h2>Log</h2>
<div class="f"><span class="on">All</span><span>Succeeded</span><span>Failures</span></div>
<div class="day">Today</div>
<div class="row"><small>10:02 · Dentist</small><b>Tuesday 5 Jan · 5:30 pm</b><p>book an appointment for Alex, for a check-up</p>
<div class="play"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 58 58"><circle cx="29" cy="29" r="28" fill="#161615"/>${p > 0 ? '<path d="M21 18h6v22h-6zM31 18h6v22h-6z" fill="#fff"/>' : '<path d="M23 17v24l19-12z" fill="#fff"/>'}</svg>
<div class="bar">${BARS.map((h, i) => `<u class="${p > 0 && i / BARS.length < p * 0.6 ? "f" : ""}" style="height:${h}%"></u>`).join("")}</div><span>0:${String(sec).padStart(2, "0")}</span></div></div>
<div class="row"><small>09:15 · Garage</small><b>Car ready · €240</b><p>ask if the car is ready</p></div>
<div class="day">Yesterday</div>
<div class="row"><small>18:40 · Family</small><b>Yes · around 12:30</b><p>ask if Grandma is coming to lunch on Sunday</p></div></div></div>`
  return `<div class="lock"><div class="d">Monday 4 January</div><div class="h">10:05</div>
<div class="notif" style="transform:translateY(${Math.round((1 - drop) * -760)}px);opacity:${drop > 0 ? 1 : 0}"><div class="app"><s></s>Phone agent</div><b>${OK}<span>Dentist · Tuesday 5 Jan · 5:30 pm</span></b><p>book an appointment for Alex, for a check-up</p></div></div>${slide > 0 ? journal : ""}`
}
