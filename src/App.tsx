import { useEffect } from 'react'
import { Home, Search, WifiOff } from 'lucide-react'
import { startLibrary, useLibrary } from './library'
import { signIn } from './google'
import { restoreSession } from './player'
import { currentPage, tab, useNav } from './nav'
import { PageView } from './ui/Pages'
import { MiniPlayer, NowPlaying } from './ui/Player'
import { Setup } from './ui/Setup'
import { useState } from 'react'

export default function App() {
  const ready = useLibrary((s) => s.ready)
  const folder = useLibrary((s) => s.folder)
  const signedIn = useLibrary((s) => s.signedIn)
  const needsSignIn = useLibrary((s) => s.needsSignIn)
  const error = useLibrary((s) => s.error)
  const page = useNav(currentPage)
  const online = useOnline()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // If something saved on the phone can't be read, open anyway (and say so) rather than stay blank.
    void startLibrary()
      .then(restoreSession)
      .catch((err: unknown) => {
        console.error(err)
        if (!useLibrary.getState().ready) setFailed(true)
      })
  }, [])
  if (!ready) return <Starting failed={failed} />
  // Set up once: client ID, sign-in, folder. Once there's a folder, the app works even signed out (downloads play).
  if (!folder) return <Setup />
  const onSearch = page.kind === 'search'
  return (
    <>
      {!online && (
        <div className="banner" data-offline>
          <WifiOff size={16} /> Offline: your downloaded songs still play.
        </div>
      )}
      {online && needsSignIn && !signedIn && (
        <ReconnectBar />
      )}
      {error && (
        <button className="banner error" onClick={() => useLibrary.setState({ error: null })}>
          {error} (tap to hide)
        </button>
      )}
      <main>
        <PageView />
      </main>
      <footer className="dock">
        <MiniPlayer />
        <nav className="tabs">
          <button className={!onSearch ? 'on' : ''} onClick={() => tab({ kind: 'home' })} data-tab="home">
            <Home size={22} />
            Home
          </button>
          <button className={onSearch ? 'on' : ''} onClick={() => tab({ kind: 'search' })} data-tab="search">
            <Search size={22} />
            Search
          </button>
        </nav>
      </footer>
      <NowPlaying />
    </>
  )
}

function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = (): void => setOnline(navigator.onLine)
    window.addEventListener('online', on)
    window.addEventListener('offline', on)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', on)
    }
  }, [])
  return online
}

/** While the app reads what's saved on the phone (usually a moment); says so if it takes a while. */
function Starting({ failed }: { failed: boolean }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), 4000)
    return () => clearTimeout(t)
  }, [])
  return (
    <div className="starting" data-starting>
      <img src="./icon.svg" alt="" width={64} height={64} />
      {(slow || failed) && (
        <>
          <p>{failed ? 'Orbit Music couldn’t read what’s saved on this phone. Close the app fully and open it again, or tap Try again.' : 'Orbit Music is taking a while to open.'}</p>
          <button className="btn primary" onClick={() => location.reload()}>
            Try again
          </button>
        </>
      )}
    </div>
  )
}

/** Goes to Google for a new key. Shows that something is happening, and why not if it can't. */
function ReconnectBar() {
  const [going, setGoing] = useState(false)
  const tap = (): void => {
    if (going) return
    setGoing(true)
    signIn().catch((err: unknown) => {
      setGoing(false)
      useLibrary.setState({ error: `Couldn’t go to Google: ${err instanceof Error ? err.message : String(err)}` })
    })
    // If the phone hasn't left for Google's page after a while, let the bar be tapped again.
    setTimeout(() => setGoing(false), 8000)
  }
  return (
    <button className="banner action" onClick={tap} data-reconnect>
      {going ? 'Opening Google…' : 'Reconnect to Google to play songs that aren’t downloaded. Tap here.'}
    </button>
  )
}
