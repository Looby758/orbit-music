import { describe, expect, it, vi } from 'vitest'

vi.mock('./db', () => ({ get: vi.fn(), put: vi.fn(), del: vi.fn(), keys: vi.fn(), clear: vi.fn(), keepStorage: vi.fn() }))

const { changedDownloads, movedDownloads } = await import('./library')
import type { Song } from './song'

const song = (id: string, path: string, size = 100, modified = ''): Song => ({ id, path, title: path, artist: '', album: '', track: 0, durationMs: 0, art: false, size, modified }) as Song

describe('movedDownloads', () => {
  it('keeps a download whose Drive file came back with a new id', () => {
    const old = new Map([['a', song('a', 'Albums/One.mp3')]])
    const r = movedDownloads(old, [song('b', 'Albums/One.mp3')], new Set(['a']))
    expect(r).toEqual({ move: [['a', 'b']], remove: [], replace: [] })
  })
  it('removes downloads of songs really gone', () => {
    const old = new Map([['a', song('a', 'Gone.mp3')]])
    expect(movedDownloads(old, [], new Set(['a']))).toEqual({ move: [], remove: ['a'], replace: [] })
  })
  it('replaces a download whose song came back changed (trimmed on the computer) with a new id', () => {
    const old = new Map([['c', song('c', 'Changed.mp3', 100)]])
    const r = movedDownloads(old, [song('d', 'Changed.mp3', 60)], new Set(['c']))
    expect(r).toEqual({ move: [], remove: [], replace: [['c', 'd']] })
  })
  it('leaves downloads still in the folder alone', () => {
    const old = new Map([['a', song('a', 'One.mp3')]])
    expect(movedDownloads(old, [song('a', 'One.mp3')], new Set(['a']))).toEqual({ move: [], remove: [], replace: [] })
  })
})

describe('changedDownloads', () => {
  const none = async (): Promise<number | undefined> => undefined
  it('finds a song changed in Drive since it was downloaded (same id, trimmed on the computer)', async () => {
    const kept = { a: { size: 100, modified: 't1' }, b: { size: 50, modified: 't1' } }
    const r = await changedDownloads([song('a', 'A.mp3', 60, 't2'), song('b', 'B.mp3', 50, 't1')], new Set(['a', 'b']), kept, none)
    expect(r.changed.map((s) => s.id)).toEqual(['a'])
  })
  it('checks older downloads by their size', async () => {
    const sizes: Record<string, number> = { a: 100, b: 50 }
    const r = await changedDownloads([song('a', 'A.mp3', 60), song('b', 'B.mp3', 50), song('c', 'C.mp3', 10)], new Set(['a', 'b']), {}, async (id) => sizes[id])
    expect(r.changed.map((s) => s.id)).toEqual(['a'])
    expect(r.same.map((s) => s.id)).toEqual(['b'])
  })
})
