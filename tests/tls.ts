// A certificate authority for the tests, and a server on this computer that it vouches for. node:crypto can
// sign, but it cannot write a certificate, so that is put together here: X.509 in DER.
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'

const tlv = (tag: number, ...parts: (Buffer | number[])[]) => {
  const inside = Buffer.concat(parts.map((p) => Buffer.from(p as Buffer)))
  const n = inside.length
  const size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]
  return Buffer.concat([Buffer.from([tag, ...size]), inside])
}
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts)
const oid = (s: string) => {
  const [a, b, ...rest] = s.split('.').map(Number)
  const long = (n: number): number[] => (n < 128 ? [n] : [...long(n >> 7).map((x) => x | 128), n & 127])
  // Every group of seven bits but the last says that more is coming.
  return tlv(6, [a * 40 + b, ...rest.flatMap(long)])
}
const bits = (b: Buffer) => tlv(3, [0], b)
const when = (d: Date) => tlv(0x17, Buffer.from(d.toISOString().replace(/^..|[-:T]|\.\d+/g, '')))
const named = (name: string) => seq(tlv(0x31, seq(oid('2.5.4.3'), tlv(12, Buffer.from(name)))))
const ECDSA = seq(oid('1.2.840.10045.4.3.2'))
const extension = (id: string, value: Buffer) => seq(oid(id), tlv(4, value))
const pem = (what: string, der: Buffer) =>
  `-----BEGIN ${what}-----\n${der.toString('base64').replace(/.{64}(?=.)/g, '$&\n')}\n-----END ${what}-----\n`

function certificate(name: string, key: KeyObject, by: { name: string; key: KeyObject }, more: Buffer) {
  const DAY = 86400e3
  const body = seq(
    tlv(0xa0, tlv(2, [2])),
    tlv(2, [1], randomBytes(8)),
    ECDSA,
    named(by.name),
    seq(when(new Date(Date.now() - DAY)), when(new Date(Date.now() + 365 * DAY))),
    named(name),
    key.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(more)),
  )
  return pem('CERTIFICATE', seq(body, ECDSA, bits(sign('sha256', body, by.key))))
}
const pair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' })

/** `ca`: what a client has to trust. `cert` and `key`: for a server called localhost. */
export function authority(name = 'Test CA') {
  const [own, server] = [pair(), pair()]
  const by = { name, key: own.privateKey }
  const isCa = extension('2.5.29.19', seq(tlv(1, [255])))
  const names = extension('2.5.29.17', seq(tlv(0x82, Buffer.from('localhost')), tlv(0x87, [127, 0, 0, 1])))
  return {
    ca: certificate(name, own.publicKey, by, isCa),
    cert: certificate('localhost', server.publicKey, by, names),
    key: server.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
  }
}
