/**
 * Song details from the start of AAC (.m4a) and Opus (.opus / .ogg) files, the way Orbit on the
 * computer writes them: MP4's "ilst" items, and Ogg's comment packet (with the cover as a
 * METADATA_BLOCK_PICTURE). Like id3.ts, only the start of a file is needed.
 */
import type { SongTags } from './id3'

const int32 = (b: Uint8Array, at: number): number => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0
const le32 = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0
const ascii = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n))
const utf8 = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b).replace(/\u0000+$/, '').trim()

export type TagFormat = 'mp3' | 'mp4' | 'ogg' | null

/** Which reader a file needs, from its name. */
export function tagFormat(name: string): TagFormat {
  const n = name.toLowerCase()
  if (n.endsWith('.mp3')) return 'mp3'
  if (n.endsWith('.m4a') || n.endsWith('.aac') || n.endsWith('.mp4')) return 'mp4'
  if (n.endsWith('.opus') || n.endsWith('.ogg') || n.endsWith('.oga')) return 'ogg'
  return null
}

// ---------- MP4 (.m4a) ----------

interface Box {
  type: string
  start: number
  /** Where its contents start. */
  body: number
  end: number
}

/** The boxes from `from` to `to` (stopping at one that runs past the bytes there are). */
function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = []
  let at = from
  while (at + 8 <= to) {
    let size = int32(b, at)
    const type = ascii(b, at + 4, 4)
    let body = at + 8
    if (size === 1 && at + 16 <= to) {
      // A 64-bit size (only the low part matters for anything at the start of a file).
      size = int32(b, at + 12)
      body = at + 16
    } else if (size === 0) size = to - at
    if (size < 8) break
    out.push({ type, start: at, body, end: at + size })
    at += size
  }
  return out
}

/** How many bytes from the start hold the "moov" box (the details), or 0 if they're after the sound. */
export function mp4BytesNeeded(head: Uint8Array): number {
  let at = 0
  while (at + 8 <= head.length) {
    const size = int32(head, at)
    const type = ascii(head, at + 4, 4)
    if (type === 'moov') return at + size
    // The sound comes first: the details are at the end, too far to read.
    if (type === 'mdat' || size < 8) return 0
    at += size
  }
  return at + 65536
}

export function readMp4Tags(b: Uint8Array): SongTags {
  const out: SongTags = {}
  const moov = boxes(b, 0, b.length).find((x) => x.type === 'moov')
  if (!moov) return out
  const end = Math.min(moov.end, b.length)
  for (const box of boxes(b, moov.body, end)) {
    if (box.type === 'mvhd' && box.end <= b.length) {
      const v1 = b[box.body] === 1
      const scale = int32(b, box.body + (v1 ? 20 : 12))
      const length = v1 ? int32(b, box.body + 24) * 2 ** 32 + int32(b, box.body + 28) : int32(b, box.body + 16)
      if (scale) out.durationMs = Math.round((length / scale) * 1000)
    }
    if (box.type !== 'udta') continue
    const meta = boxes(b, box.body, Math.min(box.end, b.length)).find((x) => x.type === 'meta')
    if (!meta) continue
    // "meta" has 4 bytes of version and flags before its boxes.
    const ilst = boxes(b, meta.body + 4, Math.min(meta.end, b.length)).find((x) => x.type === 'ilst')
    if (!ilst) continue
    for (const item of boxes(b, ilst.body, Math.min(ilst.end, b.length))) {
      const data = boxes(b, item.body, Math.min(item.end, b.length)).find((x) => x.type === 'data')
      if (!data || data.end > b.length) continue
      const kind = int32(b, data.body) & 0xffffff
      const value = b.subarray(data.body + 8, data.end)
      const text = (): string => utf8(value)
      switch (item.type) {
        case '©nam':
          out.title = text()
          break
        case '©ART':
          out.artist = text()
          break
        case 'aART':
          out.artist ||= text()
          break
        case '©alb':
          out.album = text()
          break
        case '©day':
          out.year = text().slice(0, 4)
          break
        case '©gen':
          out.genre = text()
          break
        case 'trkn':
          if (value.length >= 4) out.track = (value[2] << 8) | value[3]
          break
        case 'covr':
          out.picture = { mime: kind === 14 ? 'image/png' : 'image/jpeg', data: value.slice() }
          break
      }
    }
  }
  return out
}

// ---------- Ogg (.opus, .ogg) ----------

