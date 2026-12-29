/**
 * Unified music storage backend: either Google Drive (default, for existing setups) or a personal
 * Orbit Music server running on your own computer over Tailscale / Wi-Fi.
 */

import * as drive from './drive'
import { canUseDrive } from './google'
import * as server from './server'

export type MusicSource = 'drive' | 'server'

let activeSource: MusicSource = 'drive'

export const currentSource = (): MusicSource => activeSource
export const setActiveSource = (source: MusicSource): void => {
  activeSource = source
}

/** Whether the active source can be contacted right now. */
export const canUseSource = (): boolean => (activeSource === 'server' ? server.hasServerUrl() : canUseDrive())

export const isNotFoundError = (err: unknown): boolean =>
  (err instanceof drive.DriveError || err instanceof server.ServerError) && err.status === 404

export const scanFolder = (rootId: string, onProgress?: (found: number) => void): Promise<drive.FolderScan> =>
  activeSource === 'server' ? server.scanServerFolder(onProgress) : drive.scanFolder(rootId, onProgress)

export const readStart = (id: string, bytes: number): Promise<Uint8Array> =>
  activeSource === 'server' ? server.readServerStart(id, bytes) : drive.readStart(id, bytes)

export const readEnd = (id: string, bytes: number, size: number): Promise<Uint8Array> =>
  activeSource === 'server' ? server.readServerEnd(id, bytes, size) : drive.readEnd(id, bytes, size)

export const download = (id: string, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<Blob> =>
  activeSource === 'server' ? server.downloadServerFile(id, onProgress, signal) : drive.download(id, onProgress, signal)

export const readJson = (id: string): Promise<unknown> =>
  activeSource === 'server' ? server.readServerJson(id) : drive.readJson(id)

export const writeJson = (id: string, value: unknown): Promise<drive.DriveFile> =>
  activeSource === 'server' ? server.writeServerJson(id, value) : drive.writeJson(id, value)

export const createJson = (folderId: string, name: string, value: unknown): Promise<drive.DriveFile> =>
  activeSource === 'server' ? server.writeServerJson(name, value) : drive.createJson(folderId, name, value)
