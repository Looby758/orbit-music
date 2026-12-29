import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Cloud, Copy, ExternalLink, Folder as FolderIcon, HardDrive, LogOut, RefreshCw, Search, Server, Trash2 } from 'lucide-react'
import { chooseFolder, connectServer, forgetFolder, refreshLibrary, report, setKeepAll, updateServer, useLibrary, type Folder } from '../library'
import { fileInfo, findFolders, folderIdFromLink, FOLDER, foldersIn, type DriveFile } from '../drive'
import { looksLikeSecret, returnAddress, saveClientId, saveClientSecret, savedClientId, savedClientSecret, signIn, signOut, staysSignedIn } from '../google'
import { isMixedContent, normalizeServerUrl, savedServerToken, testServer } from '../server'
import { back } from '../nav'
import * as db from '../db'
import { volumeWorks, setCrossfade, usePlayer } from '../player'
import { CROSSFADE_MAX } from '../crossfade'
import { Equaliser } from './Equaliser'

/** First time: choose Google Drive or your own personal server (Tailscale / home computer). */
export function Setup() {
  const signedIn = useLibrary((s) => s.signedIn)
  const folder = useLibrary((s) => s.folder)
  const error = useLibrary((s) => s.error)
  const [clientId, setClientId] = useState<string | null>(null)
  const [mode, setMode] = useState<'pick' | 'drive' | 'server' | null>(null)
  useEffect(() => {
    void savedClientId().then((id) => {
      setClientId(id)
      // Returning from Google sign-in or with a saved client ID: continue straight into Drive setup.
      setMode(id || signedIn ? 'drive' : 'pick')
    })
  }, [signedIn])
  if (clientId === null || mode === null) return null
  return (
    <div className="page setup">
      <header className="setup-head">
        <img src="./icon.svg" alt="" width={64} height={64} />
        <h1>Orbit Music</h1>
        <p className="faint">Your own music, from Google Drive or your own computer.</p>
      </header>
      {error && <p className="error">{error}</p>}
      {mode === 'pick' ? (
        <SourceStep onPick={setMode} />
      ) : mode === 'server' ? (
        <ServerStep onBack={() => setMode('pick')} />
      ) : !clientId ? (
        <ClientIdStep onSaved={setClientId} onBack={() => setMode('pick')} />
      ) : !signedIn ? (
        <SignInStep clientId={clientId} onChange={() => setClientId('')} />
      ) : !folder ? (
        <FolderPicker />
      ) : null}
    </div>
  )
}

function SourceStep({ onPick }: { onPick: (mode: 'drive' | 'server') => void }) {
  return (
    <section className="card-box">
      <h2>Where is your music?</h2>
      <p>Pick how Orbit Music should reach your music folder. Both keep your likes, playlists and play counts in step with Orbit on your computer.</p>
      <div className="source-choices">
        <button className="source-choice" onClick={() => onPick('server')} data-source-server>
          <span className="tile-icon">
            <Server size={22} />
          </span>
          <span className="song-text">
            <strong>My own server</strong>
            <span>Stream straight from your PC over Tailscale or Wi-Fi. No Google sign-in or hourly reconnects.</span>
          </span>
          <ChevronRight size={18} className="faint" />
        </button>
        <button className="source-choice" onClick={() => onPick('drive')} data-source-drive>
          <span className="tile-icon">
            <Cloud size={22} />
          </span>
          <span className="song-text">
            <strong>Google Drive</strong>
            <span>Read your music folder straight from your Google Drive account.</span>
          </span>
          <ChevronRight size={18} className="faint" />
        </button>
      </div>
    </section>
  )
}

