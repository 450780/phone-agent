// The 3D film: one white (then black, then white) world, seven sets side by side, one orange wire.
import * as THREE from "three"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"
import { clamp, lerp, seg, inOut, out, inn, smooth, back, ease, halton, syllables } from "./util.js"
import { T, FPS, RING, HOPS, LAYERS, LINES } from "./story.js"
import { HtmlTexture, SCREEN, PHONE_CSS, PRESS, missionScreen, resultScreen } from "./screens.js"
import { MAT, COL, mesh, box, puck, Cable, coil, route, makeHandset, makeRobot, makePhone, makeDeskPhone, makeCheck, roundedPlate } from "./models.js"

// Shadow blur: a new random pattern at every sub-frame (three.js keeps the same one, which would leave grain)
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replaceAll("interleavedGradientNoise( gl_FragCoord.xy )", "fract( sin( dot( shadowCoord.xy, vec2( 5676.6, 34187.8 ) ) ) * 43758.5453 )")

const W = 1920, H = 1080
const V = (x, y, z) => new THREE.Vector3(x, y, z)
// Position of each set along X
const X = { title: 0, mission: 24, call: 50, result: 78, retry: 103, hood: 130, end: 155 }

let renderer, scene, camera, bg, key, dome, fill, rimA, rimB, floorMat, accum, sub, addQuad, outQuad, quadCam
const A = {} // every animated object

export async function init(canvas) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" })
  renderer.setPixelRatio(1); renderer.setSize(W, H, false)
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.NoToneMapping
  renderer.autoClear = false
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(26, W / H, 1, 120)
  const pm = new THREE.PMREMGenerator(renderer)
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture

  // Two shadow lights, moved at every sub-frame: a soft key, and a dome that gives contact shadows
  const light = (size, span, radius, bias) => {
    const l = new THREE.DirectionalLight(0xffffff, 1)
    l.castShadow = true; l.shadow.mapSize.set(size, size); l.shadow.radius = radius; l.shadow.normalBias = bias; l.shadow.bias = -0.0006
    Object.assign(l.shadow.camera, { left: -span, right: span, top: span * 0.8, bottom: -span * 0.8, near: 1, far: 60 })
    scene.add(l, l.target); return l
  }
  key = light(2048, 13, 9, 0.05); dome = light(512, 13, 13, 0.16)
  rimA = new THREE.DirectionalLight(0xffffff, 0); rimB = new THREE.DirectionalLight(0xffffff, 0); fill = new THREE.DirectionalLight(0xffffff, 0)
  scene.add(rimA, rimA.target, rimB, rimB.target, fill, fill.target)

  floorMat = new THREE.ShadowMaterial({ color: 0x1a1916, opacity: 0.4 })
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 90), floorMat)
  floor.rotation.x = -Math.PI / 2; floor.position.set(80, 0, -10); floor.receiveShadow = true
  scene.add(floor); A.floor = floor

  await build()

  // Background: flat colour with a disc of the next colour growing from the antenna
  const vs = "varying vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }"
  const quad = (fs, uniforms, o = {}) => { const s = new THREE.Scene(); const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...o })); m.frustumCulled = false; s.add(m); return { s, u: uniforms } }
  bg = quad(`varying vec2 v; uniform vec3 a,b; uniform vec2 c; uniform float r;
    void main(){ float d=length((v-c)*vec2(1920.,1080.)); gl_FragColor=vec4(mix(b,a,smoothstep(r-1.,r+1.,d)),1.); }`,
    { a: { value: new THREE.Color(0x0c0c0b) }, b: { value: new THREE.Color(0xe9e9e5) }, c: { value: new THREE.Vector2(0.5, 0.5) }, r: { value: 0 } })
  const rt = (o) => new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...o })
  sub = rt({}); accum = rt({ depthBuffer: false })
  addQuad = quad("varying vec2 v; uniform sampler2D s; uniform float w; void main(){ gl_FragColor=vec4(min(texture2D(s,v).rgb,1.)*w,1.); }",
    { s: { value: sub.texture }, w: { value: 1 } }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true })
  outQuad = quad("varying vec2 v; uniform sampler2D s; void main(){ vec3 c=clamp(texture2D(s,v).rgb,0.,1.); c=mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); gl_FragColor=vec4(c,1.); }", { s: { value: accum.texture } })
  quadCam = new THREE.Camera()
}

const add = (o, p, r = [0, 0, 0], s = 1) => { o.position.set(...p); o.rotation.set(...r); o.scale.setScalar(s); scene.add(o); return o }
const label = async (html, w, h, css, pw, scale = 2) => {
  const t = new HtmlTexture(w, h, css, scale); await t.draw(html)
  const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, (pw * h) / w), new THREE.MeshBasicMaterial({ map: t.texture, transparent: true }))
  return m
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const KEY = { w: 1.62, d: 1.5, h: 0.5, dx: 1.84, dz: 1.78 }
const keyAt = (d, k) => [X.retry + (d - 3) * KEY.dx, (0.5 - k) * -KEY.dz + 0.2]
const STACK = { x: X.hood + 2.0, gap: 1.72 }

