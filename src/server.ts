/**
 * Personal server: connecting Orbit Music directly to your own computer (over Tailscale or home
 * Wi-Fi) instead of Google Drive — no Google sign-in and no hourly reconnects.
 *
 * Talks to the small companion server in server/orbit-music-server.mjs.
 */

import * as db from './db'
import type { DriveFile, FolderScan } from './drive'

export class ServerError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

export class ServerAuthError extends ServerError {
  constructor(message = 'Your server rejected the passkey. Check it in Settings → Personal server.') {
    super(message, 401)
  }
}

let urlKept: string | undefined
let tokenKept: string | undefined

export async function savedServerUrl(): Promise<string> {
  return (urlKept ??= (await db.get<string>('kv', 'serverUrl')) ?? '')
}

export async function savedServerToken(): Promise<string> {
  return (tokenKept ??= (await db.get<string>('kv', 'serverToken')) ?? '')
}

/** Synchronous check once startLibrary() has loaded the saved URL. */
export const hasServerUrl = (): boolean => !!urlKept

export function setServerCache(url: string, token: string): void {
  urlKept = url
  tokenKept = token
}

export async function saveServerConfig(url: string, token: string): Promise<void> {
  const cleanUrl = normalizeServerUrl(url) ?? ''
  const cleanToken = token.trim()
  urlKept = cleanUrl
  tokenKept = cleanToken
  if (cleanUrl) await db.put('kv', 'serverUrl', cleanUrl)
  else await db.del('kv', 'serverUrl')
  if (cleanToken) await db.put('kv', 'serverToken', cleanToken)
  else await db.del('kv', 'serverToken')
}

/**
 * Turns user input like "my-pc.tail1234.ts.net/" or "http://192.168.1.50:4875/" into a clean base
 * URL with no trailing slash. Returns null if it isn't a usable http(s) URL.
 */
export function normalizeServerUrl(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname) return null
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.origin}${cleanPath}`
  } catch {
    return null
  }
}

/**
 * Browsers block an https:// page (such as GitHub Pages) from fetching a plain http:// server,
 * except localhost. Used to show a clear hint pointing users to `tailscale serve --bg`.
 */
export function isMixedContent(serverUrl: string, pageProtocol = typeof location !== 'undefined' ? location.protocol : 'https:'): boolean {
  if (pageProtocol !== 'https:') return false
  try {
    const parsed = new URL(serverUrl)
    if (parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase()
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]'
  } catch {
    return false
  }
}

async function call(endpoint: string, init: RequestInit = {}, override?: { url: string; token: string }): Promise<Response> {
  const baseUrl = override ? override.url : await savedServerUrl()
  const token = override ? override.token : await savedServerToken()
  if (!baseUrl) throw new ServerError('Add your server address first.', 0)
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  let res: Response
  try {
    res = await fetch(`${baseUrl}${endpoint}`, { ...init, headers })
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err
    if (isMixedContent(baseUrl)) {
      throw new ServerError('This page is on https://, so it can’t talk to an http:// server. On Tailscale, run "tailscale serve --bg 4875" on your computer and use the https:// address.', 0)
    }
    throw new ServerError('Couldn’t reach your server. Check that it’s running and Tailscale/Wi-Fi is connected.', 0)
  }
  if (res.status === 401) throw new ServerAuthError()
  if (!res.ok && res.status !== 206) {
    let reason = ''
    try {
      reason = ((await res.json()) as { error?: string }).error ?? ''
    } catch {
      // No JSON error details.
    }
    if (res.status === 404) throw new ServerError(reason || 'Your server couldn’t find that file.', 404)
    throw new ServerError(reason || `Your server said ${res.status}.`, res.status)
  }
  return res
}

/** Checks that the server is reachable and returns the folder name it serves. */
export async function testServer(url: string, token = ''): Promise<{ url: string; name: string }> {
  const cleanUrl = normalizeServerUrl(url)
  if (!cleanUrl) throw new ServerError('Enter a valid server address (like https://my-computer.tail1234.ts.net).', 0)
  const body = (await (await call('/api/info', { cache: 'no-store' }, { url: cleanUrl, token: token.trim() })).json()) as { ok?: boolean; name?: string }
  if (!body?.ok) throw new ServerError('That address didn’t respond like an Orbit Music server.', 0)
  return { url: cleanUrl, name: body.name || 'My Music' }
}

export async function scanServerFolder(onProgress?: (found: number) => void): Promise<FolderScan> {
  const scan = (await (await call('/api/scan', { cache: 'no-store' })).json()) as FolderScan
  onProgress?.(scan.songs.length)
  return scan
}

export async function readServerStart(id: string, bytes: number): Promise<Uint8Array> {
  return readServerRange(id, 0, bytes)
}

export async function readServerEnd(id: string, bytes: number, size: number): Promise<Uint8Array> {
  const from = Math.max(0, size - bytes)
  return readServerRange(id, from, size - from)
}

async function readServerRange(id: string, from: number, bytes: number): Promise<Uint8Array> {
  const stop = new AbortController()
  const res = await call(`/api/file?path=${encodeURIComponent(id)}`, {
    headers: { Range: `bytes=${from}-${from + bytes - 1}` },
    cache: 'no-store',
    signal: stop.signal
  })
  if (res.status === 206 || !res.body) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const end = from + bytes
  const out = new Uint8Array(end)
  let got = 0
  while (got < end) {
    const { done, value } = await reader.read()
    if (done) break
    out.set(value.subarray(0, end - got), got)
    got += value.length
  }
  stop.abort()
  return out.subarray(from, Math.min(got, end))
}

export async function downloadServerFile(id: string, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<Blob> {
  const res = await call(`/api/file?path=${encodeURIComponent(id)}`, { signal, cache: 'no-store' })
  const total = Number(res.headers.get('Content-Length')) || 0
  if (!res.body || !onProgress || !total) return res.blob()
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    onProgress(Math.min(1, got / total))
  }
  return new Blob(parts as BlobPart[], { type: res.headers.get('Content-Type') ?? 'audio/mpeg' })
}

export async function readServerJson(id: string): Promise<unknown> {
  return (await call(`/api/json?path=${encodeURIComponent(id)}`, { cache: 'no-store' })).json()
}

export async function writeServerJson(id: string, value: unknown): Promise<DriveFile> {
  const res = await call(`/api/json?path=${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value, null, 2)
  })
  return (await res.json()) as DriveFile
}