function ServerStep({ onBack }: { onBack: () => void }) {
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sameOriginReady, setSameOriginReady] = useState(false)
  const normalized = normalizeServerUrl(url)
  const mixed = normalized ? isMixedContent(normalized) : false

  // If the app is being served straight from the user's own companion server, offer one-tap connect.
  useEffect(() => {
    if (location.hostname.endsWith('github.io')) return
    let live = true
    void fetch('./api/info', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { ok?: boolean } | null) => {
        if (live && body?.ok) {
          setSameOriginReady(true)
          setUrl((prev) => prev || location.origin)
        }
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  const submit = async (targetUrl = url, targetToken = token): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const info = await testServer(targetUrl, targetToken)
      await connectServer(info.url, targetToken, info.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card-box">
      <h2>Connect to your server</h2>
      <p>Run the companion server on the computer that holds your music folder (Windows, Mac or Linux — works great with Syncthing and Tailscale):</p>
      <ol className="steps">
        <li>
          Start the server pointed at your music folder:
          <CopyText text='node server/orbit-music-server.mjs "/path/to/your/music"' />
        </li>
        <li>
          If you open Orbit Music on an <strong>https://</strong> page (like GitHub Pages) over Tailscale, turn on Tailscale HTTPS once on that computer:
          <CopyText text="tailscale serve --bg 4875" />
        </li>
        <li>Paste your server’s address below:</li>
      </ol>
      {sameOriginReady && (
        <button className="btn primary wide" disabled={busy} onClick={() => void submit(location.origin, token)} data-server-same-origin>
          Use this server ({location.host})
        </button>
      )}
      <form
        className="server-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!normalized || busy) return
          void submit()
        }}
      >
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://my-computer.tail1234.ts.net"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          data-server-url
        />
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="Passkey (optional, only if you set --token)"
          autoComplete="off"
          data-server-token
        />
        {mixed && (
          <p className="faint small">
            Heads up: because this page is on <code>https://</code>, browsers block plain <code>http://</code> addresses. Run <code>tailscale serve --bg 4875</code> on your computer and use the <code>https://…ts.net</code> address instead.
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <button className="btn primary wide" disabled={!normalized || busy} data-server-connect>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </form>
      <p className="faint small">
        <button className="link-btn" onClick={onBack}>
          ← Back to options
        </button>
      </p>
    </section>
  )
}

function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="copy-box">
      <code>{text}</code>
      <button
        className="icon-btn"
        onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
        aria-label="Copy"
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </button>
    </span>
  )
}

function ClientIdStep({ onSaved, onBack }: { onSaved: (id: string) => void; onBack: () => void }) {
  const [value, setValue] = useState('')
  const ok = /^[\w-]+\.apps\.googleusercontent\.com$/.test(value.trim())
  return (
    <section className="card-box">
      <h2>1. Connect to your Google</h2>
      <p>Orbit Music reads your music straight from Google Drive. Google needs a “client ID” for that, made once in the same Google Cloud project you set up for Orbit’s Google sign-in:</p>
      <ol className="steps">
        <li>
          Open{' '}
          <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">
            Google Drive API <ExternalLink size={12} />
          </a>{' '}
          and press <strong>Enable</strong> (pick your Orbit project at the top).
        </li>
        <li>
          Open{' '}
          <a href="https://console.cloud.google.com/apis/credentials/oauthclient" target="_blank" rel="noreferrer">
            Create OAuth client ID <ExternalLink size={12} />
          </a>
          . Application type: <strong>Web application</strong>, name it “Orbit Music”.
        </li>
        <li>
          Under <strong>Authorised redirect URIs</strong>, add this app’s address:
          <CopyText text={returnAddress()} />
        </li>
        <li>
          Press <strong>Create</strong> and copy the <strong>Client ID</strong> (it ends in .apps.googleusercontent.com). Paste it here:
        </li>
      </ol>
      <form
        className="new-playlist"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ok) return
          void saveClientId(value).then(() => onSaved(value.trim()))
        }}
      >
        <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="…apps.googleusercontent.com" spellCheck={false} autoCapitalize="off" data-client-id />
        <button className="btn primary" disabled={!ok}>
          Save
        </button>
      </form>
      <p className="faint small">
        If Google says the app isn’t verified, that’s expected for your own project: in Google Cloud, under <strong>OAuth consent screen → Audience</strong>, add your Google account as a test user.
      </p>
      <p className="faint small">
        <button className="link-btn" onClick={onBack}>
          ← Back to options
        </button>
      </p>
    </section>
  )
}

function SignInStep({ clientId, onChange }: { clientId: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <section className="card-box">
      <h2>2. Sign in with Google</h2>
      <p>Use the Google account your music folder is in. Orbit Music only uses this to play your music and keep your playlists and likes in step with your computer.</p>
      <button
        className="btn primary wide"
        disabled={busy}
        onClick={() => {
          setBusy(true)
          void signIn(true).catch((err) => {
            setBusy(false)
            report(err)
          })
        }}
        data-sign-in
      >
        Sign in with Google
      </button>
      <p className="faint small">
        Client ID: <code>{clientId.slice(0, 24)}…</code>{' '}
        <button className="link-btn" onClick={() => void saveClientId('').then(onChange)}>
          Change
        </button>
      </p>
    </section>
  )
}