async function build() {
  // ---- Hook and title ----
  A.hook = add(makeHandset(), [0, 0, 0]); A.hookCord = new Cable(1300, 0.055, MAT.orange, 14); scene.add(A.hookCord.mesh)
  A.robot = add(makeRobot(), [X.title + 3.45, 2.6, 0], [0, -0.32, 0], 1.1)

  // ---- Mission ----
  A.scrM = new HtmlTexture(SCREEN.w, SCREEN.h, PHONE_CSS, 1.6); await A.scrM.draw(missionScreen(0))
  A.phoneM = add(makePhone(A.scrM.texture), [X.mission + 3.1, 3.9, 0])

  // ---- Call ----
  A.robotC = add(makeRobot(), [X.call - 4.3, 2.35, 0], [0, 0.5, 0], 1.0)
  const digits = new HtmlTexture(384, 512, ".root{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(4,1fr);color:#f7f7f4;font-size:92px;font-weight:500;text-align:center;line-height:128px}", 1)
  await digits.draw([1, 2, 3, 4, 5, 6, 7, 8, 9, "*", 0, "#"].map((d) => `<div>${d}</div>`).join(""))
  A.desk = add(makeDeskPhone(digits.texture), [X.call + 4.4, 0.0, 0], [0, -0.42, 0], 0.98)
  A.deskHand = makeHandset(MAT.ink, MAT.white); A.desk.add(A.deskHand)
  A.deskCord = new Cable(700, 0.04, MAT.ink, 7); scene.add(A.deskCord.mesh)
  A.wave = new Cable(260, 0.075, MAT.orange, 10, true); scene.add(A.wave.mesh); A.wave.mesh.material.emissiveIntensity = 0

  // ---- Result ----
  A.scrR = new HtmlTexture(SCREEN.w, SCREEN.h, PHONE_CSS, 1.6); await A.scrR.draw(resultScreen(0))
  A.phoneR = add(makePhone(A.scrR.texture), [X.result + 3.1, 3.9, 0])
  A.check = add(makeCheck(), [X.result + 6.2, 5.6, 0.9], [0, -0.35, 0])

  // ---- Retry ----
  A.keys = []
  for (let d = 0; d < 7; d++) {
    const day = await label(DAYS[d], 240, 100, ".root{font-size:74px;font-weight:600;color:#161615;text-align:center;line-height:100px;letter-spacing:-.035em}", 1.5)
    const [x] = keyAt(d, 0); day.position.set(x, 0.02, 2.5); day.rotation.x = -Math.PI / 2; scene.add(day)
    for (let k = 0; k < 2; k++) {
      const hop = HOPS.find((h) => h.d === d && h.k === k)
      const g = new THREE.Group(), [kx, kz] = keyAt(d, k)
      const cap = box(KEY.w, KEY.h, KEY.d, 0.17, MAT.white.clone(), [0, KEY.h / 2, 0]); g.add(cap)
      const css = (c) => `.root{color:${c};text-align:center;display:flex;flex-direction:column;justify-content:flex-end;padding-bottom:18px;line-height:1;letter-spacing:-.035em}b{font-size:44px;font-weight:620}i{font-style:normal;font-size:62px;font-weight:540}`
      const time = await label(`<i>${k ? "11:00" : "10:00"}</i>`, 290, 260, css("#55554f"), 1.56)
      time.rotation.x = -Math.PI / 2; time.position.y = KEY.h + 0.006; g.add(time)
      let st = null
      if (hop) { st = await label(`<b>${hop.s.replace("No answer", "No<br/>answer")}</b>`, 290, 260, css("#ffffff"), 1.56); st.rotation.x = -Math.PI / 2; st.position.y = KEY.h + 0.008; st.visible = false; g.add(st) }
      g.position.set(kx, 0, kz); scene.add(g)
      A.keys.push({ g, cap, time, st, hop, d, k, n: d * 2 + k })
    }
  }
  A.ball = mesh(new THREE.SphereGeometry(0.3, 40, 28), MAT.orange); scene.add(A.ball)

  // ---- Under the hood: four plates ----
  A.plates = LAYERS.map((l, i) => {
    const dark = i % 2 === 1, g = new THREE.Group(), geo = roundedPlate(4.6, 3.2, 0.42, 0.5, 0.1)
    geo.rotateX(-Math.PI / 2)
    g.add(mesh(geo, dark ? MAT.ink : MAT.white)); scene.add(g)
    return g
  })
  const top = 0.21
  { // Claude: a sheet and a pencil
    const g = A.plates[0], s = roundedPlate(1.9, 2.3, 0.07, 0.16, 0.03); s.rotateX(-Math.PI / 2)
    g.add(mesh(s, MAT.ink, [-0.75, top + 0.04, 0]))
    A.ink = [1.35, 1.1, 1.35, 0.7].map((w, i) => { const b = box(w, 0.05, 0.13, 0.024, MAT.white, [0, 0, 0]); const p = new THREE.Group(); b.position.x = w / 2; p.add(b); p.position.set(-1.45, top + 0.095, -0.72 + i * 0.42); g.add(p); return { p, w } })
    const pen = (A.pen = new THREE.Group())
    pen.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.6, 6), MAT.ink, [0, 1.15, 0]), mesh(new THREE.ConeGeometry(0.1, 0.34, 6), MAT.orange, [0, 0.18, 0], [Math.PI, 0, 0]))
    g.add(pen)
  }
  { // Your machine: the page and the five tasks of its server
    const g = A.plates[1], s = roundedPlate(2.2, 1.5, 0.08, 0.14, 0.03); s.rotateX(-Math.PI / 2)
    g.add(mesh(s, MAT.white, [-0.75, top + 0.05, -0.55]))
    for (let i = 0; i < 3; i++) g.add(mesh(puck(0.055, 0.03, 0.01, 20), MAT.ink, [-1.68 + i * 0.17, top + 0.1, -1.12]))
    g.add(box(1.9, 0.03, 0.03, 0.01, MAT.ink, [-0.75, top + 0.095, -0.95]), box(1.2, 0.04, 0.12, 0.02, MAT.grey, [-1.08, top + 0.1, -0.62]), box(0.8, 0.04, 0.12, 0.02, MAT.grey, [-1.28, top + 0.1, -0.36]), box(0.42, 0.06, 0.2, 0.03, MAT.ink, [-0.05, top + 0.11, -0.12]))
    A.fns = Array.from({ length: 5 }, (_, i) => { const m = box(0.46, 0.46, 0.46, 0.09, MAT.white.clone(), [-1.62 + i * 0.66, top + 0.23, 0.95]); g.add(m); return m })
  }
  { // ElevenLabs: a voice
    const g = A.plates[2]
    A.bars = Array.from({ length: 13 }, (_, i) => { const m = mesh(new THREE.CapsuleGeometry(0.085, 1, 8, 18), i === 6 ? MAT.orange : MAT.ink, [-1.9 + i * 0.25, top, 0.0]); g.add(m); return m })
  }
  { // Twilio: a line
    const g = A.plates[3], h = (A.mini = makeHandset(MAT.white, MAT.ink, MAT.white))
    h.scale.setScalar(0.62); h.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 0, 1), V(1, 0, 0), V(0, 1, 0))); h.position.set(-0.45, top + 0.48, 0.05); const lie = (A.miniPivot = new THREE.Group()); lie.add(h); g.add(lie)
  }

  // ---- End ----
  A.robotE = add(makeRobot(), [X.end + 4.3, 2.75, 0], [0, -0.34, 0], 1.12)

  // ---- The wire, from set to set ----
  const z = -2.6, y = 0.075
  const loop = (x, r = 0.75) => [[x - r * 1.6, y, z], [x + r * 0.2, y, z + r * 0.55], [x + r, y + 0.03, z - r * 0.3], [x, y + 0.13, z - r], [x - r, y + 0.13, z - r * 0.2], [x - r * 0.1, y + 0.02, z + r * 0.62], [x + r * 1.7, y, z]]
  const wire = (pts, n = 900) => { const c = route(pts, n, 0.075); scene.add(c.group); return c }
  A.w1 = wire([[X.title + 3.2, 2.2, -1.2], [X.title + 3.6, 1.4, -2.2], [X.title + 4.6, 0.2, z], [X.title + 6, y, z], ...loop(X.title + 11), ...loop(X.mission - 4), [X.mission + 1, y, z], [X.mission + 2.6, 0.12, -1.9], [X.mission + 3.1, 0.4, -0.7], [X.mission + 3.1, 0.9, -0.1]])
  A.w2 = wire([[X.mission + 3.1, 0.9, -0.1], [X.mission + 3.3, 0.35, -0.9], [X.mission + 4.2, y, z + 0.2], [X.mission + 6, y, z], ...loop(X.mission + 11.5), [X.call - 9, y, z], [X.call - 6, y, z], [X.call - 4.9, 0.3, -2.4], [X.call - 4.5, 1.4, -1.6], [X.call - 4.4, 2.2, -1.0]])
  A.w3 = wire([[X.call + 4.6, 1.0, -1.2], [X.call + 5.0, 0.3, -2.3], [X.call + 6.4, y, z], ...loop(X.call + 12), ...loop(X.result - 5), [X.result + 1, y, z], [X.result + 2.6, 0.12, -1.9], [X.result + 3.1, 0.4, -0.7], [X.result + 3.1, 0.9, -0.1]])
  A.w4 = wire([[X.result + 3.1, 0.9, -0.1], [X.result + 3.3, 0.35, -0.9], [X.result + 4.2, y, z + 0.2], [X.result + 6, y, z], ...loop(X.result + 11), [X.retry - 9, y, z], [X.retry - 7.6, y, z + 0.8], [X.retry - 7.6, y, 0.1]])
  const sx = STACK.x + 1.36, sz = 1.0
  A.w5 = wire([[X.retry - 9, y, z], [X.retry - 6.5, y, z - 0.1], [X.retry, y, z], [X.retry + 6, y, z], [X.retry + 9, y, z], ...loop(X.retry + 14), [X.hood - 7, y, z + 0.4], [X.hood - 3, y, 0.4], [X.hood - 1.2, 0.09, sz], [X.hood - 0.1, 0.28, sz], [sx - 0.5, 0.28, sz], [sx, 0.7, sz], [sx, 1.4, sz], [sx, 3.5, sz], [sx, 5.6, sz], [sx, 6.6, sz]], 1200); A.w5.knob = true
  A.w6 = wire([[sx + 0.2, 0.28, 0.5], [sx + 1.2, 0.2, 0.3], [sx + 2.6, y, -0.4], [sx + 5, y, z], ...loop(X.hood + 13), [X.end - 5, y, z], [X.end + 2, y, z], [X.end + 3.6, 0.2, -2.3], [X.end + 4.2, 1.2, -1.7], [X.end + 4.3, 2.3, -1.0]])
  A.spark = V(0, 0, 0)
}

