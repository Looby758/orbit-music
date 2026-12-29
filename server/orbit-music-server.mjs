#!/usr/bin/env node
/**
 * Orbit Music personal server.
 *
 * Serves a local music folder (MP3, M4A, AAC, FLAC, WAV, OGG, Opus) and orbit-music.json to the
 * Orbit Music web app over your home Wi-Fi or Tailscale — no Google Drive sign-in needed.
 *
 * Zero dependencies: requires only Node.js 18+.
 *
 * Usage:
 *   node server/orbit-music-server.mjs /path/to/your/music
 *   node server/orbit-music-server.mjs "C:\CloudDrive\Music" --port 4875
 *   node server/orbit-music-server.mjs /path/to/music --token my-secret-passkey
 *
 * Tip for using with GitHub Pages (https://):
 *   On a machine with Tailscale installed, run:
 *     tailscale serve --bg 4875
 *   Then enter the https://<machine>.<tailnet>.ts.net address in Orbit Music → My own server.
 */

import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.oga', '.opus'])
const DATA_FILE = 'orbit-music.json'
const REMOTE_PREFIX = 'orbit-remote-'
const IGNORED_NAMES = new Set(['@eaDir', '$RECYCLE.BIN', 'System Volume Information', 'Thumbs.db', 'desktop.ini'])
const MAX_JSON_BYTES = 20 * 1024 * 1024

const MIME = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
}

const mimeFor = (name) => MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream'
const isAudio = (name) => AUDIO_EXTS.has(path.extname(name).toLowerCase())
const isRemoteFile = (name) => name.startsWith(REMOTE_PREFIX) && name.endsWith('.json') && !name.includes('/') && !name.includes('\\')
const isAllowedJson = (rel) => rel === DATA_FILE || isRemoteFile(rel)

function safeResolve(rootDir, relPath) {
  if (!relPath || typeof relPath !== 'string' || relPath.includes('\0')) return null
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!cleaned || cleaned.split('/').some((seg) => !seg || seg === '.' || seg === '..')) return null
  const root = path.resolve(rootDir)
  const full = path.resolve(root, cleaned)
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root
  const normFull = process.platform === 'win32' ? full.toLowerCase() : full
  if (normFull !== normRoot && !normFull.startsWith(normRoot + path.sep)) return null
  return full
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range')
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges')
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function tokenMatches(expected, header) {
  if (!expected) return true
  if (!header || !header.startsWith('Bearer ')) return false
  const got = header.slice(7)
  const a = crypto.createHash('sha256').update(expected).digest()
  const b = crypto.createHash('sha256').update(got).digest()
  return crypto.timingSafeEqual(a, b)
}

async function scanMusicDir(rootDir) {
  const songs = []
  let data = null
  const remotes = []

  async function walk(dir, prefix) {
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORED_NAMES.has(entry.name)) continue
      const full = path.join(dir, entry.name)
      const rel = `${prefix}${entry.name}`
      if (entry.isDirectory()) {
        await walk(full, `${rel}/`)
      } else if (entry.isFile()) {
        let stat
        try {
          stat = await fsp.stat(full)
        } catch {
          continue
        }
        const info = {
          id: rel,
          name: entry.name,
          mimeType: mimeFor(entry.name),
          size: String(stat.size),
          modifiedTime: stat.mtime.toISOString()
        }
        if (!prefix && entry.name === DATA_FILE) data = info
        else if (!prefix && isRemoteFile(entry.name)) remotes.push(info)
        else if (isAudio(entry.name)) songs.push({ ...info, path: rel })
      }
    }
  }

  await walk(rootDir, '')
  return { songs, data, remotes }
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!m) return null
  const [, startStr, endStr] = m
  if (!startStr && !endStr) return null
  let start
  let end
  if (!startStr) {
    const suffix = Number(endStr)
    if (!Number.isFinite(suffix) || suffix <= 0) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(startStr)
    end = endStr ? Math.min(Number(endStr), size - 1) : size - 1
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) return null
  return { start, end }
}