/** Choosing the music folder: browse your Drive, search for it by name, or paste its link. */
export function FolderPicker({ onDone }: { onDone?: () => void }) {
  const [path, setPath] = useState<Folder[]>([{ id: 'root', name: 'My Drive' }])
  const [folders, setFolders] = useState<DriveFile[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const here = path[path.length - 1]

  const load = (run: () => Promise<DriveFile[]>): void => {
    setFolders(null)
    setError(null)
    run()
      .then(setFolders)
      .catch((err) => {
        setFolders([])
        setError(err instanceof Error ? err.message : String(err))
        report(err)
      })
  }
  useEffect(() => {
    if (!query.trim()) load(() => foldersIn(here.id))
  }, [here.id])

  const pick = async (f: Folder): Promise<void> => {
    setBusy(true)
    await chooseFolder(f)
    setBusy(false)
    onDone?.()
  }

  return (
    <section className="card-box">
      <h2>{onDone ? 'Choose your music folder' : '3. Choose your music folder'}</h2>
      <p>The Google Drive folder your music is in (the same one Orbit uses on your computer).</p>
      <form
        className="find"
        onSubmit={(e) => {
          e.preventDefault()
          const id = folderIdFromLink(query)
          if (id)
            void fileInfo(id)
              .then((f) => (f.mimeType === FOLDER ? pick({ id: f.id, name: f.name }) : setError('That link isn’t a folder.')))
              .catch((err) => setError(err instanceof Error ? err.message : String(err)))
          else if (query.trim()) load(() => findFolders(query))
          else load(() => foldersIn(here.id))
        }}
      >
        <Search size={18} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Folder name, or paste its Drive link" enterKeyHint="search" data-folder-search />
      </form>
      {!query.trim() && (
        <div className="crumbs">
          {path.length > 1 && (
            <button className="icon-btn" onClick={() => setPath(path.slice(0, -1))} aria-label="Up a folder">
              <ChevronLeft size={20} />
            </button>
          )}
          <HardDrive size={16} />
          <span>{path.map((p) => p.name).join(' / ')}</span>
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {here.id !== 'root' && !query.trim() && (
        <button className="btn primary wide" disabled={busy} onClick={() => void pick(here)} data-use-folder>
          Use “{here.name}”
        </button>
      )}
      <div className="rows folder-list">
        {folders === null && <p className="note">Looking…</p>}
        {folders?.length === 0 && !error && <p className="note">{query.trim() ? 'No folders with that name. Folders synced from a computer can be found by name too.' : 'No folders in here.'}</p>}
        {folders?.map((f) => (
          <div key={f.id} className="list-row folder-row">
            <button
              className="grow folder-open"
              onClick={() => {
                setQuery('')
                setPath(query.trim() ? [{ id: 'root', name: 'My Drive' }, { id: f.id, name: f.name }] : [...path, { id: f.id, name: f.name }])
              }}
              data-folder={f.name}
            >
              <FolderIcon size={20} />
              <span>{f.name}</span>
              <ChevronRight size={18} className="faint" />
            </button>
          </div>
        ))}
      </div>
    </section>
  )
}

export function SettingsPage() {
  const source = useLibrary((s) => s.source)
  const serverUrl = useLibrary((s) => s.serverUrl)
  const folder = useLibrary((s) => s.folder)
  const email = useLibrary((s) => s.email)
  const songs = useLibrary((s) => s.songs.length)
  const downloaded = useLibrary((s) => s.downloaded.size)
  const keepAll = useLibrary((s) => s.keepAll)
  const totalSize = useLibrary((s) => s.songs.reduce((n, x) => n + x.size, 0))
  const downloadingNow = useLibrary((s) => Object.keys(s.downloading).length)
  const pending = useLibrary((s) => s.pending.length)
  const crossfade = usePlayer((s) => s.crossfade)
  const [choosing, setChoosing] = useState(false)
  const [usage, setUsage] = useState<string>('')
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.usage && setUsage(`${(e.usage / 1024 / 1024).toFixed(0)} MB`))
  }, [downloaded])
  if (choosing && source === 'drive') return <div className="page"><FolderPicker onDone={() => setChoosing(false)} /></div>
  return (
    <div className="page">
      <header className="top-bar">
        <button className="icon-btn" onClick={back} aria-label="Back">
          <ChevronLeft size={26} />
        </button>
        <h1>Settings</h1>
      </header>
      <section className="card-box">
        <h2>Music folder</h2>
        <p>
          {source === 'server' ? <Server size={14} /> : <FolderIcon size={14} />} {folder?.name ?? 'None'} · {songs} songs
        </p>
        <div className="buttons">
          <button className="btn" onClick={() => void refreshLibrary()}>
            <RefreshCw size={16} /> Check for new songs
          </button>
          {source === 'drive' && (
            <button className="btn" onClick={() => setChoosing(true)}>
              Change folder
            </button>
          )}
        </div>
        {pending > 0 && (
          <p className="faint small">
            {pending} {pending === 1 ? 'change waits' : 'changes wait'} to be saved to {source === 'server' ? 'your server' : 'Drive'} (next time you’re online).
          </p>
        )}
      </section>
      <section className="card-box" data-crossfade-setting>
        <h2>Playing</h2>
        <label className="range-row">
          <span className="grow">
            <strong>Crossfade between songs</strong>
            <span className="faint small">
              {crossfade
                ? `The next song fades in over the last ${crossfade} ${crossfade === 1 ? 'second' : 'seconds'} of this one.`
                : 'Off: each song plays after the last one ends.'}
              {!volumeWorks && crossfade > 0 && ' On iPhone this is new: if the music stops when you lock the screen, turn it off.'}
            </span>
          </span>
          <span className="range-value">{crossfade ? `${crossfade} s` : 'Off'}</span>
        </label>
        <input type="range" className="setting-range" min={0} max={CROSSFADE_MAX} step={1} value={crossfade} onChange={(e) => setCrossfade(Number(e.target.value))} data-crossfade aria-label="Crossfade between songs" />
        <Equaliser />
      </section>
      <section className="card-box">
        <h2>Downloads</h2>
        <label className="switch-row" data-keep-all>
          <span className="grow">
            <strong>Keep all my music on this phone</strong>
            <span className="faint small">Downloads every song (about {totalSize >= 1024 ** 3 ? `${(totalSize / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(totalSize / 1024 ** 2))} MB`}), and new ones as they appear, so everything plays without internet.</span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={keepAll}
            onChange={(e) => {
              if (e.target.checked && totalSize > 2 * 1024 ** 3 && !confirm(`That’s about ${(totalSize / 1024 ** 3).toFixed(1)} GB. Make sure your phone has room, and you’re on Wi-Fi. Carry on?`)) return
              void setKeepAll(e.target.checked)
            }}
          />
        </label>
        <p>
          {downloaded} of {songs} {songs === 1 ? 'song' : 'songs'} on this phone{usage ? `, ${usage} used` : ''}.
          {downloadingNow > 0 && ` Downloading ${downloadingNow} more…`}
        </p>
        {keepAll && downloadingNow > 0 && <p className="faint small">Keep the app open while it downloads. If you leave it, it carries on next time you open it.</p>}
        <button
          className="btn danger"
          disabled={!downloaded}
          onClick={() => {
            if (!confirm(`Remove every downloaded song from this phone? They stay ${source === 'server' ? 'on your server' : 'in your Drive'}.`)) return
            void setKeepAll(false)
              .then(() => db.clear('songs'))
              .then(() => useLibrary.setState({ downloaded: new Set() }))
          }}
        >
          <Trash2 size={16} /> Remove all downloads
        </button>
      </section>
      {source === 'server' ? (
        <ServerSettingsCard serverUrl={serverUrl} />
      ) : (
        <section className="card-box">
          <h2>Google account</h2>
          <p>{email || 'Signed in'}</p>
          <StaySignedIn />
          <button
            className="btn"
            onClick={() => {
              if (!confirm('Sign out? Downloaded songs stay on this phone until you remove them.')) return
              void signOut().then(() => useLibrary.setState({ signedIn: false, needsSignIn: false }))
            }}
          >
            <LogOut size={16} /> Sign out
          </button>
          <button
            className="btn danger"
            onClick={() => {
              if (!confirm('Start again? This forgets your folder, downloads and Google client ID on this phone (nothing in Drive changes).')) return
              void (async () => {
                await forgetFolder()
                await signOut()
                await saveClientId('')
                location.reload()
              })()
            }}
          >
            Start again
          </button>
        </section>
      )}
      <p className="faint small center">Orbit Music · your playlists, likes and plays are shared with Orbit on your computer through orbit-music.json.</p>
    </div>
  )
}

