// Sends one Web Push message: encryption (RFC 8291, aes128gcm) and VAPID signature (RFC 8292).
// Written with node:crypto, so that the project has no dependency. Checked in tests with the example of RFC 8291.
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto"

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
export type Vapid = { subject: string; publicKey: string; privateKey: string }

const decode = (s: string) => Buffer.from(s, "base64url")
const hkdf = (salt: Buffer, key: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync("sha256", key, salt, info, length))

// privateKey and salt: only given by the tests
export function encrypt(text: string, keys: Subscription["keys"], privateKey?: Buffer, salt = randomBytes(16)): Buffer {
  const ecdh = createECDH("prime256v1")
  if (privateKey) ecdh.setPrivateKey(privateKey); else ecdh.generateKeys()
  const device = decode(keys.p256dh), own = ecdh.getPublicKey()
  const secret = hkdf(decode(keys.auth), ecdh.computeSecret(device), Buffer.concat([Buffer.from("WebPush: info\0"), device, own]), 32)
  const cipher = createCipheriv("aes-128-gcm", hkdf(salt, secret, "Content-Encoding: aes128gcm\0", 16), hkdf(salt, secret, "Content-Encoding: nonce\0", 12))
  // Header: salt, record size (4096), length of the public key, public key. A single record, ended by 0x02
  const header = Buffer.concat([salt, Buffer.from([0, 0, 16, 0, own.length]), own])
  return Buffer.concat([header, cipher.update(text, "utf8"), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()])
}

export function authorization(endpoint: string, vapid: Vapid, now = Date.now()): string {
  const point = decode(vapid.publicKey) // 0x04, x (32 bytes), y (32 bytes)
  const key = createPrivateKey({ format: "jwk", key: {
    kty: "EC", crv: "P-256", d: vapid.privateKey,
    x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33, 65).toString("base64url"),
  } })
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: vapid.subject }
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")
  return `vapid t=${unsigned}.${signature}, k=${vapid.publicKey}`
}

// Throws an error with statusCode and body when the push service refuses (404 and 410: subscription expired)
export async function sendNotification(sub: Subscription, text: string, vapid: Vapid) {
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      authorization: authorization(sub.endpoint, vapid),
      "content-encoding": "aes128gcm", "content-type": "application/octet-stream",
      ttl: "86400", urgency: "high",
    },
    body: new Uint8Array(encrypt(text, sub.keys)),
    signal: AbortSignal.timeout(5000),
  })
  const body = await res.text()
  if (!res.ok) throw Object.assign(new Error(`Push service: HTTP ${res.status}`), { statusCode: res.status, body })
}