// ---------------------------------------------------------------- camera
// Each shot: camera position and target at its start and end, relative to its set (slow drift in between)
const SHOTS = [
  { a: 0, b: 6.35, x: X.title, p0: [0.4, 3.4, 15.2], p1: [0.1, 3.4, 14.2], g0: [-0.55, 3.35, 0], g1: [-0.55, 3.35, 0] },
  { a: 7.35, b: 13.7, x: X.title, p0: [-0.6, 3.2, 17.8], p1: [0.5, 3.4, 16.8], g0: [-0.35, 3.15, 0], g1: [-0.35, 3.15, 0] },
  { a: 15.1, b: 23.75, x: X.mission, p0: [-1.6, 4.4, 18.2], p1: [0.4, 4.1, 17.2], g0: [-0.6, 3.62, 0], g1: [-0.5, 3.62, 0] },
  { a: 25.2, b: 46.5, x: X.call, p0: [-1.2, 4.1, 23.4], p1: [1.0, 3.9, 22.2], g0: [0, 2.95, 0], g1: [0, 2.95, 0] },
  { a: 47.9, b: 54.85, x: X.result, p0: [1.4, 4.3, 18.0], p1: [-0.8, 4.1, 17.4], g0: [-0.6, 3.62, 0], g1: [-0.6, 3.62, 0] },
  { a: 56.3, b: 66.05, x: X.retry, p0: [-1.5, 17.6, 14.2], p1: [1.3, 17.0, 14.4], g0: [0, 0.6, -1.55], g1: [0, 0.6, -1.55] },
  { a: 67.6, b: 77.85, x: X.hood, p0: [-3.4, 12.6, 20.6], p1: [-0.8, 12.0, 20.4], g0: [0.55, 3.3, 0], g1: [0.55, 3.3, 0] },
  { a: 79.4, b: 92, x: X.end, p0: [0.4, 3.7, 18.2], p1: [-0.4, 3.5, 17.2], g0: [0.0, 3.1, 0], g1: [0.0, 3.1, 0] },
]
const cp = V(0, 0, 0), cg = V(0, 0, 0)
function pose(i, t, p, g) {
  const s = SHOTS[i], k = (t - s.a) / (s.b - s.a) // not clamped: the drift goes on during the move
  const q = clamp(k, -0.25, 1.25)
  p.set(s.x + lerp(s.p0[0], s.p1[0], q), lerp(s.p0[1], s.p1[1], q), lerp(s.p0[2], s.p1[2], q))
  g.set(s.x + lerp(s.g0[0], s.g1[0], q), lerp(s.g0[1], s.g1[1], q), lerp(s.g0[2], s.g1[2], q))
}
const p2 = V(0, 0, 0), g2 = V(0, 0, 0)
function moveCamera(t) {
  let i = SHOTS.findIndex((s, n) => t < (SHOTS[n + 1]?.a ?? 1e9)); if (i < 0) i = SHOTS.length - 1
  pose(i, t, cp, cg)
  const n = SHOTS[i + 1]
  if (n && t > SHOTS[i].b) {
    const k = inOut(seg(t, SHOTS[i].b, n.a)); pose(i + 1, t, p2, g2)
    const far = Math.abs(n.x - SHOTS[i].x) > 1 ? Math.sin(Math.PI * k) * 2.2 : 0
    cp.lerp(p2, k); cg.lerp(g2, k); cp.z += far
  }
  camera.position.copy(cp); camera.lookAt(cg)
}

