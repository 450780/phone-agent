// Every object of the film, modelled in code (no imported file).
import * as THREE from "three"
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js"
import { clamp, lerp } from "./util.js"

export const COL = { ink: 0x0f0f0e, white: 0xe4e4e0, orange: 0xff4d12, green: 0x1f9d5b, grey: 0xbdbdb8 }
const std = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.46, metalness: 0, clearcoat: 0.25, clearcoatRoughness: 0.5, ...o })
export const MAT = {
  ink: std(COL.ink, { roughness: 0.4, clearcoat: 0.4, clearcoatRoughness: 0.35 }),
  white: std(COL.white, { roughness: 0.55 }),
  grey: std(COL.grey),
  orange: std(COL.orange, { roughness: 0.5, emissive: COL.orange, emissiveIntensity: 0.12 }),
  green: std(COL.green, { roughness: 0.45 }),
  hole: std(0x050505, { roughness: 0.9, clearcoat: 0 }),
  face: new THREE.MeshBasicMaterial({ color: 0xf7f7f4 }),
}

export const mesh = (geo, mat, p = [0, 0, 0], r = [0, 0, 0], shadow = true) => {
  const m = new THREE.Mesh(geo, mat)
  m.position.set(...p); m.rotation.set(...r)
  m.castShadow = shadow; m.receiveShadow = shadow
  return m
}
export const box = (w, h, d, r, mat, p, rot) => mesh(new RoundedBoxGeometry(w, h, d, 6, r), mat, p, rot)

// Cylinder with rounded edges, axis Y
export function puck(radius, height, round, segments = 48) {
  const pts = [new THREE.Vector2(0, -height / 2)]
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2); pts.push(new THREE.Vector2(radius - round + Math.cos(a) * round, -height / 2 + round + Math.sin(a) * round)) }
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * (Math.PI / 2); pts.push(new THREE.Vector2(radius - round + Math.cos(a) * round, height / 2 - round + Math.sin(a) * round)) }
  pts.push(new THREE.Vector2(0, height / 2))
  return new THREE.LatheGeometry(pts, segments)
}

// ---- Smooth organic shapes: signed distance function → mesh (naive surface nets) ----
function meshSdf(f, min, max, cell) {
  const n = min.map((a, i) => Math.ceil((max[i] - a) / cell) + 1)
  const id = (x, y, z) => x + n[0] * (y + n[1] * z)
  const v = new Float32Array(n[0] * n[1] * n[2])
  for (let z = 0; z < n[2]; z++) for (let y = 0; y < n[1]; y++) for (let x = 0; x < n[0]; x++)
    v[id(x, y, z)] = f(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell)
  const pos = [], nor = [], idx = [], at = new Int32Array(v.length).fill(-1)
  const C = [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]]
  const E = [[0,1],[2,3],[4,5],[6,7],[0,2],[1,3],[4,6],[5,7],[0,4],[1,5],[2,6],[3,7]]
  for (let z = 0; z < n[2] - 1; z++) for (let y = 0; y < n[1] - 1; y++) for (let x = 0; x < n[0] - 1; x++) {
    const d = C.map((c) => v[id(x + c[0], y + c[1], z + c[2])])
    if (d.every((k) => k > 0) || d.every((k) => k <= 0)) continue
    let s = [0, 0, 0], k = 0
    for (const [a, b] of E) if ((d[a] > 0) !== (d[b] > 0)) { const m = d[a] / (d[a] - d[b]); for (let i = 0; i < 3; i++) s[i] += C[a][i] + (C[b][i] - C[a][i]) * m; k++ }
    let p = [min[0] + (x + s[0] / k) * cell, min[1] + (y + s[1] / k) * cell, min[2] + (z + s[2] / k) * cell]
    const e = cell * 0.35
    let g
    for (let i = 0; i < 2; i++) { // pull the vertex onto the surface
      g = [f(p[0] + e, p[1], p[2]) - f(p[0] - e, p[1], p[2]), f(p[0], p[1] + e, p[2]) - f(p[0], p[1] - e, p[2]), f(p[0], p[1], p[2] + e) - f(p[0], p[1], p[2] - e)]
      const l = Math.hypot(...g) || 1; g = g.map((q) => q / l)
      const dist = f(...p); p = p.map((q, j) => q - g[j] * dist * 0.9)
    }
    at[id(x, y, z)] = pos.length / 3; pos.push(...p); nor.push(...g)
  }
  const quad = (a, b, c, d, flip) => flip ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c)
  for (let z = 1; z < n[2] - 1; z++) for (let y = 1; y < n[1] - 1; y++) for (let x = 1; x < n[0] - 1; x++) {
    const o = v[id(x, y, z)] > 0
    if (o !== v[id(x + 1, y, z)] > 0) quad(at[id(x, y - 1, z - 1)], at[id(x, y, z - 1)], at[id(x, y - 1, z)], at[id(x, y, z)], o)
    if (o !== v[id(x, y + 1, z)] > 0) quad(at[id(x - 1, y, z - 1)], at[id(x - 1, y, z)], at[id(x, y, z - 1)], at[id(x, y, z)], o)
    if (o !== v[id(x, y, z + 1)] > 0) quad(at[id(x - 1, y - 1, z)], at[id(x, y - 1, z)], at[id(x - 1, y, z)], at[id(x, y, z)], o)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3))
  geo.setIndex(idx)
  return geo
}
const smin = (a, b, k) => { const h = clamp(0.5 + (0.5 * (b - a)) / k); return lerp(b, a, h) - k * h * (1 - h) }