function ServerSettingsCard({ serverUrl }: { serverUrl: string }) {
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState(serverUrl)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const normalized = normalizeServerUrl(url)

  useEffect(() => {
    setUrl(serverUrl)
  }, [serverUrl])

  useEffect(() => {
    if (editing) void savedServerToken().then(setToken)
  }, [editing])

  return (
    <section className="card-box" data-server-settings>
      <h2>Personal server</h2>
      <p>
        <code>{serverUrl}</code>
      </p>
      {editing ? (
        <form
          className="server-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!normalized || busy) return
            setBusy(true)
            setError(null)
            void testServer(url, token)
              .then((info) => updateServer(info.url, token, info.name))
              .then(() => setEditing(false))
              .catch((err) => setError(err instanceof Error ? err.message : String(err)))
              .finally(() => setBusy(false))
          }}
        >
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://my-computer.tail1234.ts.net" spellCheck={false} autoCapitalize="off" />
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Passkey (optional)" autoComplete="off" />
          {error && <p className="error">{error}</p>}
          <div className="buttons">
            <button className="btn primary" disabled={!normalized || busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="buttons">
          <button className="btn" onClick={() => setEditing(true)}>
            Change server
          </button>
          <button
            className="btn danger"
            onClick={() => {
              if (!confirm('Start again? This forgets your server address and downloads on this phone (nothing on your server changes).')) return
              void forgetFolder().then(() => location.reload())
            }}
          >
            Start again
          </button>
        </div>
      )}
    </section>
  )
}