// ---------------------------------------------------------------- animation
const lit = (t) => ease(t, T.light - 0.05, T.light + 0.55, smooth) * (1 - ease(t, T.night + 0.1, T.night + 0.75, smooth)) // 0 night, 1 day
const vis = (o, on) => { o.visible = on }
const near = (t, a, b) => t > a && t < b
const c1 = new THREE.Color(COL.orange), c2 = new THREE.Color(COL.ink), c3 = new THREE.Color()
const v1 = V(0, 0, 0), v2 = V(0, 0, 0)

function animate(t) {
  moveCamera(t)
  const day = lit(t)

  // ---- Hook: a handset left hanging, swinging at every failed call ----
  const hookOn = t < 9.0
  vis(A.hook, hookOn); vis(A.hookCord.mesh, hookOn)
  if (hookOn) {
    let swing = 0.1 * Math.sin(t * 1.5) * Math.exp(-t * 0.05)
    for (const h of [2.1, 3.2, 4.3]) if (t > h) swing += 0.16 * Math.sin((t - h) * 5.2) * Math.exp(-(t - h) * 1.7)
    const rise = ease(t, 6.3, 8.0, inn) * 11
    const L = 3.75, ox = 3.35, oy = 9.3 + rise
    A.hook.rotation.order = "ZYX"
    A.hook.rotation.set(0, -0.9 + t * 0.34, swing)
    A.hook.scale.setScalar(0.98)
    const down = v1.set(Math.sin(swing), -Math.cos(swing), 0)
    const end = v2.set(ox, oy, 0).addScaledVector(down, L)
    A.hook.position.copy(end).addScaledVector(down, 2.28)
    coil(A.hookCord, V(ox, oy, 0), end, 25, 0.2, t * 0.2)
  }

  // ---- The agent wakes up: spark first, then the light ----
  const R = A.robot, on = near(t, 6.6, 16)
  vis(R, on)
  if (on) {
    const u = R.userData, body = t > T.light - 0.02
    u.head.visible = body
    const s = body ? back(seg(t, T.light - 0.02, T.light + 0.65)) : 0
    u.head.scale.setScalar(Math.max(0.001, body ? 0.72 + 0.28 * s : 1))
    const pop = back(seg(t, 7.35, 7.95)), pulse = 0.5 + 0.5 * Math.sin((t - 7.4) * 7)
    u.spark.scale.setScalar(Math.max(0.001, pop) * (body ? 1 : 1 + 0.22 * pulse))
    R.position.y = 2.75 + 0.07 * Math.sin(t * 1.7)
    R.rotation.y = -0.3 + 0.16 * Math.sin((t - 9) * 0.8) - ease(t, 13.2, 14.4) * -0.9
    R.rotation.z = 0.04 * Math.sin(t * 1.1)
    R.pose(t, { glow: body ? 0.25 : 0.9, winking: near(t, 11.4, 12.1) ? 1 : 0 })
    u.spark.getWorldPosition(A.spark)
  }

  // ---- Mission ----
  vis(A.phoneM, near(t, 13.4, 26))
  {
    const k = t - T.mission, press = ease(t, PRESS, PRESS + 0.1) * (1 - ease(t, PRESS + 0.1, PRESS + 0.5, out))
    A.phoneM.position.set(X.mission + 3.1, 3.72 + 0.05 * Math.sin(t * 1.3), -press * 0.35)
    A.phoneM.rotation.set(-0.03 + press * 0.03, -0.34 + k * 0.022, 0.0)
  }

  // ---- Call ----
  const callOn = near(t, 23, 49.2)
  for (const o of [A.robotC, A.desk, A.deskCord.mesh]) vis(o, callOn)
  if (callOn) {
    const l = LINES.find((q) => t >= q.a && t <= q.b), amp = l ? syllables(t) * Math.min(1, (t - l.a) * 8, (l.b - t) * 8) : 0
    const agent = l?.who === "a", human = l?.who === "h"
    A.robotC.position.y = 2.45 + 0.06 * Math.sin(t * 1.6)
    A.robotC.rotation.y = 0.5 + 0.05 * Math.sin(t * 0.7)
    // Nods while speaking, tilts its head while listening (blended, so that a change of speaker is never a jump)
    const turn = (who) => LINES.reduce((m, q) => (q.who === who ? Math.max(m, ease(t, q.a - 0.2, q.a + 0.25, smooth) * (1 - ease(t, q.b, q.b + 0.45, smooth))) : m), 0)
    A.robotC.rotation.z = turn("a") * 0.03 * Math.sin(t * 5) - turn("h") * 0.06
    A.robotC.pose(t, { talk: agent ? Math.max(0.07, amp) : 0, glow: 0.2 + (agent ? 0.5 * amp : 0), winking: near(t, 45.5, 46.2) ? 1 : 0 })

    // The phone rings, the handset lifts, then goes back down
    const ringing = near(t, RING.a, RING.b) && ((t - RING.a) % 1.1) < 0.72
    const shake = ringing ? Math.sin(t * 95) * 0.02 : 0
    A.desk.rotation.z = shake; A.desk.position.y = ringing ? 0.03 * Math.abs(Math.sin(t * 47)) : 0
    const L = A.desk.userData.lamp.material; L.emissive ??= new THREE.Color(); L.emissive.set(COL.orange); L.emissiveIntensity = ringing ? 0.8 : 0
    const up = ease(t, RING.up - 0.15, RING.up + 0.6) * (1 - ease(t, RING.down + 0.1, RING.down + 0.6))
    const slope = A.desk.userData.slope, h = A.deskHand
    // At rest: on the cradle, cups down. Lifted: upright, facing the agent
    h.scale.setScalar(lerp(0.72, 0.8, up))
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(slope, 0, 0))
    const rest = tilt.clone().multiply(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, -1, 0), V(0, 0, -1), V(1, 0, 0))))
    const low = V(-1.12, 0.62, 0).applyQuaternion(tilt).add(A.desk.userData.top.position)
    const lift = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, Math.PI + 0.62, 0.3 + (human ? 0.05 * amp : 0) + 0.03 * Math.sin(t * 1.4)))
    h.quaternion.slerpQuaternions(rest, lift, up)
    h.position.set(lerp(low.x, -1.35, up), lerp(low.y, 3.35, up) + 0.5 * Math.sin(Math.PI * up) + 0.05 * Math.sin(t * 1.5) * up, lerp(low.z, 0.7, up))
    A.desk.updateMatrixWorld(true)
    const from = h.localToWorld(V(-0.1, -2.35, 0)), to = A.desk.localToWorld(V(-1.75, 0.45, 1.3))
    const len = from.distanceTo(to)
    coil(A.deskCord, to, from, 20, 0.15 * clamp(len / 2, 0.5, 1), 0)
    const mouth = h.localToWorld(V(0.62, -1.72, 0)), mic = A.robotC.userData.head.localToWorld(V(-0.5, -1.35, 1.44))
    // The voice travels along the wire: colour and movement leave the speaker and reach the other side
    const reach = ease(t, 24.9, 25.5), leave = ease(t, 45.95, 46.3)
    vis(A.wave.mesh, reach > 0 && leave < 1)
    if (A.wave.mesh.visible) {
      const lag = 0.32
      const target = v1.lerpVectors(A.desk.localToWorld(V(-1.1, 2.3, 0.6)), mouth, up)
      const env = (s) => { let e = 0
        for (const x of LINES) { const d = x.who === "a" ? s : 1 - s, q = t - d * lag; if (q > x.a && q < x.b) e = syllables(q) * Math.min(1, (q - x.a) * 9, (x.b - q) * 9) }
        return e }
      const ringE = ringing ? 0.22 : 0
      A.wave.update((s, o) => {
        const w = Math.sin(Math.PI * s) ** 0.7, e = env(s)
        o.lerpVectors(mic, target, s)
        o.y += w * (-0.35 * (1 - e) + e * (0.62 * Math.sin(s * 34 - t * 20) + 0.38 * Math.sin(s * 57 + t * 13)) + ringE * Math.sin(s * 60 - t * 60) * 0.5)
        o.z += w * e * 0.3 * Math.sin(s * 23 + t * 9)
      }, (s) => {
        let c = 1
        for (const x of LINES) { const d = x.who === "a" ? s : 1 - s; if (t - d * lag > x.a - 0.08) c = x.who === "a" ? 1 : 0 }
        if (t > 45.6) c = 1
        return c3.lerpColors(c2, c1, c)
      })
      const n = A.wave.n, i0 = Math.floor(leave * n), i1 = Math.floor(reach * n)
      A.wave.geo.setDrawRange(i0 * A.wave.sides * 6, Math.max(0, i1 - i0) * A.wave.sides * 6)
    }
  }

  // ---- Result ----
  vis(A.phoneR, near(t, 46.4, 57))
  {
    const k = t - T.result, buzz = near(t, T.result + 1.45, T.result + 1.95) ? Math.sin(t * 120) * 0.012 : 0
    A.phoneR.position.set(X.result + 2.7 + buzz, 3.72 + 0.05 * Math.sin(t * 1.3), 0)
    A.phoneR.rotation.set(-0.03, -0.16 - k * 0.022, buzz)
    const c = back(seg(t, T.result + 1.7, T.result + 2.3)) * (t < 57 ? 1 : 0)
    vis(A.check, c > 0); A.check.scale.setScalar(Math.max(0.001, c) * 0.82)
    A.check.position.set(X.result + 4.75, 5.95 + 0.08 * Math.sin(t * 1.6), 1.1)
    A.check.rotation.set(0, -0.4 + 0.25 * Math.sin((t - T.result) * 0.9) + (1 - clamp(c)) * -2.4, 0.04 * Math.sin(t * 1.2))
  }

  // ---- Retry ----
  const retryOn = near(t, 54.4, 68.2)
  for (const k of A.keys) {
    vis(k.g, retryOn); if (!retryOn) continue
    const hit = k.hop?.t ?? 1e9, d = t - hit
    const press = d > 0 ? Math.exp(-d * 5) * Math.cos(d * 16) * 0.26 + 0.1 : 0
    const stop = HOPS.at(-1).t + 0.55
    const later = !k.hop ? ease(t, stop + (k.n - 4) * 0.05, stop + 0.45 + (k.n - 4) * 0.05) : 0
    k.g.position.y = -press - later * (KEY.h - 0.05)
    k.cap.material.color.set(COL.white)
    if (d > 0) k.cap.material.color.lerp(c3.set(k.hop.ok ? COL.green : COL.ink), seg(d, 0, 0.12))
    k.time.visible = d < 0.03 && later < 0.4; if (k.st) k.st.visible = d >= 0.03
  }
  vis(A.ball, near(t, 56.2, 68))
  if (A.ball.visible) {
    const r = 0.3, top = KEY.h + r, pts = [{ t: 57.1, x: X.retry - 7.6, y: r, z: 0.1 }, ...HOPS.map((h) => { const [x, z] = keyAt(h.d, h.k); return { t: h.t, x, y: top - 0.12, z: z - 0.3 } })]
    const last = pts.at(-1)
    let i = pts.findIndex((p, n) => t < (pts[n + 1]?.t ?? 1e9))
    const a = pts[i], b = pts[i + 1]
    A.ball.scale.set(1, 1, 1)
    if (t < pts[0].t) { const s = back(seg(t, 56.5, 57.0)); A.ball.position.set(a.x, r * s, a.z); A.ball.scale.setScalar(Math.max(0.001, s)) }
    else if (b) {
      const k = seg(t, a.t, b.t), hgt = i === 0 ? 1.9 : 1.55
      A.ball.position.set(lerp(a.x, b.x, k), lerp(a.y, b.y, k) + 4 * hgt * k * (1 - k), lerp(a.z, b.z, k))
      const q = Math.max(0, 1 - Math.min(k, 1 - k) * 14) * 0.24; A.ball.scale.set(1 + q * 0.6, 1 - q, 1 + q * 0.6)
    } else {
      // Answered: small bounces, then rest
      const d = t - last.t, bounce = Math.abs(Math.sin(d * 7.5)) * Math.exp(-d * 2.6) * 0.95
      A.ball.position.set(last.x, last.y + bounce + 0.02, last.z)
    }
  }

  // ---- Under the hood ----
  const hoodOn = near(t, 65.4, 80.2)
  A.plates.forEach((g, i) => {
    vis(g, hoodOn); if (!hoodOn) return
    const open = ease(t, 68.0 + (3 - i) * 0.08, 69.1 + (3 - i) * 0.08) * (1 - ease(t, 77.6, 78.5))
    const lvl = 3 - i
    g.position.set(STACK.x, 0.3 + lvl * lerp(0.44, STACK.gap, open) + 0.03 * Math.sin(t * 1.4 + i) * open, 0)
    g.rotation.y = -0.42 + 0.05 * Math.sin(t * 0.5)
    const inside = clamp(open * 1.6 - 0.5) // what lies on the plate rises once there is room
    g.children.forEach((c, n) => { if (n) { c.visible = inside > 0.02 } })
  })
  if (hoodOn) {
    const w = clamp((t - 72.5) / 2.6), total = w * 4
    // Each line: a quarter of the time to bring the pencil back, the rest to write
    const written = (i) => clamp((total - i - 0.25) / 0.75), startX = -1.45, lineZ = (i) => -0.72 + i * 0.42
    A.ink.forEach((l, i) => l.p.scale.set(Math.max(0.001, written(i)), 1, 1))
    const li = Math.min(3, Math.floor(total)), go = smooth(clamp((total - li) / 0.25)), from = li ? startX + A.ink[li - 1].w : startX
    const travel = Math.sin(Math.PI * go) * (li ? 0.22 : 0)
    A.pen.position.set((go < 1 ? lerp(from, startX, go) : startX + A.ink[li].w * written(li)) + 0.04, 0.3 + travel + 0.12 * ease(t, 75.1, 75.4), li ? lerp(lineZ(li - 1), lineZ(li), go) : lineZ(0))
    A.pen.rotation.set(0.35, 0, -0.55)
    A.fns.forEach((m, i) => { const p = (t - 71.5) * 2.6 - i, q = t > 71.5 ? clamp(1.5 - Math.abs(((p % 5) + 5) % 5 - 0.5) * 2.2) : 0; m.material.color.set(COL.white).lerp(c3.set(COL.orange), q); m.position.y = 0.44 + q * 0.16 })
    A.bars.forEach((b, i) => { const e = Math.sin(((i + 0.5) / 13) * Math.PI), v = t > 70.5 ? 0.25 + 0.75 * Math.abs(Math.sin(t * 6.2 + i * 1.7) * Math.cos(t * 2.9 - i * 0.8)) : 0.12; const h = lerp(0.12, 0.12 + 0.95 * e * v, seg(t, 70.5, 71.1)); b.scale.y = Math.max(0.12, h); b.position.y = 0.21 + 0.085 + h * 0.5 })
    const rg = near(t, 69.6, 70.6) || near(t, 74.6, 75.6) ? Math.sin(t * 60) * 0.05 : 0
    A.miniPivot.rotation.y = rg * 0.5; A.miniPivot.position.y = Math.abs(rg) * 0.8
  }

  // ---- End ----
  const endOn = t > 77.4
  vis(A.robotE, endOn)
  if (endOn) {
    A.robotE.position.y = 2.75 + 0.07 * Math.sin(t * 1.7)
    A.robotE.rotation.y = -0.34 + 0.1 * Math.sin((t - 79) * 0.8)
    A.robotE.rotation.z = 0.04 * Math.sin(t * 1.1)
    A.robotE.pose(t, { glow: lerp(0.9, 0.25, day), winking: near(t, 89.7, 90.9) ? 1 : 0 })
  }

  // ---- The wire runs ahead of the camera ----
  A.w1.grow(ease(t, 12.9, 15.2, smooth)); A.w2.grow(ease(t, PRESS + 0.2, 25.1, smooth))
  A.w3.grow(ease(t, 46.2, 48.1, smooth)); A.w4.grow(ease(t, 54.2, 56.5, smooth))
  { // On the floor first, then up through the plates; its head stays just above the top one
    const c = A.w5, foot = 0.55, up = lerp(foot, A.plates[0].position.y + 0.55, seg(t, 69.2, 72.6))
    c.foot ??= c.pts.findIndex((p) => p.y > foot) / c.n
    let i = Math.round(c.foot * c.n); while (i < c.n && c.pts[i].y < up) i++
    c.grow(t < 69.2 ? ease(t, 65.3, 67.75, smooth) * c.foot : i / c.n)
  }
  A.w6.grow(ease(t, 77.3, 79.6, smooth) * (1 - ease(t, T.night - 0.5, T.night + 0.6)))
  vis(A.w1.group, near(t, 12.9, 25)); vis(A.w2.group, near(t, 22, 49)); vis(A.w3.group, near(t, 46, 57)); vis(A.w4.group, near(t, 54, 68)); vis(A.w5.group, near(t, 65, 80.5)); vis(A.w6.group, t > 77)

  // ---- Light ----
  scene.environmentIntensity = lerp(0.13, 0.5, day)
  key.intensity = 1.55 * day; dome.intensity = 0.95 * day
  rimA.intensity = 5.5 * (1 - day); rimB.intensity = 3.2 * (1 - day); fill.intensity = lerp(0.35, 0.1, day)
  floorMat.opacity = 0.46 * day
  A.floor.visible = day > 0
  for (const [l, p] of [[rimA, [-9, 6, -7]], [rimB, [10, 1, -6]], [fill, [-4, 5, 12]]]) { l.position.set(cg.x + p[0], p[1], p[2]); l.target.position.set(cg.x + 2, 3, 0) }
}

