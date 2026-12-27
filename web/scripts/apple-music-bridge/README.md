# Vendored Mac publisher

Source: [aliffrhn/apple-music-widget-bridge](https://github.com/aliffrhn/apple-music-widget-bridge/tree/96516ded091c0c4ba4b5e4c59c5d7557a2dde771).
Pinned revision: `96516ded091c0c4ba4b5e4c59c5d7557a2dde771`.
License: MIT, copyright 2026 Alif Farhan Widyanto. See [LICENSE](LICENSE).

The six shell scripts and the LaunchAgent template are byte-for-byte upstream copies.
There are no local publisher modifications. The receiver and upstream widget are not vendored.
This site uses its existing Worker and widget.

Follow [the Mac setup guide](../../apple-music-setup.md) before running the installer.
The install starts authenticated writes immediately. Do not run these scripts on Linux.

## Publisher protocol reference

The [pinned upstream contract](https://github.com/aliffrhn/apple-music-widget-bridge/blob/96516ded091c0c4ba4b5e4c59c5d7557a2dde771/docs/endpoint-contract.md)
defines protocol version 1. The actual publisher behavior is in [sync-now-playing.sh](sync-now-playing.sh).

### State writes

- `POST https://undivisible.dev/api/now-playing` uses `Content-Type: application/json` and `X-Now-Playing-Secret`.
  The value must match the Worker's `MUSIC_WRITE_SECRET`. Publisher writes do not use Bearer authorization.
- `schemaVersion` is the integer `1`. `status` is `playing`, `paused`, `stopped`, `not_open`, or `unavailable`.
  `isPlaying` is a boolean and is true only for `playing`.
- `title`, `artist`, `album`, `albumArtist`, `genre`, and `persistentId` are strings or null.
  `year` is a positive integer or null. `durationSeconds` and `positionSeconds` are numbers or null.
  `capturedAt` is an ISO 8601 timestamp from the Mac at the time of the read.
- The publisher polls every 5 seconds. It sends on a change to status, persistent ID, title, artist, or album.
  While playing, it also sends a heartbeat after 30 seconds since the last successful upload.
  Paused, stopped, not-open, and unavailable states have no periodic heartbeat.
- A private last-track cache fills empty track fields, even in not-open or unavailable states.
  Non-null track metadata alone does not mean playback is active. Seeking does not trigger an immediate upload.
- Any `2xx` acknowledges state writes. The response body is ignored.
  Connection failures, `408`, `425`, `429`, and `5xx` retry up to four total attempts with 1, 2, and 4 second delays.
  The connection timeout is 5 seconds and each request timeout is 12 seconds.
- On `INT`, `TERM`, or `HUP`, the publisher attempts one final `unavailable` write, with cached track fields if available.
  Sleep, power loss, and network loss can prevent this write.

The receiver must enforce its own freshness expiry and reject older `capturedAt` updates.
Expiry needs room for the 30-second playing heartbeat and transient failures.
The Mac must have an accurate clock. Spotify fallback and the expiry threshold belong to the Worker, not these scripts.

### Artwork writes and public reads

- Artwork is another `POST` to the **same base endpoint**, not to `/api/now-playing/artwork`.
  It uses `X-Now-Playing-Secret`, `X-Now-Playing-Action: upload-artwork`,
  `X-Now-Playing-Persistent-Id`, and `Content-Type: image/jpeg`, with raw image bytes as the body.
- After an accepted state write, the publisher attempts artwork for a persistent ID matching 8 to 32 hex characters.
  It uppercases that ID for the artwork header. The receiver must handle this consistently with the state ID.
  Persistent IDs identify a local Music track, not an Apple catalog entry.
- The extractor converts artwork to JPEG with its longest edge at most 600 pixels and a limit of 2 MiB.
  The uploader also permits PNG from an overridden reader, but the bundled extractor emits JPEG only.
  Validate the actual bytes, size, and current track ID on the receiver.
- A successful artwork response must be `2xx` and valid JSON containing `"ok": true`.
  There are up to three attempts with 1 and 2 second delays, a 5 second connection timeout, and a 20 second request timeout.
  HTTP `4xx` does not retry within that poll. A failed artwork upload can be tried again after a later accepted state write.
- The publisher remembers the last successfully uploaded artwork ID locally.
  If server storage is cleared, remove the local `uploaded-artwork-ids` file to allow re-upload on the next state write.
  Reinstalling with a different endpoint resets upload bookkeeping, but reinstalling with the same endpoint does not.
- Public `GET /api/now-playing` returns state plus `artworkUrl`, a string or null, without credentials.
  The widget fetches that URL, normally `/api/now-playing/artwork?id=...&v=...`.
  An artwork read for a nonmatching ID must return `404`, not a different track's artwork.
- Doctor checks optional `GET /api/now-playing/health`. A missing health route is a warning, not a failed installation.

### Secret handling

The installer prompts through macOS `security add-generic-password ... -w` without a secret argument.
The Keychain service is `apple-music-widget-bridge`, and the account is the installing macOS username.
The publisher reads the secret at startup, rejects empty or multiline secrets, and supplies the escaped secret to curl through stdin.
It restricts transfers to HTTPS, does not follow redirects, and does not put the secret in curl's arguments.
Config and state files have mode `600`. The install and config directories have mode `700`.

### Uninstall

`uninstall.sh` unloads the current and legacy LaunchAgents, removes their plists, deletes the installed scripts,
logs, local track cache, upload bookkeeping, and config, and removes the current and legacy Keychain items by default.
`--keep-keychain` retains those Keychain items. It does not delete server data or revoke the server write secret.
Stopping the agent may send a final unavailable state before removal.

## Update and static verification

Review upstream changes before replacing all vendored files together. Update the pinned revision and retain the license.
With an upstream checkout at the pinned revision in `UPSTREAM`, run from the repository root:

```sh
for file in now-playing.sh sync-now-playing.sh artwork.sh install.sh doctor.sh uninstall.sh io.github.aliffrhn.apple-music-widget-bridge.plist.template LICENSE; do
	cmp "web/scripts/apple-music-bridge/$file" "$UPSTREAM/$file" || exit 1
done
for file in web/scripts/apple-music-bridge/*.sh; do
	zsh -n "$file" || exit 1
done
```

`zsh -n` parses without executing. Runtime checks require the user's Mac, Music app, Automation permission,
Keychain access, launchd, and a configured receiver.