// Telephone handset. Handle along Y, cups facing +X, earpiece on top.
let handsetGeo
export function makeHandset(body = MAT.ink, plate = MAT.white, dots = MAT.hole) {
  const TILT = 0.2
  if (!handsetGeo) {
    const P = [[-0.02, -1.62], [-0.98, 0], [-0.02, 1.62]]
    const pts = Array.from({ length: 21 }, (_, i) => { const u = i / 20, w = 1 - u; return [0, 1].map((k) => w * w * P[0][k] + 2 * w * u * P[1][k] + u * u * P[2][k]) })
    const handle = (x, y, z) => {
      let best = 1e9
      for (let i = 0; i < 20; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[i + 1], dx = bx - ax, dy = by - ay
        const h = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))
        best = Math.min(best, Math.hypot((x - ax - dx * h) * 1.12, (y - ay - dy * h) * 1.12, z * 0.84))
      }
      return (best - 0.36) / 1.12
    }
    const cup = (x, y, z, s) => {
      const c = Math.cos(TILT * s), k = Math.sin(TILT * s), X = x - 0.24, Y = y - 1.72 * s
      const u = X * c - Y * k, w = X * k + Y * c // along and across the axis of the cup
      const r = Math.hypot(w, z) - 0.76 + 0.17, h = Math.abs(u) - 0.33 + 0.17
      return Math.min(Math.max(r, h), 0) + Math.hypot(Math.max(r, 0), Math.max(h, 0)) - 0.17
    }
    handsetGeo = meshSdf((x, y, z) => smin(handle(x, y, z), smin(cup(x, y, z, 1), cup(x, y, z, -1), 0.02), 0.42), [-1.2, -2.8, -1.1], [1.0, 2.8, 1.1], 0.052)
  }
  const g = new THREE.Group()
  g.add(mesh(handsetGeo, body))
  for (const s of [1, -1]) {
    const c = new THREE.Group()
    c.position.set(0.24, 1.72 * s, 0); c.rotation.z = -TILT * s
    c.add(mesh(puck(0.55, 0.1, 0.04), plate, [0.33, 0, 0], [0, 0, -Math.PI / 2]))
    const dot = new THREE.CylinderGeometry(0.044, 0.044, 0.04, 14)
    const holes = s > 0 ? [[0, 0], ...ring(6, 0.17), ...ring(12, 0.34)] : [[0, 0], ...ring(6, 0.2)]
    for (const [a, b] of holes) c.add(mesh(dot, dots, [0.372, a, b], [0, 0, -Math.PI / 2], false))
    g.add(c)
  }
  return g
}
const ring = (n, r) => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * 2 * Math.PI) * r, Math.sin((i / n) * 2 * Math.PI) * r])

