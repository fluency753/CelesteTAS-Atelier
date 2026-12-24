// A .zip, written and read back. Enough for many small files with plain names.
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'

export type Packed = { name: string; data: Buffer; time?: string }

/** Two numbers of 16 bits: the time and the day, as MS-DOS wrote them. In UTC, for want of a time zone. */
function stamp(time = '1980-01-01T00:00:00Z') {
  const t = new Date(time)
  return [
    (t.getUTCHours() << 11) | (t.getUTCMinutes() << 5) | (t.getUTCSeconds() >> 1),
    ((t.getUTCFullYear() - 1980) << 9) | ((t.getUTCMonth() + 1) << 5) | t.getUTCDate(),
  ]
}
/** Numbers of 2 or 4 bytes, the lowest byte first. */
function bytes(...list: [size: 2 | 4, value: number][]) {
  const out = Buffer.alloc(list.reduce((n, [size]) => n + size, 0))
  let at = 0
  for (const [size, value] of list) at = out.writeUIntLE(value, at, size)
  return out
}

export function zip(files: Packed[]) {
  if (files.length > 0xffff) throw Error('Too many files for a .zip')
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const { name, data, time } of files) {
    const path = Buffer.from(name)
    const body = deflateRawSync(data, { level: 9 })
    const [hour, day] = stamp(time)
    // Version 2.0, names in UTF-8, deflate.
    const about = bytes(
      ...([20, 0x800, 8, hour, day] as const).map((v): [2, number] => [2, v]),
      ...([crc32(data), body.length, data.length] as const).map((v): [4, number] => [4, v]),
      [2, path.length],
      [2, 0],
    )
    parts.push(bytes([4, 0x04034b50]), about, path, body)
    list.push(bytes([4, 0x02014b50], [2, 20]), about, bytes([2, 0], [2, 0], [2, 0], [4, 0], [4, at]), path)
    at += 4 + about.length + path.length + body.length
  }
  const size = list.reduce((n, b) => n + b.length, 0)
  const n = files.length
  const end = bytes([4, 0x06054b50], [2, 0], [2, 0], [2, n], [2, n], [4, size], [4, at], [2, 0])
  return Buffer.concat([...parts, ...list, end])
}

/** Reads the list at the end, and checks every file against its sum. */
export function unzip(file: Buffer): Packed[] {
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]))
  if (end < 0) throw Error('Not a .zip')
  let at = file.readUInt32LE(end + 16)
  return Array.from({ length: file.readUInt16LE(end + 10) }, () => {
    const [sum, size, , name, extra, note] = [
      ...[16, 20, 24].map((n) => file.readUInt32LE(at + n)),
      ...[28, 30, 32].map((n) => file.readUInt16LE(at + n)),
    ]
    const from = file.readUInt32LE(at + 42)
    const start = from + 30 + file.readUInt16LE(from + 26) + file.readUInt16LE(from + 28)
    const data = inflateRawSync(file.subarray(start, start + size))
    const path = file.toString('utf8', at + 46, at + 46 + name)
    if (crc32(data) !== sum) throw Error(`${path} is damaged in the .zip`)
    at += 46 + name + extra + note
    return { name: path, data }
  })
}
