/**
 * iPhones can't play .opus files: the sound is Opus, which they do play, but it comes in an "Ogg"
 * wrapper, which they don't. This takes the same sound, untouched, out of the Ogg wrapper and puts
 * it in Apple's own CAF wrapper, which Safari plays (the same thing `ffmpeg -c copy song.caf` does).
 * Nothing is converted, so nothing is lost; it takes a moment even for a long song.
 */

/** Samples (at 48 kHz) in one Opus packet, from its first byte or two (RFC 6716, section 3.1). */
export function opusPacketFrames(packet: Uint8Array): number {
  if (!packet.length) return 0
  const toc = packet[0]
  const config = toc >> 3
  let size: number
  if (config < 12) size = [480, 960, 1920, 2880][config % 4]
  else if (config < 16) size = [480, 960][config % 2]
  else size = [120, 240, 480, 960][config % 4]
  const code = toc & 3
  const count = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 0x3f : 2
  return size * count
}

interface OggOpus {
  channels: number
  preSkip: number
  packets: Uint8Array[]
  /** The last page's position: samples from the very start, counting the pre-skip. */
  lastGranule: number
}

/** The Opus packets in an Ogg file (the first stream only), or null if it isn't Ogg Opus. */
export function readOggOpus(bytes: Uint8Array): OggOpus | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const packets: Uint8Array[] = []
  let serial: number | null = null
  let parts: Uint8Array[] = []
  let lastGranule = 0
  let at = 0
  while (at + 27 <= bytes.length) {
    if (bytes[at] !== 0x4f || bytes[at + 1] !== 0x67 || bytes[at + 2] !== 0x67 || bytes[at + 3] !== 0x53) return packets.length ? done() : null
    const granuleLow = view.getUint32(at + 6, true)
    const granuleHigh = view.getInt32(at + 10, true)
    const pageSerial = view.getUint32(at + 14, true)
    const segments = bytes[at + 26]
    const table = at + 27
    let body = table + segments
    if (body > bytes.length) break
    const mine = serial === null || serial === pageSerial
    if (serial === null) serial = pageSerial
    for (let i = 0; i < segments; i++) {
      const len = bytes[table + i]
      if (mine) parts.push(bytes.subarray(body, Math.min(body + len, bytes.length)))
      body += len
      // A segment under 255 bytes ends a packet; 255 means it carries on.
      if (mine && len < 255) {
        packets.push(join(parts))
        parts = []
      }
    }
    if (mine && !(granuleHigh === -1 && granuleLow === 0xffffffff)) lastGranule = granuleHigh * 2 ** 32 + granuleLow
    at = body
  }
  return done()

  function done(): OggOpus | null {
    const head = packets[0]
    if (!head || head.length < 19 || ascii(head, 0, 8) !== 'OpusHead') return null
    const channels = head[9]
    const preSkip = head[10] | (head[11] << 8)
    // packets[1] is OpusTags (the details); the sound starts after it.
    return { channels, preSkip, packets: packets.slice(2).filter((p) => p.length), lastGranule }
  }
}

/** An .opus file as a CAF file (the same sound), or null if it isn't Ogg Opus. */
export function oggOpusToCaf(bytes: Uint8Array): Uint8Array | null {
  const ogg = readOggOpus(bytes)
  if (!ogg || !ogg.packets.length || !ogg.channels) return null
  const frames = ogg.packets.map(opusPacketFrames)
  const total = frames.reduce((a, b) => a + b, 0)
  const constant = frames.every((f) => f === frames[0]) ? frames[0] : 0
  const priming = Math.min(ogg.preSkip, total)
  // The real length: the last page's position, less the pre-skip (the end is trimmed to it).
  const valid = ogg.lastGranule > priming && ogg.lastGranule <= total ? ogg.lastGranule - priming : total - priming
  const remainder = Math.max(0, total - priming - valid)

  const table: number[] = []
  for (let i = 0; i < ogg.packets.length; i++) {
    berInt(table, ogg.packets[i].length)
    if (!constant) berInt(table, frames[i])
  }
  const dataBytes = ogg.packets.reduce((n, p) => n + p.length, 0)
  const layout = ogg.channels === 1 ? 0x00640001 : ogg.channels === 2 ? 0x00650002 : 0
  const size = 8 + (12 + 32) + (layout ? 12 + 12 : 0) + (12 + 24 + table.length) + (12 + 4 + dataBytes)
  const out = new Uint8Array(size)
  const v = new DataView(out.buffer)
  let at = 0
  const text = (t: string): void => {
    for (let i = 0; i < 4; i++) out[at + i] = t.charCodeAt(i)
    at += 4
  }
  const u16 = (n: number): void => {
    v.setUint16(at, n)
    at += 2
  }
  const u32 = (n: number): void => {
    v.setUint32(at, n)
    at += 4
  }
  const i64 = (n: number): void => {
    v.setBigInt64(at, BigInt(n))
    at += 8
  }
  const chunk = (type: string, length: number): void => {
    text(type)
    i64(length)
  }

  text('caff')
  u16(1)
  u16(0)
  chunk('desc', 32)
  v.setFloat64(at, 48000)
  at += 8
  text('opus')
  u32(0) // flags
  u32(0) // bytes per packet: they vary
  u32(constant) // samples per packet (0: they vary, and the packet table says each one)
  u32(ogg.channels)
  u32(0) // bits per channel
  if (layout) {
    chunk('chan', 12)
    u32(layout)
    u32(0)
    u32(0)
  }
  chunk('pakt', 24 + table.length)
  i64(ogg.packets.length)
  i64(valid)
  u32(priming)
  u32(remainder)
  out.set(table, at)
  at += table.length
  chunk('data', 4 + dataBytes)
  u32(0) // edit count
  for (const p of ogg.packets) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** CAF's way of writing a number: 7 bits a byte, the top bit set on all but the last. */
function berInt(out: number[], n: number): void {
  const bytes = [n & 0x7f]
  n = Math.floor(n / 128)
  while (n > 0) {
    bytes.unshift((n & 0x7f) | 0x80)
    n = Math.floor(n / 128)
  }
  out.push(...bytes)
}

function join(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const ascii = (b: Uint8Array, from: number, length: number): string => String.fromCharCode(...b.subarray(from, from + length))