// ---- Cables ----
// Tube whose centre line can change at every frame. path(s) → Vector3; colour(s) → THREE.Color (optional)
export class Cable {
  constructor(n, radius, mat, sides = 10, colours = false) {
    Object.assign(this, { n, radius, sides, colours })
    const g = (this.geo = new THREE.BufferGeometry()), c = (n + 1) * (sides + 1)
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(c * 3), 3).setUsage(THREE.DynamicDrawUsage))
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(c * 3), 3).setUsage(THREE.DynamicDrawUsage))
    if (colours) g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(c * 3), 3).setUsage(THREE.DynamicDrawUsage))
    const idx = []
    for (let i = 0; i < n; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; idx.push(a, a + 1, b, b, a + 1, b + 1) }
    g.setIndex(idx)
    this.mesh = new THREE.Mesh(g, colours ? Object.assign(mat.clone(), { vertexColors: true, color: new THREE.Color(1, 1, 1) }) : mat)
    this.mesh.castShadow = this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    this.pts = Array.from({ length: n + 1 }, () => new THREE.Vector3())
  }
  // up: reference direction for the ring (function of s for coils)
  update(path, colour, up) {
    const { n, sides, radius, pts } = this, P = this.geo.attributes.position.array, N = this.geo.attributes.normal.array, K = this.geo.attributes.color?.array
    for (let i = 0; i <= n; i++) path(i / n, pts[i])
    const t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), prev = new THREE.Vector3(0, 0, 1)
    let o = 0
    for (let i = 0; i <= n; i++) {
      t.subVectors(pts[Math.min(n, i + 1)], pts[Math.max(0, i - 1)]).normalize()
      a.copy(up ? up(i / n) : prev).addScaledVector(t, -(up ? up(i / n) : prev).dot(t)).normalize()
      prev.copy(a); b.crossVectors(t, a)
      const col = K ? colour(i / n) : null
      for (let j = 0; j <= sides; j++) {
        const q = (j / sides) * Math.PI * 2, c = Math.cos(q), s = Math.sin(q)
        const x = a.x * c + b.x * s, y = a.y * c + b.y * s, z = a.z * c + b.z * s
        P[o] = pts[i].x + x * radius; P[o + 1] = pts[i].y + y * radius; P[o + 2] = pts[i].z + z * radius
        N[o] = x; N[o + 1] = y; N[o + 2] = z
        if (K) { K[o] = col.r; K[o + 1] = col.g; K[o + 2] = col.b }
        o += 3
      }
    }
    for (const k in this.geo.attributes) this.geo.attributes[k].needsUpdate = true
  }
  show(k) { this.geo.setDrawRange(0, Math.floor(clamp(k) * this.n) * this.sides * 6); this.mesh.visible = k > 0 }
}

// Coil around the segment A → B (telephone cord)
export function coil(cable, A, B, turns, r, phase = 0) {
  const ax = new THREE.Vector3().subVectors(B, A).normalize()
  const u = new THREE.Vector3(0, 0, 1).addScaledVector(ax, -ax.z).normalize(), w = new THREE.Vector3().crossVectors(ax, u)
  const radial = new THREE.Vector3()
  const dir = (s) => { const q = s * turns * Math.PI * 2 + phase; return radial.copy(u).multiplyScalar(Math.cos(q)).addScaledVector(w, Math.sin(q)) }
  cable.update((s, out) => out.lerpVectors(A, B, s).addScaledVector(dir(s), r * clamp(Math.min(s, 1 - s) * 22)), null, dir)
}

