import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { createOrbitMusicServer } from './orbit-music-server.mjs'

let dir = ''
let server: ReturnType<typeof createOrbitMusicServer> | null = null
let baseUrl = ''

async function start(options: { token?: string; name?: string } = {}): Promise<void> {
  server = createOrbitMusicServer({ dir, ...options })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()))
  const addr = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${addr.port}`
}

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-music-server-'))
  await fsp.mkdir(path.join(dir, 'Albums'), { recursive: true })
  await fsp.mkdir(path.join(dir, '.stfolder'), { recursive: true })
  await fsp.writeFile(path.join(dir, '.stfolder', 'ignored.mp3'), Buffer.from('nope'))
  await fsp.writeFile(path.join(dir, '.syncthing.temp.mp3.tmp'), Buffer.from('tmp'))
  await fsp.writeFile(path.join(dir, 'Albums', 'Song.mp3'), Buffer.from('0123456789abcdef'))
  await fsp.writeFile(path.join(dir, 'notes.txt'), 'not audio')
  await fsp.writeFile(path.join(dir, 'orbit-music.json'), JSON.stringify({ liked: ['Albums/Song.mp3'], playlists: [] }))
})

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()))
    server = null
  }
  if (dir) await fsp.rm(dir, { recursive: true, force: true })
})

describe('orbit-music-server', () => {
  it('scans nested audio files, ignores Syncthing hidden files, and supports range reads and JSON writes', async () => {
    await start({ name: 'Test Music' })

    const info = await fetch(`${baseUrl}/api/info`)
    expect(info.status).toBe(200)
    expect(info.headers.get('access-control-allow-origin')).toBe('*')
    expect(await info.json()).toEqual({ ok: true, name: 'Test Music', version: 1 })

    const scanRes = await fetch(`${baseUrl}/api/scan`)
    const scan = (await scanRes.json()) as { songs: { id: string; path: string; size: string }[]; data: { id: string } | null; remotes: unknown[] }
    expect(scan.songs.map((s) => s.path)).toEqual(['Albums/Song.mp3'])
    expect(scan.songs[0].id).toBe('Albums/Song.mp3')
    expect(scan.songs[0].size).toBe('16')
    expect(scan.data?.id).toBe('orbit-music.json')
    expect(scan.remotes).toEqual([])

    // Range request (206 Partial Content) for tag reading
    const rangeRes = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent('Albums/Song.mp3')}`, {
      headers: { Range: 'bytes=4-9' }
    })
    expect(rangeRes.status).toBe(206)
    expect(rangeRes.headers.get('content-range')).toBe('bytes 4-9/16')
    expect(await rangeRes.text()).toBe('456789')

    // Full download
    const fullRes = await fetch(`${baseUrl}/api/file?path=${encodeURIComponent('Albums/Song.mp3')}`)
    expect(fullRes.status).toBe(200)
    expect(await fullRes.text()).toBe('0123456789abcdef')

    // Rejects non-audio files and path traversal
    expect((await fetch(`${baseUrl}/api/file?path=notes.txt`)).status).toBe(403)
    expect((await fetch(`${baseUrl}/api/file?path=../secret.mp3`)).status).toBe(403)

    // Reads and updates orbit-music.json
    const jsonRes = await fetch(`${baseUrl}/api/json?path=orbit-music.json`)
    expect(await jsonRes.json()).toEqual({ liked: ['Albums/Song.mp3'], playlists: [] })

    const putRes = await fetch(`${baseUrl}/api/json?path=orbit-music.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ liked: ['Albums/Song.mp3'], playlists: [{ id: 'p1', name: 'Chill', songs: [] }] })
    })
    expect(putRes.status).toBe(200)
    const after = JSON.parse(await fsp.readFile(path.join(dir, 'orbit-music.json'), 'utf8'))
    expect(after.playlists[0].name).toBe('Chill')

    // Rejects writing any other file
    expect((await fetch(`${baseUrl}/api/json?path=other.json`, { method: 'PUT', body: '{}' })).status).toBe(403)
  })

  it('enforces an optional passkey via Bearer token', async () => {
    await start({ token: 'super-secret' })
    expect((await fetch(`${baseUrl}/api/info`)).status).toBe(401)
    expect((await fetch(`${baseUrl}/api/info`, { headers: { Authorization: 'Bearer wrong' } })).status).toBe(401)
    expect((await fetch(`${baseUrl}/api/info`, { headers: { Authorization: 'Bearer super-secret' } })).status).toBe(200)
  })
})
