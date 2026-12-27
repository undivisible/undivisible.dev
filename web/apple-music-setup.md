# Publish Apple Music from your Mac

Use the vendored Apple Music Widget Bridge publisher with the existing website Worker and widget.
No MusicKit token, Apple developer account, additional receiver, or upstream widget is needed.
This publishes your listening metadata and artwork publicly at `https://undivisible.dev/api/now-playing`.
It reads the Music app on this Mac only, not playback on an iPhone or another Mac.

## Prepare the receiver and secret

Before installing, have the site operator configure the Worker routes and the private `MUSIC_WRITE_SECRET`.
Use a unique secret with at least 32 random characters, stored in your password manager and the Worker's secret storage.
Use the same value at the Mac installer's Keychain prompt.
Do not put the value in a command, shell history, environment file, browser code, URL, screenshot, or this guide.
Never run the publisher with shell tracing enabled.

The installer starts uploads immediately. Do not install until the receiver is ready and you accept public listening data.
These steps do not deploy the Worker or configure Spotify OAuth.

## Worker configuration

The `MUSIC` binding stores one playback stream in a dedicated `MusicBridge` Durable Object.
Production and preview use separate storage and credentials. Keep `MUSIC_SITE_ORIGIN` set to
the matching canonical origin; it determines Spotify's callback URL.

Before an approved deployment, configure secrets interactively from `web/`:

```sh copy Copy Worker Secret Commands
bunx wrangler secret put MUSIC_WRITE_SECRET --config wrangler.production.jsonc
bunx wrangler secret put SPOTIFY_CLIENT_ID --config wrangler.production.jsonc
bunx wrangler secret put SPOTIFY_CLIENT_SECRET --config wrangler.production.jsonc
```

Use `wrangler.jsonc` and `https://next.undivisible.dev` for staging instead.
Never prefix these names with `NEXT_PUBLIC_`. OAuth refresh/access tokens are stored privately
inside the Durable Object, not in static files or responses.

The Worker treats a playing Apple heartbeat as fresh for **90 seconds**. Without another
heartbeat it becomes last played, even if the Mac sleeps without publishing a stop event.
Apple playback remains preferred for **15 minutes after the last playing heartbeat**;
paused/unavailable updates do not extend that window. Afterward Spotify's currently playing
track wins, then its most recent played track. If Spotify is unavailable, a previously known
track may remain as last played, never indefinitely playing. No track produces an empty widget.
The browser polls every 15 seconds and refreshes when its tab becomes visible.

## Install on the Mac

1. Open Terminal on the Mac whose Music app you want to publish. Use your normal logged-in user, not `sudo`.
2. Open a checkout of this repository containing `web/scripts/apple-music-bridge`.
   Review the [pinned source and license](scripts/apple-music-bridge/README.md).
3. Open Music and play a track, then run these commands from the repository root:

   ```zsh copy Copy Mac Install Commands
   cd web/scripts/apple-music-bridge
   ./install.sh --endpoint 'https://undivisible.dev/api/now-playing'
   ```

4. Allow the Automation request to read Music. The installer prints a JSON reader preflight before it asks for the secret.
5. Enter the private write secret at the secure Keychain prompt. The installer stores it under service `apple-music-widget-bridge`.
   The secret is not stored in the publisher's config file.

The installer copies scripts to `~/Library/Application Support/NowPlayingSync`, writes private config to
`~/.config/now-playing-sync/config`, and starts the per-user LaunchAgent
`io.github.aliffrhn.apple-music-widget-bridge`. No package installation is needed on macOS.
The installer also migrates an old `com.nomunyom.now-playing-sync` installation if present.

To omit artwork, add `--no-artwork` to the install command.
Rerunning the installer replaces the installed scripts and prompts for the secret again.

## Verify on the Mac

Run the installed diagnostic:

```zsh copy Copy Mac Verification Commands
	"$HOME/Library/Application Support/NowPlayingSync/doctor.sh"
	launchctl print "gui/$(id -u)/io.github.aliffrhn.apple-music-widget-bridge"
```