// Cable at rest following points; grows with show()
export function route(points, n, radius, mat = MAT.orange) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, "centripetal")
  curve.arcLengthDivisions = 800
  const c = new Cable(n, radius, mat)
  c.update((s, out) => curve.getPointAt(s, out))
  c.curve = curve
  c.tip = mesh(new THREE.SphereGeometry(radius * 1.9, 20, 14), mat)
  c.group = new THREE.Group(); c.group.add(c.mesh, c.tip)
  c.grow = (k) => { c.show(k); if (k > 0) curve.getPointAt(Math.floor(clamp(k) * n) / n, c.tip.position); c.tip.visible = k > 0; c.tip.scale.setScalar(k < 1 || c.knob ? 1 : 0.53) }
  return c
}

// ---- The agent: the robot of the app icon, with its headset ----
export function makeRobot() {
  const g = new THREE.Group(), head = new THREE.Group()
  g.add(head)
  head.add(box(3.1, 2.55, 2.4, 0.86, MAT.ink))
  for (const s of [1, -1]) head.add(mesh(puck(0.62, 0.5, 0.16), MAT.white, [1.64 * s, -0.02, 0], [0, 0, Math.PI / 2]))
  // Microphone arm, on the robot's right cheek
  const arm = new THREE.CatmullRomCurve3([[-1.72, -0.35, 0.1], [-1.72, -1.1, 0.55], [-1.3, -1.42, 1.1], [-0.72, -1.36, 1.42]].map((p) => new THREE.Vector3(...p)))
  head.add(mesh(new THREE.TubeGeometry(arm, 40, 0.07, 10), MAT.white))
  head.add(mesh(new THREE.SphereGeometry(0.19, 24, 18), MAT.white, [-0.66, -1.35, 1.44]))
  // Antenna
  head.add(mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.62, 16), MAT.ink, [0, 1.52, 0]))
  const sparkMat = MAT.orange.clone(); sparkMat.emissive = new THREE.Color(COL.orange); sparkMat.emissiveIntensity = 0
  const spark = mesh(new THREE.SphereGeometry(0.24, 28, 20), sparkMat, [0, 1.98, 0])
  // Face
  const eye = new THREE.SphereGeometry(0.17, 24, 18)
  const eyes = [-0.52, 0.52].map((x) => { const e = mesh(eye, MAT.face, [x, 0.22, 1.15], [0, 0, 0], false); e.scale.z = 0.5; head.add(e); return e })
  const winkCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.22, -0.05, 0), new THREE.Vector3(0, 0.19, 0), new THREE.Vector3(0.22, -0.05, 0))
  const wink = mesh(new THREE.TubeGeometry(winkCurve, 20, 0.055, 10), MAT.face, [0.52, 0.2, 1.2], [0, 0, 0], false)
  const smileCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.36, 0, 0), new THREE.Vector3(0, -0.32, 0.03), new THREE.Vector3(0.36, 0, 0))
  const smile = mesh(new THREE.TubeGeometry(smileCurve, 24, 0.055, 10), MAT.face, [0, -0.36, 1.2], [0, 0, 0], false)
  const mouth = mesh(new THREE.SphereGeometry(0.3, 28, 20), MAT.face, [0, -0.42, 1.12], [0, 0, 0], false)
  head.add(wink, smile, mouth)
  g.add(spark)
  g.userData = { head, spark, sparkMat, eyes, wink, smile, mouth }
  // talk 0..1, wink 0..1 (one eye), blink from t
  g.pose = (t, { talk = 0, winking = 0, glow = 0 } = {}) => {
    const b = ((t * 0.31) % 1), blink = b < 0.035 ? Math.abs(b / 0.0175 - 1) : 1
    eyes[0].scale.set(1, Math.max(0.08, blink), 0.5)
    eyes[1].scale.set(1, Math.max(0.08, blink * (1 - winking)), 0.5)
    eyes[1].visible = winking < 0.75; wink.visible = !eyes[1].visible
    const open = talk > 0.06
    smile.visible = !open; mouth.visible = open
    mouth.scale.set(1.0 - talk * 0.25, 0.22 + talk * 0.75, 0.42)
    sparkMat.emissiveIntensity = glow
  }
  g.pose(0.5)
  return g
}