/** The first packets of an Ogg file, put back together from its pages (as far as the bytes go). */
function oggPackets(b: Uint8Array, want: number): { packets: Uint8Array[]; complete: boolean } {
  const packets: Uint8Array[] = []
  let parts: Uint8Array[] = []
  let at = 0
  while (at + 27 <= b.length && packets.length < want) {
    if (ascii(b, at, 4) !== 'OggS') break
    const count = b[at + 26]
    if (at + 27 + count > b.length) break
    let data = at + 27 + count
    for (let i = 0; i < count; i++) {
      const len = b[at + 27 + i]
      if (data + len > b.length) {
        parts.push(b.subarray(data, b.length))
        return { packets: [...packets, join(parts)], complete: false }
      }
      parts.push(b.subarray(data, data + len))
      data += len
      if (len < 255) {
        packets.push(join(parts))
        parts = []
        if (packets.length >= want) break
      }
    }
    at = data
  }
  return { packets: parts.length ? [...packets, join(parts)] : packets, complete: packets.length >= want }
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

/** Enough of an Ogg file for its comments (and cover): more than the start if they don't fit in it. */
export function oggBytesNeeded(head: Uint8Array): number {
  const { complete } = oggPackets(head, 2)
  return complete ? head.length : Math.max(head.length * 8, 4_000_000)
}

/** A FLAC picture block (an Ogg cover): its type and picture. */
function flacPicture(b: Uint8Array): { mime: string; data: Uint8Array } | null {
  if (b.length < 32) return null
  let at = 4
  const mimeLen = int32(b, at)
  const mime = ascii(b, at + 4, mimeLen)
  at += 4 + mimeLen
  at += 4 + int32(b, at)
  at += 16
  const len = int32(b, at)
  if (at + 4 + len > b.length) return null
  return { mime: mime || 'image/jpeg', data: b.slice(at + 4, at + 4 + len) }
}

function fromBase64(text: string): Uint8Array {
  const bin = atob(text.replace(/\s+/g, ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function readOggTags(b: Uint8Array): SongTags {
  const out: SongTags = {}
  const { packets } = oggPackets(b, 2)
  const comments = packets[1]
  if (!comments) return out
  // "OpusTags" (8 bytes) or Vorbis's 0x03 + "vorbis" (7 bytes), then the vendor, then the comments.
  let at = ascii(comments, 0, 8) === 'OpusTags' ? 8 : ascii(comments, 1, 6) === 'vorbis' ? 7 : -1
  if (at < 0 || at + 4 > comments.length) return out
  at += 4 + le32(comments, at)
  if (at + 4 > comments.length) return out
  const count = le32(comments, at)
  at += 4
  for (let i = 0; i < count && at + 4 <= comments.length; i++) {
    const len = le32(comments, at)
    at += 4
    // A comment cut off by the end of what was read (a big cover): stop here.
    if (at + len > comments.length) break
    const entry = comments.subarray(at, at + len)
    at += len
    const eq = entry.indexOf(0x3d)
    if (eq < 0) continue
    const key = ascii(entry, 0, eq).toUpperCase()
    const value = entry.subarray(eq + 1)
    if (key === 'METADATA_BLOCK_PICTURE') {
      try {
        out.picture ??= flacPicture(fromBase64(new TextDecoder('latin1').decode(value))) ?? undefined
      } catch {
        // A broken picture: no cover.
      }
      continue
    }
    const text = utf8(value)
    if (key === 'TITLE') out.title = text
    else if (key === 'ARTIST') out.artist = text
    else if (key === 'ALBUMARTIST') out.artist ||= text
    else if (key === 'ALBUM') out.album = text
    else if (key === 'DATE' || key === 'YEAR') out.year = text.slice(0, 4)
    else if (key === 'GENRE') out.genre = text
    else if (key === 'TRACKNUMBER') out.track = parseInt(text, 10) || undefined
  }
  return out
}

/** An Opus song's length, from the end of the file (its last page's position, at 48,000 a second). */
export function oggDurationMs(tail: Uint8Array, head: Uint8Array): number {
  for (let at = tail.length - 27; at >= 0; at--) {
    if (tail[at] !== 0x4f || ascii(tail, at, 4) !== 'OggS') continue
    const granule = le32(tail, at + 6) + le32(tail, at + 10) * 2 ** 32
    const { packets } = oggPackets(head, 1)
    const id = packets[0]
    const opus = id && ascii(id, 0, 8) === 'OpusHead'
    // Opus counts at 48 kHz less its "pre-skip"; Vorbis at its own sample rate.
    const rate = opus ? 48000 : id && id.length >= 16 ? le32(id, 12) : 0
    const skip = opus && id.length >= 12 ? id[10] | (id[11] << 8) : 0
    return rate ? Math.round(((granule - skip) / rate) * 1000) : 0
  }
  return 0
}
