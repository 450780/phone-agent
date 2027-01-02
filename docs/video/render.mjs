// Renders the film: three.js + HTML/CSS → Playwright screenshots → FFmpeg → ../phone-agent.webm
//   npm install && npm run video          the whole film (FFmpeg required; an interrupted render resumes)
//   npm run still -- 3.5,74               a few pictures only, in frames/
//   options: --samples 10 (sub-frames per frame), --jobs 4 (browsers in parallel), --from 0 --to 92 (seconds)
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { FPS, T } from "./src/story.js"

const root = path.dirname(fileURLToPath(import.meta.url))
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i < 0 ? d : process.argv[i + 1] }
const samples = Number(arg("samples", 10)), jobs = Number(arg("jobs", 4)), dir = path.resolve(arg("out", path.join(root, "frames")))
fs.mkdirSync(dir, { recursive: true })
const frame = (i) => path.join(dir, `${String(i).padStart(5, "0")}.png`), LAST = Math.round(T.total * FPS)

const { chromium } = createRequire(import.meta.url)("playwright")
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".woff2": "font/woff2" }
const server = http.createServer((q, r) => {
  const p = q.url.split("?")[0], f = path.join(root, p === "/" ? "/index.html" : decodeURIComponent(p))
  if (!f.startsWith(root) || !fs.existsSync(f)) return r.writeHead(404).end()
  r.writeHead(200, { "content-type": TYPES[path.extname(f)] ?? "application/octet-stream" }); fs.createReadStream(f).pipe(r)
}).listen(0, "127.0.0.1")
await new Promise((ok) => server.once("listening", ok))

async function open() {
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  page.on("pageerror", (e) => console.log("[page]", e.stack))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.waitForFunction(() => window.ready, null, { timeout: 120_000 })
  return { browser, page }
}
async function shot(page, t, file) {
  await page.evaluate(([t, s]) => window.frame(t, s), [t, samples])
  await page.screenshot({ path: file + ".tmp", type: "png" })
  fs.renameSync(file + ".tmp", file) // never half a picture under the final name
}

function encode() {
  const wav = path.join(dir, "sound.wav"), log = path.join(dir, "pass")
  execFileSync("node", [path.join(root, "sound.mjs"), wav], { stdio: "inherit" })
  const video = ["-framerate", String(FPS), "-i", path.join(dir, "%05d.png")]
  const vp9 = ["-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
    "-c:v", "libvpx-vp9", "-crf", "20", "-b:v", "0", "-g", "240", "-row-mt", "1", "-tile-columns", "2", "-threads", "8", "-auto-alt-ref", "1", "-lag-in-frames", "25", "-passlogfile", log]
  const ffmpeg = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a], { stdio: "inherit" })
  ffmpeg(...video, ...vp9, "-pass", "1", "-deadline", "good", "-cpu-used", "4", "-an", "-f", "null", "-")
  ffmpeg(...video, "-i", wav, ...vp9, "-pass", "2", "-deadline", "good", "-cpu-used", "2", "-c:a", "libopus", "-b:a", "112k", "-metadata", "title=phone-agent", path.join(root, "../phone-agent.webm"))
}

const still = arg("still")
if (still) {
  const { browser, page } = await open()
  for (const t of still.split(",").map(Number)) await shot(page, t, path.join(dir, `still-${t.toFixed(2).padStart(5, "0")}.png`))
  await browser.close()
} else {
  const from = Math.round(Number(arg("from", 0)) * FPS), to = Math.min(LAST, Math.round(Number(arg("to", T.total)) * FPS))
  const todo = []; for (let i = from; i < to; i++) if (!fs.existsSync(frame(i))) todo.push(i)
  const total = todo.length, t0 = Date.now(); let done = 0
  // Each browser takes the next missing frame
  await Promise.all(Array.from({ length: Math.min(jobs, total) }, async () => {
    const { browser, page } = await open()
    while (todo.length) {
      const i = todo.shift()
      await shot(page, i / FPS, frame(i))
      if (++done % 60 === 0) console.log(`${done}/${total}  ${((Date.now() - t0) / done / 1000).toFixed(2)} s/frame`)
    }
    await browser.close()
  }))
  if (Array.from({ length: LAST }, (_, i) => frame(i)).every((f) => fs.existsSync(f))) encode()
}
server.close()