/**
 * Staying signed in: the client secret lets the app get a new key from Google by itself, so the
 * Reconnect bar doesn't come back every hour.
 */
function StaySignedIn() {
  const [saved, setSaved] = useState<string | null>(null)
  const [value, setValue] = useState('')
  useEffect(() => {
    void savedClientSecret().then(setSaved)
  }, [])
  if (saved === null) return null
  const on = !!saved && staysSignedIn()
  if (on)
    return (
      <div className="stay-signed-in" data-stay-signed-in="on">
        <p className="small">
          <Check size={14} /> Stays signed in: when Google’s key runs out, the app gets a new one by itself.
        </p>
        <button className="link-btn small" onClick={() => void saveClientSecret('').then(() => setSaved(''))}>
          Turn off
        </button>
      </div>
    )
  return (
    <div className="stay-signed-in" data-stay-signed-in="off">
      <p>
        <strong>Stay signed in</strong>
      </p>
      <p className="faint small">
        {saved
          ? 'Almost there: sign in once more so Google gives the app its long-lasting key.'
          : 'Google’s key lasts an hour. To stop the Reconnect bar coming back, give the app your client ID’s secret, so it can get a new key by itself:'}
      </p>
      {!saved && (
        <>
          <ol className="steps small">
            <li>
              Open{' '}
              <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
                Credentials <ExternalLink size={12} />
              </a>{' '}
              in your Orbit project and tap the <strong>Orbit Music</strong> client ID.
            </li>
            <li>
              Copy the <strong>Client secret</strong> (it starts with GOCSPX-) and paste it here. It stays on this phone.
            </li>
            <li>
              In <strong>OAuth consent screen → Audience</strong>, press <strong>Publish app</strong>. While it says “Testing”, Google ends the key every 7 days.
            </li>
          </ol>
          <form
            className="new-playlist"
            onSubmit={(e) => {
              e.preventDefault()
              if (!looksLikeSecret(value)) return
              void saveClientSecret(value).then(() => signIn(true))
            }}
          >
            <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="GOCSPX-…" spellCheck={false} autoCapitalize="off" autoComplete="off" data-client-secret />
            <button className="btn primary" disabled={!looksLikeSecret(value)}>
              Save
            </button>
          </form>
        </>
      )}
      {saved && (
        <div className="buttons">
          <button className="btn primary" onClick={() => void signIn(true)}>
            Sign in once more
          </button>
          <button className="btn" onClick={() => void saveClientSecret('').then(() => setSaved(''))}>
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}
