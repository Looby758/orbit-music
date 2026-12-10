import { describe, expect, it } from 'vitest'
import { mp4BytesNeeded, oggBytesNeeded, oggDurationMs, readMp4Tags, readOggTags, tagFormat } from './tags'
import { pairPhoneCopies } from './song'
import { SONG_M4A, SONG_OPUS } from './tags.fixtures'

// Made the way Orbit on the computer writes details (ffmpeg, with a cover): 2 seconds of sound.
const file = (name: 'song.m4a' | 'song.opus'): Uint8Array => Uint8Array.from(atob(name === 'song.m4a' ? SONG_M4A : SONG_OPUS), (c) => c.charCodeAt(0))
const expected = { title: 'Café Song', artist: 'The Band', album: 'An Album', year: '2021', genre: 'Pop', track: 7 }

describe('AAC (.m4a) details', () => {
  it('reads the details, cover and length', () => {
    const t = readMp4Tags(file('song.m4a'))
    expect(t).toMatchObject(expected)
    expect(t.picture?.mime).toBe('image/jpeg')
    expect([...t.picture!.data.subarray(0, 2)]).toEqual([0xff, 0xd8])
    expect(Math.abs((t.durationMs ?? 0) - 2000)).toBeLessThan(100)
  })
  it('knows how much of the start holds them', () => {
    const b = file('song.m4a')
    const need = mp4BytesNeeded(b.subarray(0, 64))
    expect(need).toBeGreaterThan(64)
    expect(readMp4Tags(b.subarray(0, need)).title).toBe('Café Song')
  })
})

describe('Opus details', () => {
  it('reads the details and cover', () => {
    const t = readOggTags(file('song.opus'))
    expect(t).toMatchObject(expected)
    expect(t.picture?.mime).toBe('image/jpeg')
    expect([...t.picture!.data.subarray(0, 2)]).toEqual([0xff, 0xd8])
  })
  it('asks for more when the cover runs past the start', () => {
    const b = file('song.opus')
    expect(oggBytesNeeded(b.subarray(0, 200))).toBeGreaterThan(200)
    expect(oggBytesNeeded(b)).toBe(b.length)
  })
  it('reads the length from the end', () => {
    const b = file('song.opus')
    expect(Math.abs(oggDurationMs(b.subarray(b.length - 2000), b) - 2000)).toBeLessThan(100)
  })
})

it('picks the reader from the file name', () => {
  expect(tagFormat('a.MP3')).toBe('mp3')
  expect(tagFormat('a.m4a')).toBe('mp4')
  expect(tagFormat('a.opus')).toBe('ogg')
  expect(tagFormat('a.flac')).toBeNull()
})

describe('phone copies', () => {
  const f = (path: string, id = path) => ({ id, name: path.split('/').pop()!, path })
  it('plays the AAC copy of an Opus song, under the Opus name', () => {
    const out = pairPhoneCopies([f('A/Song.opus', 'opus-id'), f('A/Song.m4a', 'm4a-id'), f('Other.opus'), f('Lone.m4a')])
    expect(out.map((x) => [x.path, x.id, x.name])).toEqual([
      ['A/Song.opus', 'm4a-id', 'Song.m4a'],
      ['Other.opus', 'Other.opus', 'Other.opus'],
      ['Lone.m4a', 'Lone.m4a', 'Lone.m4a']
    ])
  })
})