// ---- Mobile phone with an HTML screen ----
export function makePhone(texture) {
  const g = new THREE.Group(), W = 3.5, H = 7.2, D = 0.5
  g.add(mesh(roundedPlate(W, H, D, 0.62, 0.12), MAT.ink))
  const w = 3.12, h = (w * 1280) / 590
  const shape = roundedShape(w, h, 0.42), geo = new THREE.ShapeGeometry(shape, 12), uv = geo.attributes.uv, p = geo.attributes.position
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5)
  const screen = mesh(geo, new THREE.MeshBasicMaterial({ map: texture }), [0, 0, D / 2 + 0.012], [0, 0, 0], false)
  g.add(screen)
  g.add(mesh(new THREE.CapsuleGeometry(0.05, 0.42, 6, 12), MAT.ink, [0, h / 2 - 0.24, D / 2 + 0.01], [0, 0, Math.PI / 2], false))
  return g
}
export function roundedShape(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0)
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2)
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI)
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5)
  return s
}
// Plate in the XY plane, thickness along Z, bevelled
export function roundedPlate(w, h, d, r, bevel = 0.08) {
  const g = new THREE.ExtrudeGeometry(roundedShape(w - 2 * bevel, h - 2 * bevel, Math.max(0.01, r - bevel)), { depth: d - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 6, curveSegments: 14 })
  g.translate(0, 0, -(d - 2 * bevel) / 2)
  return g
}

// ---- Desk telephone of the person called ----
export function makeDeskPhone(digits) {
  const g = new THREE.Group()
  // Side profile (Z forward, Y up), extruded along X
  const s = new THREE.Shape()
  s.moveTo(-1.75, 0.1); s.lineTo(1.75, 0.1); s.lineTo(1.75, 0.42); s.lineTo(-1.75, 1.75); s.closePath()
  const body = new THREE.ExtrudeGeometry(s, { depth: 4.0, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.16, bevelSegments: 8 })
  body.translate(0, 0, -2.0); body.rotateY(-Math.PI / 2)
  g.add(mesh(body, MAT.white))
  const top = new THREE.Group() // plane of the keys
  const slope = Math.atan2(1.75 - 0.42, 3.5)
  top.position.set(0, (0.42 + 1.75) / 2 + 0.16 / Math.cos(slope) - 0.005, 0); top.rotation.x = slope
  g.add(top)
  const keys = []
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const k = new THREE.Group()
    k.position.set(0.3 + c * 0.62, 0.05, -0.92 + r * 0.62)
    k.add(box(0.48, 0.2, 0.46, 0.09, MAT.ink))
    const cap = new THREE.PlaneGeometry(0.36, 0.36), uv = cap.attributes.uv
    for (let i = 0; i < 4; i++) uv.setXY(i, (uv.getX(i) + c) / 3, (uv.getY(i) + 3 - r) / 4)
    k.add(mesh(cap, new THREE.MeshBasicMaterial({ map: digits, transparent: true }), [0, 0.103, 0], [-Math.PI / 2, 0, 0], false))
    top.add(k); keys.push(k)
  }
  // Cradle
  for (const z of [-1.18, 1.18]) top.add(box(1.0, 0.3, 0.62, 0.13, MAT.white, [-1.12, 0.06, z]))
  const lamp = mesh(new THREE.SphereGeometry(0.11, 18, 12), MAT.orange.clone(), [1.55, 0.03, -1.45])
  lamp.scale.y = 0.6; top.add(lamp)
  g.userData = { keys, top, lamp, slope }
  return g
}

export function makeCheck() {
  const c = new THREE.CurvePath()
  const a = new THREE.Vector3(-0.72, 0.02, 0), b = new THREE.Vector3(-0.18, -0.55, 0), d = new THREE.Vector3(0.85, 0.66, 0)
  c.add(new THREE.LineCurve3(a, b)); c.add(new THREE.LineCurve3(b, d))
  const g = new THREE.Group()
  for (const [p, q] of [[a, b], [b, d]]) {
    const m = mesh(new THREE.CapsuleGeometry(0.2, p.distanceTo(q), 10, 24), MAT.green)
    m.position.lerpVectors(p, q, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(q, p).normalize())
    g.add(m)
  }
  return g
}