const smp = V(0, 0, 0)
function placeLights(i, n) {
  const a = halton(i + 1, 2), b = halton(i + 1, 3), q = a * Math.PI * 2, r = Math.sqrt(b)
  key.target.position.set(cg.x + 0.5, 2, 0)
  smp.set(-6.5 + Math.cos(q) * r * 2.4, 15 + Math.sin(q) * r * 1.2, 8.5 + Math.sin(q) * r * 2.4)
  key.position.copy(key.target.position).add(smp)
  dome.target.position.copy(key.target.position)
  const a2 = halton(i + 1, 5) * Math.PI * 2, y = 0.55 + 0.45 * halton(i + 1, 7), s = Math.sqrt(1 - y * y)
  dome.position.copy(dome.target.position).add(smp.set(Math.cos(a2) * s, y, Math.sin(a2) * s).multiplyScalar(24))
}

// Screens are redrawn once per frame, then the 3D is rendered several times within the frame
// (time, light and pixel position all shift a little): motion blur, soft shadows and smooth edges.
export async function render(t, samples = 10) {
  // Twice as many while the camera travels or the light spreads
  if (SHOTS.some((s, i) => SHOTS[i + 1] && t > s.b && t < SHOTS[i + 1].a) || near(t, T.light - 0.1, T.light + 0.7) || near(t, T.night, T.night + 0.8)) samples *= 2
  if (near(t, 13.4, 26)) await A.scrM.draw(missionScreen(t))
  if (near(t, 46.4, 57)) await A.scrR.draw(resultScreen(t))
  renderer.setRenderTarget(accum); renderer.setClearColor(0x000000, 0); renderer.clear()
  addQuad.u.w.value = 1 / samples
  for (let i = 0; i < samples; i++) {
    const ts = Math.max(0, t + ((i + 0.5) / samples - 0.5) * (0.5 / FPS))
    const j = ((i * 7) % samples) + 1
    animate(ts)
    camera.setViewOffset(W, H, halton(j, 2) - 0.5, halton(j, 3) - 0.5, W, H)
    placeLights(i, samples)
    scene.updateMatrixWorld()
    if (ts > T.night - 1) A.robotE.userData.spark.getWorldPosition(A.spark)
    if (ts < T.light + 1.5 || ts > T.night - 1) { A.spark.project(camera); bg.u.c.value.set(A.spark.x * 0.5 + 0.5, A.spark.y * 0.5 + 0.5) }
    bg.u.r.value = ts < T.light - 0.05 ? -5 : inn(seg(ts, T.light - 0.05, T.light + 0.6)) * (1 - ease(ts, T.night, T.night + 0.7, out)) * 2300 + (ts >= T.light - 0.05 && ts < T.night + 0.7 ? 1 : -5)
    renderer.setRenderTarget(sub); renderer.clear()
    renderer.render(bg.s, quadCam); renderer.clearDepth(); renderer.render(scene, camera)
    renderer.setRenderTarget(accum); renderer.render(addQuad.s, quadCam)
  }
  renderer.setRenderTarget(null); renderer.render(outQuad.s, quadCam)
  camera.clearViewOffset(); animate(t); camera.updateMatrixWorld()
  renderer.getContext().finish()
}

// Screen position (pixels) of the right edge of each plate, for the HTML labels
export function plateAnchors() {
  return A.plates.map((g) => { g.updateMatrixWorld(); const p = g.localToWorld(V(2.3, 0, 0.2)).project(camera); return [(p.x * 0.5 + 0.5) * W, (-p.y * 0.5 + 0.5) * H] })
}
