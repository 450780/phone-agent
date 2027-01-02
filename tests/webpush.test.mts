// Tests of the push encryption and signature. Nothing is sent.
import assert from "node:assert/strict"
import { createECDH, createPublicKey, verify } from "node:crypto"
import { authorization, encrypt } from "../server/lib/webpush.mts"

// Example of RFC 8291, appendix A
const body = encrypt("When I grow up, I want to be a watermelon", {
  p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
}, Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"), Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"))
assert.equal(body.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")
console.log("✓ encryption: same bytes as the example of RFC 8291")

const pair = createECDH("prime256v1")
const publicKey = pair.generateKeys("base64url"), privateKey = pair.getPrivateKey("base64url")
const header = authorization("https://web.push.apple.com/abc", { subject: "https://example.org", publicKey, privateKey }, 1_800_000_000_000)
const [, head, claims, signature] = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=[\w-]+$/.exec(header)!
assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url").toString()), { aud: "https://web.push.apple.com", exp: 1_800_043_200, sub: "https://example.org" })
const point = Buffer.from(publicKey, "base64url")
const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } })
assert.ok(verify("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")))
console.log("✓ signature: valid for the public key")
