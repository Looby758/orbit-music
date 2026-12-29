# Orbit Music

The phone app for Orbit's music player: your own music, straight from your Google Drive music
folder or your own computer (over Tailscale or home Wi-Fi), with the same playlists, liked songs and
play counts as Orbit on your computer.

It's a web app you add to your phone's home screen. It runs from GitHub Pages at
`https://looby758.github.io/orbit-music/`.

## What it does

- Connects either to **your own computer** (via the built-in zero-dependency companion server over
  Tailscale or Wi-Fi — no Google sign-in or hourly reconnects) or to **Google Drive**, reading the
  music folder Orbit uses (MP3, M4A, FLAC, WAV, OGG, Opus) including the folders inside it.
- Shows songs, albums, artists, playlists, Liked songs, Recently added and Most played, with the
  covers and details saved inside the MP3 files.
- Plays with the lock screen and headphone controls, shuffle, repeat and Up next.
- Crossfades between songs (Settings → Playing, up to 12 seconds). iPhones don't let web apps change a
  song's volume, so there the sound goes through Web Audio once crossfade is on.
- An equaliser like Orbit's on the computer (the same ten bands, preamp and presets): from the
  **Equaliser** button in the full player, or Settings → Playing. It's kept on this phone. Once it's
  on, the sound goes through Web Audio.
- Likes, plays and playlist changes are written to `orbit-music.json` in the music folder, the same
  file Orbit on the computer uses, so both stay in step.
- Downloads songs, albums or playlists to the phone for playing with no signal.
- **Control my computer**: with the phone remote turned on in Orbit (Music page → phone button),
  Home shows each computer; tap one to play, pause, skip, seek, change the volume and pick from Up
  next there. Orbit says where its remote is in `orbit-remote-<computer>.json` in the music folder.
  The phone needs to be on the same Wi-Fi.

## Setting it up (once)

### Option A: My own server (Tailscale or home Wi-Fi — no Google sign-in)

Great if you sync your Orbit music folder to an always-on PC/Mac/Linux box (for example with
Syncthing) and want instant streaming with no hourly Google reconnects. Requires Node.js 18+ (zero
extra packages to install).

1. On the computer that holds your music folder, run the companion server:
   ```
   node server/orbit-music-server.mjs "/path/to/your/music"
   ```
   Optional flags: `--port 4875`, `--token <passkey>`, `--name "My Music"`.
2. If you open Orbit Music on GitHub Pages (`https://…`), browsers require your server address to
   use `https://` as well. With [Tailscale](https://tailscale.com) installed on that computer and
   your phone, run this once on the computer to get automatic private HTTPS:
   ```
   tailscale serve --bg 4875
   ```
   Tailscale prints your private `https://<computer>.<tailnet>.ts.net` address.
3. Open Orbit Music on your phone, tap **My own server**, paste that address (and optional passkey)
   and tap **Connect**.
4. Add it to the home screen: Safari → Share → **Add to Home Screen** (Android Chrome: ⋮ → **Add to
   Home screen**).

*(Alternatively, if you run `npm run build` on the server computer, the companion server also serves
the built Orbit Music web app itself at `http://<computer>:4875` so you can open it directly without
GitHub Pages.)*

### Option B: Google Drive

1. **Turn on GitHub Pages** for this repository: Settings → Pages → Source: **GitHub Actions**.
   Every push to `main` then publishes the app.
2. **Make a Google client ID** in the same Google Cloud project as Orbit's Google sign-in:
   - Enable the **Google Drive API**.
   - Credentials → Create credentials → OAuth client ID → **Web application**.
   - Authorised redirect URIs: `https://looby758.github.io/orbit-music/`
   - If the project is in testing, add your Google account under OAuth consent screen → Audience →
     Test users.
3. Open the app on your phone, tap **Google Drive**, paste the client ID, sign in and choose your
   music folder.
4. Add it to the home screen: Safari → Share → **Add to Home Screen** (Android Chrome: ⋮ → **Add to
   Home screen**).

## Things to know

- Downloaded songs always play from the phone, signed in to Google or not.
- Google gives the app a key that lasts about an hour. After that the app still opens straight away
  (downloaded songs play) and shows a "Reconnect" bar: one tap goes to Google and straight back.
- **Stay signed in** (Settings → Google account): paste the client ID's **Client secret** (Google
  Cloud → Credentials → the Orbit Music client) and the app gets new keys by itself in the
  background, with no trip to Google at all. Publish the app under OAuth consent screen → Audience,
  or Google ends that long-lasting key every 7 days while it's in "Testing". The secret stays on the
  phone.
- If a song's file comes back in Drive with a new id (same name and size), its download is kept
  rather than fetched again. Downloads stopped by losing sign-in or signal carry on afterwards.
- Downloaded songs live inside the app's own storage on the phone, not in the Files app.

## Working on it

```
npm install
npm run dev        # http://localhost:5173
npm test
npm run build      # into dist/
```

`src/musicLibrary.ts` is a copy of `src/shared/musicLibrary.ts` from Orbit (notes-app), so both
read and change `orbit-music.json` the same way (including `months`, the plays kept by month for
Orbit's listening stats). Keep them the same.
