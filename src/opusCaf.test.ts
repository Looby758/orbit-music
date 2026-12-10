import { describe, expect, it } from 'vitest'
import { oggOpusToCaf, opusPacketFrames, readOggOpus } from './opusCaf'

/** A tiny Ogg page holding the given packets. */
function page(packets: Uint8Array[], granule: number, serial = 1): Uint8Array {
  const table: number[] = []
  for (const p of packets) {
    let n = p.length
    while (n >= 255) {
      table.push(255)
      n -= 255
    }
    table.push(n)
  }
  const body = packets.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(27 + table.length + body)
  const v = new DataView(out.buffer)
  out.set([0x4f, 0x67, 0x67, 0x53])
  v.setUint32(6, granule, true)
  v.setUint32(14, serial, true)
  out[26] = table.length
  out.set(table, 27)
  let at = 27 + table.length
  for (const p of packets) {
    out.set(p, at)
    at += p.length
  }
  return out
}

const head = (channels: number, preSkip: number): Uint8Array => {
  const h = new Uint8Array(19)
  h.set([...'OpusHead'].map((c) => c.charCodeAt(0)))
  h[8] = 1
  h[9] = channels
  h[10] = preSkip & 255
  h[11] = preSkip >> 8
  return h
}
const tags = new Uint8Array([...'OpusTags'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0, 0, 0, 0, 0]))
// CELT, 20 ms, one frame (config 31, code 0): 960 samples.
const packet = (n: number, fill: number): Uint8Array => new Uint8Array(n).fill(fill).map((x, i) => (i === 0 ? 0xf8 : x))

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

describe('opus packets', () => {
  it('knows how long a packet is', () => {
    expect(opusPacketFrames(new Uint8Array([0xf8]))).toBe(960) // CELT 20 ms
    expect(opusPacketFrames(new Uint8Array([0xf9]))).toBe(1920) // two frames
    expect(opusPacketFrames(new Uint8Array([0x03, 0x03]))).toBe(1440) // SILK 10 ms × 3
  })
})

describe('Ogg Opus into CAF', () => {
  const big = packet(600, 7) // carries on across segments (255 + 255 + 90)
  const file = concat(page([head(2, 312)], 0), page([tags], 0), page([packet(100, 1), big], 1920), page([packet(50, 2)], 2500))

  it('reads the packets out of the Ogg pages', () => {
    const ogg = readOggOpus(file)!
    expect(ogg.channels).toBe(2)
    expect(ogg.preSkip).toBe(312)
    expect(ogg.packets.map((p) => p.length)).toEqual([100, 600, 50])
    expect(ogg.packets[1]).toEqual(big)
    expect(ogg.lastGranule).toBe(2500)
  })

  it('writes a CAF file with the same sound', () => {
    const caf = oggOpusToCaf(file)!
    const v = new DataView(caf.buffer)
    const text = (at: number): string => String.fromCharCode(...caf.subarray(at, at + 4))
    expect(text(0)).toBe('caff')
    expect(text(8)).toBe('desc')
    expect(text(28)).toBe('opus')
    expect(v.getUint32(40)).toBe(960) // samples per packet
    expect(v.getUint32(44)).toBe(2) // channels
    expect(text(52)).toBe('chan')
    expect(text(76)).toBe('pakt')
    expect(Number(v.getBigInt64(88))).toBe(3) // packets
    expect(Number(v.getBigInt64(96))).toBe(2500 - 312) // real length
    expect(v.getUint32(104)).toBe(312) // pre-skip
    expect(v.getUint32(108)).toBe(3 * 960 - 2500) // trimmed off the end
    expect([...caf.subarray(112, 116)]).toEqual([100, 0x84, 0x58, 50]) // 100, 600, 50
    expect(text(116)).toBe('data')
    expect(caf.subarray(132)).toEqual(concat(packet(100, 1), big, packet(50, 2)))
  })

  it('leaves files that aren’t Ogg Opus alone', () => {
    expect(oggOpusToCaf(new Uint8Array([1, 2, 3, 4]))).toBeNull()
    expect(oggOpusToCaf(page([new Uint8Array(19)], 0))).toBeNull()
  })
})