Expect no failed doctor checks and a loaded LaunchAgent.
An optional health-route warning is acceptable for a custom Worker without `/api/now-playing/health`.
Doctor checks local prerequisites, not whether an authenticated write succeeds.

Inspect the public state without a write secret:

```sh copy Copy Public Playback Check
	curl --fail --silent --show-error 'https://undivisible.dev/api/now-playing'
```

Play a track and confirm Apple Music metadata appears. Change tracks and confirm artwork follows the new track.
Pause Music and confirm the widget no longer claims active Apple playback.
Quit Music and check the nonplaying or Spotify fallback state.
Let the Mac sleep or disconnect its network and confirm the Worker expires stale Apple playback.
The publisher sends a playing heartbeat every 30 seconds but cannot publish while asleep.

For upload errors, inspect the private local log:

```zsh copy Copy Publisher Log Command
	tail -n 50 "$HOME/Library/Application Support/NowPlayingSync/now-playing-sync.log"
```

`401` or `403` indicates a receiver credential rejection. Recheck that Keychain and `MUSIC_WRITE_SECRET` match.
If Music remains unavailable, allow Music access under **System Settings > Privacy & Security > Automation**, then restart:

```zsh copy Copy Publisher Restart Command
	launchctl kickstart -k "gui/$(id -u)/io.github.aliffrhn.apple-music-widget-bridge"
```

After a secret rotation, rerun the installer with the same endpoint and the new secret.
The publisher reads Keychain at startup, so changing Keychain alone does not update an already running process.
Do not share complete diagnostic output without reviewing it for personal listening data and local paths.

## Stop or uninstall

From the repository root on the Mac, run:

```zsh copy Copy Publisher Uninstall Command
	./web/scripts/apple-music-bridge/uninstall.sh
```

This removes the LaunchAgent, installed files, local listening cache, config, and Keychain item.
Add `--keep-keychain` only if you want to retain the secret for a later installation.
Keep the repository checkout until you no longer need its uninstaller.
Uninstall does not erase published server state or revoke the Worker's secret. Ask the site operator to clear or rotate those if needed.
The Worker must expire stale state even if the Mac cannot send its final unavailable update.

## Spotify fallback setup is separate

No Spotify credentials are required for the Mac publisher.
The site operator owns Spotify app credentials and server-side token storage.
Register the exact redirect URI `https://undivisible.dev/api/music/spotify/callback`
in your Spotify developer application (and the separate preview callback for staging).
Authorization starts at `/api/music/spotify/authorize` and requires write-secret `Authorization: Bearer` protection for that setup route only.
The OAuth scopes are `user-read-currently-playing` and `user-read-recently-played`.
There are no playback-control, library, or playlist permissions. The Worker uses a short-lived,
single-use state and PKCE challenge, then exchanges the code server-side.

Once the receiver and client secrets are deployed, run this from a trusted terminal. It prompts
without echoing the write secret, sends it through stdin rather than command arguments, and prints
an authorization URL. Open that returned URL in your browser and approve the read-only scopes.
Do this separately for staging before approving a production authentication deployment.

```sh copy Copy Spotify Authorization Command
read -r -s -p 'Music write secret: ' MUSIC_SECRET; printf '\n'
printf 'header = "Authorization: Bearer %s"\n' "$MUSIC_SECRET" |
  curl --config - --fail --silent --show-error --request POST \
    'https://undivisible.dev/api/music/spotify/authorize'
unset MUSIC_SECRET
```

The command uses Bash's `read` flags; run it in Bash on macOS if your default shell is zsh.
Do not paste the secret into a URL, browser console or thread. The callback confirms connection
without displaying tokens. Spotify development-mode restrictions may require adding your Spotify
account as an allowed app user. A provider login or approval cannot be completed by merely deploying.

For the publisher's exact headers, payload, retry behavior, and artwork rules, see the
[publisher protocol reference](scripts/apple-music-bridge/README.md#publisher-protocol-reference).