async function readBody(req, maxBytes) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) throw Object.assign(new Error('Request body too large.'), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function serveStatic(res, appDir, pathname) {
  const clean = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  let target = safeResolve(appDir, clean)
  if (!target) return sendJson(res, 404, { error: 'Not found.' })
  try {
    const stat = await fsp.stat(target)
    if (stat.isDirectory()) target = path.join(target, 'index.html')
  } catch {
    // SPA fallback for client routes without a file extension.
    if (!path.extname(clean)) target = path.join(appDir, 'index.html')
    else return sendJson(res, 404, { error: 'Not found.' })
  }
  try {
    const stat = await fsp.stat(target)
    res.writeHead(200, {
      'Content-Type': mimeFor(target),
      'Content-Length': stat.size,
      'Cache-Control': target.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable'
    })
    fs.createReadStream(target).pipe(res)
  } catch {
    sendJson(res, 404, { error: 'Not found.' })
  }
}

export function createOrbitMusicServer(options) {
  const rootDir = path.resolve(options.dir)
  const token = (options.token ?? '').trim()
  const folderName = (options.name ?? '').trim() || path.basename(rootDir) || 'Music'
  const appDir = options.appDir ? path.resolve(options.appDir) : null

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const pathname = url.pathname

      if (pathname.startsWith('/api/')) {
        setCors(res)
        if (req.method === 'OPTIONS') {
          res.writeHead(204)
          res.end()
          return
        }
        if (!tokenMatches(token, req.headers.authorization)) {
          sendJson(res, 401, { error: 'Passkey required or incorrect.' })
          return
        }

        if (req.method === 'GET' && pathname === '/api/info') {
          sendJson(res, 200, { ok: true, name: folderName, version: 1 })
          return
        }

        if (req.method === 'GET' && pathname === '/api/scan') {
          const scan = await scanMusicDir(rootDir)
          sendJson(res, 200, scan)
          return
        }

        if (req.method === 'GET' && pathname === '/api/file') {
          const rel = url.searchParams.get('path') ?? ''
          const full = safeResolve(rootDir, rel)
          if (!full || !isAudio(full)) {
            sendJson(res, 403, { error: 'Invalid audio file path.' })
            return
          }
          let stat
          try {
            stat = await fsp.stat(full)
            if (!stat.isFile()) throw new Error('Not a file')
          } catch {
            sendJson(res, 404, { error: 'Song not found.' })
            return
          }
          const mime = mimeFor(full)
          const rangeHeader = req.headers.range
          if (rangeHeader) {
            const range = parseRange(rangeHeader, stat.size)
            if (!range) {
              res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` })
              res.end()
              return
            }
            const length = range.end - range.start + 1
            res.writeHead(206, {
              'Content-Type': mime,
              'Content-Length': length,
              'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-store'
            })
            fs.createReadStream(full, { start: range.start, end: range.end }).pipe(res)
            return
          }
          res.writeHead(200, {
            'Content-Type': mime,
            'Content-Length': stat.size,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store'
          })
          fs.createReadStream(full).pipe(res)
          return
        }

        if (req.method === 'GET' && pathname === '/api/json') {
          const rel = url.searchParams.get('path') ?? ''
          if (!isAllowedJson(rel)) {
            sendJson(res, 403, { error: 'Only orbit-music.json and orbit-remote-*.json can be read here.' })
            return
          }
          const full = safeResolve(rootDir, rel)
          if (!full) {
            sendJson(res, 403, { error: 'Invalid file path.' })
            return
          }
          try {
            const raw = await fsp.readFile(full, 'utf8')
            const parsed = JSON.parse(raw)
            sendJson(res, 200, parsed)
          } catch (err) {
            if (err && err.code === 'ENOENT') sendJson(res, 404, { error: 'File not found.' })
            else sendJson(res, 500, { error: 'Could not read JSON file.' })
          }
          return
        }

        if (req.method === 'PUT' && pathname === '/api/json') {
          const rel = url.searchParams.get('path') ?? ''
          if (rel !== DATA_FILE) {
            sendJson(res, 403, { error: 'Only orbit-music.json can be updated.' })
            return
          }
          const full = safeResolve(rootDir, rel)
          if (!full) {
            sendJson(res, 403, { error: 'Invalid file path.' })
            return
          }
          const raw = await readBody(req, MAX_JSON_BYTES)
          let parsed
          try {
            parsed = JSON.parse(raw)
          } catch {
            sendJson(res, 400, { error: 'Body must be valid JSON.' })
            return
          }
          const formatted = JSON.stringify(parsed, null, 2)
          const tmp = path.join(rootDir, `.${DATA_FILE}.${process.pid}.${Date.now()}.tmp`)
          try {
            await fsp.writeFile(tmp, formatted, 'utf8')
            await fsp.rename(tmp, full)
          } catch {
            await fsp.unlink(tmp).catch(() => undefined)
            await fsp.writeFile(full, formatted, 'utf8')
          }
          const stat = await fsp.stat(full)
          sendJson(res, 200, {
            id: DATA_FILE,
            name: DATA_FILE,
            mimeType: 'application/json',
            size: String(stat.size),
            modifiedTime: stat.mtime.toISOString()
          })
          return
        }

        sendJson(res, 404, { error: 'Unknown endpoint.' })
        return
      }

      if (appDir && (req.method === 'GET' || req.method === 'HEAD')) {
        await serveStatic(res, appDir, pathname)
        return
      }

      if (req.method === 'GET' && pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(`Orbit Music server is running for "${folderName}".\nConnect to this address from Orbit Music → My own server.\n`)
        return
      }

      sendJson(res, 404, { error: 'Not found.' })
    } catch (err) {
      const status = typeof err?.status === 'number' ? err.status : 500
      sendJson(res, status, { error: err instanceof Error ? err.message : 'Server error.' })
    }
  })
}

function parseArgs(argv) {
  let dir = process.env.ORBIT_MUSIC_DIR ?? ''
  let port = Number(process.env.PORT ?? 4875)
  let host = process.env.HOST ?? '0.0.0.0'
  let token = process.env.ORBIT_MUSIC_TOKEN ?? ''
  let name = process.env.ORBIT_MUSIC_NAME ?? ''
  let appDir = process.env.ORBIT_MUSIC_APP_DIR ?? ''

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--port' || a === '-p') port = Number(argv[++i])
    else if (a === '--host') host = argv[++i] ?? host
    else if (a === '--token' || a === '-t') token = argv[++i] ?? ''
    else if (a === '--name' || a === '-n') name = argv[++i] ?? ''
    else if (a === '--app') appDir = argv[++i] ?? ''
    else if (a === '--help' || a === '-h') {
      console.log(`Orbit Music personal server\n\nUsage:\n  node server/orbit-music-server.mjs <music-folder> [options]\n\nOptions:\n  -p, --port <number>   Port to listen on (default: 4875)\n  --host <address>      Host to bind to (default: 0.0.0.0)\n  -t, --token <secret>  Optional passkey required by the phone app\n  -n, --name <label>    Folder name shown in the app (default: folder name)\n  --app <dir>           Optional built Orbit Music dist/ directory to serve too\n`)
      process.exit(0)
    } else if (!a.startsWith('-') && !dir) {
      dir = a
    }
  }
  return { dir, port, host, token, name, appDir }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  if (!args.dir) {
    console.error('Please pass your music folder path.\nExample: node server/orbit-music-server.mjs "/path/to/your/music"')
    process.exit(1)
  }
  const resolved = path.resolve(args.dir)
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    console.error(`Music folder not found: ${resolved}`)
    process.exit(1)
  }
  let appDir = args.appDir
  if (!appDir) {
    const defaultDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')
    if (fs.existsSync(path.join(defaultDist, 'index.html'))) appDir = defaultDist
  }
  const server = createOrbitMusicServer({ ...args, dir: resolved, appDir: appDir || null })
  server.listen(args.port, args.host, () => {
    console.log(`\nOrbit Music server listening on http://${args.host}:${args.port}`)
    console.log(`Music folder: ${resolved}`)
    if (args.token) console.log('Passkey protection: enabled')
    if (appDir) console.log(`Also serving Orbit Music web app from: ${appDir}`)
    console.log(`\nUsing Orbit Music from GitHub Pages (https://)?`)
    console.log(`Run this once on this computer if you use Tailscale:\n  tailscale serve --bg ${args.port}\n`)
  })
}
