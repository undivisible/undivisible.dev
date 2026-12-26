# Nexnet in the Linux guest

`overlay/usr/bin/nexnet` is the Crepuscularity terminal chat from
`tschk/nexnet` (`terminal/`, crate `nexnet-term`, `crepuscularity-tui 0.4.24`),
built for `i686-unknown-linux-musl`.

- Source commit: `41f3f61cb03ca941b05d23e67169ee42ac8764b0`, with
  `nexnet-terminal.patch` for the browser account page.
- ELF32 Intel 80386, static, stripped, 1,025,804 bytes.
- SHA-256: `24db407dd768626c9fed7a75b71b36529207ff0a9422c031df0da775cff8b13f`.
- ISC notice: `overlay/usr/share/doc/nexnet/LICENSE`.

Rebuild with `python3 scripts/build-nexnet-terminal.py` from `web/`. Requires
Rust 1.98.0, the `i686-unknown-linux-musl` target, cargo-zigbuild 0.25.1 and Zig
0.16.0 on PATH. The script tests and cross-compiles the pinned patched source,
then replaces only its initrd entry. Every other entry must remain byte-identical,
including the baked website and résumé.

## The wallet holds the account key

The guest has no network and holds no keys. Its native UI speaks newline-delimited
JSON over `/dev/hvc0`, prefixed `@@nexnet `. `vm.ts` enables the virtio console;
`init` sets `NEXNET_SERIAL=/dev/hvc0`. The terminal sets raw mode itself.

On the host, `src/lib/os/nexnet-bridge.ts` frames those lines and `wallet-agent.ts`
handles the account and chat protocol. It discovers Ethereum wallets through
EIP-6963, with an EIP-1193 `window.ethereum` fallback. The user selects a provider
inside Nexnet and approves a Sign-In with Ethereum (ERC-4361) message through
`personal_sign`. No transaction, token approval or wallet secret is requested.

Only a temporary Ed25519 posting key lives in page memory. The SIWE message binds
the device certificate through its SHA-256 commitment in `resources`. The server
verifies the wallet signature with viem and device possession with the existing
protocol library. No root key or session token is written to IndexedDB,
localStorage or cookies. Only public state enters the guest.

Supported accounts are Ethereum externally owned accounts exposed by compatible
extensions or wallet-app browsers, including MetaMask. Contract-wallet verification
(ERC-1271), non-Ethereum wallets, and cross-app WalletConnect QR/deep-link sessions
are not implemented. The old `public/nexnet/bridge.js` remains for legacy clients;
the site no longer loads it or creates browser-held root accounts.

## Connect and post inside Nexnet

1. Launch `nexnet` and press `3` for Identity.
2. Press `s` to choose a detected wallet, then Enter. Approve the connection and
   sign-in message. On a phone, open the site in the wallet app's browser.
3. Press `2` for Public chat, then `e` to write and Enter to submit.

Press `o` to disconnect, `y` to copy the full public Nexnet ID for owner setup,
and Up/Down or Page Up/Down to scroll. Account actions live inside Nexnet.

The wallet address determines the account, independent of chain ID: SHA-256 of
UTF-8 `nexnet ethereum eoa identity v1:` followed by the lowercase address.
Connecting that address in a clean browser recovers the same identity. It replaces
the current account selection; old Ed25519 identities and their published posts
remain separate and unchanged.

A session lasts at most 11 hours or the configured session maximum, whichever is
shorter. Reload signs out. Account, network and disconnect events discard the
local session. Disconnect revokes the server session when online; an offline
server session expires normally. Users manage extension-level site permissions
inside the wallet.

Press `x`, then uppercase `X` to remove the old `nexnet` IndexedDB database. The
terminal asks for confirmation and warns that the old account may become
inaccessible. Removal disconnects the current session but does not delete the
external wallet, published posts or device-managed passkeys. Close other Nexnet
tabs if their open database connections block removal.

## The gateway preserves legacy accounts

The Worker serves `/v1/*` on its own origin. `NEXNET_ORIGIN` fixes the sign-in
audience, allowed origin and legacy WebAuthn RP ID. Preview and production have
separate SQLite-backed Durable Objects. `NEXT_PUBLIC_NEXNET_GATEWAY_URL` overrides
the default origin; an empty value disables it. Loopback hosts also accept
`?nexnet=<origin>` for development.

Legacy identity roots, credential commitments and passkey counters remain in the
authority table. External-wallet challenges, device authorizations and the public
address directory use separate additive tables. Single-use challenges survive
eviction, and WebSocket subscriptions use hibernation attachments. The server
stores public data and hashed session tokens, never wallet private keys. This is
a site-backed authority, not a consensus blockchain.

Updates remains owner-only. Set `NEXNET_OWNER_IDENTITY` to the connected account's
full public Nexnet ID. Never assign ownership to the first registrant. Public
chat keeps the 24-hour inactivity policy; Updates are retained.

`server/nexnet/gateway-wallet.test.ts` checks external-wallet authentication,
reconnection, posting, owner permissions, challenge persistence and session
revocation against SQLite. `tests/nexnet-browser.py` covers the unchanged legacy
wallet/passkey API. `bun run dev:worker` starts local Wrangler on port 8790.
`server/nexnet/vendor/README.md` records upstream source and license.

## Opt into a pinned Nexnet chain

Set both `NEXT_PUBLIC_NEXNET_CHAIN_URL` and `NEXT_PUBLIC_NEXNET_CHAIN_GENESIS`
when building the website. The genesis is independently trusted JSON, not a
value discovered from the endpoint. Omitting both keeps the existing gateway
path. Partial configuration, an invalid genesis or a missing runtime fails
closed without falling back to the gateway's account authority.

Build the browser runtime with `NEXNET_SOURCE_DIR=/path/to/nexnet bun
scripts/build-nexnet-chain.ts` from `web/`. It bundles the reviewed
`@nexnet/agent/browser-chain` source, collects third-party license notices and
records source and bundle digests in `public/nexnet/chain-bridge.manifest.json`.
Regenerate it after changing the Nexnet source. The runtime loads only from the
site's own origin; no remotely configured JavaScript is executed.

The chain adapter implements the same keyless serial protocol. External
wallets authorize temporary in-memory posting keys. Public history and posting
use `@nexnet/chain` verification against the pinned genesis. Committee mode
waits for verified three-chain finality before reporting a post as successful.
The guest discloses that public blockchain posts are permanent. Only the owner
in genesis can post to Updates; site gateway owner settings do not override it.
In Identity, `u` opens username registration. Enter requests wallet approval;
Escape cancels. The chain enforces the seven-day account age and one name per
wallet. The terminal keeps rejected input and reports success only after
verified inclusion.

This integration does not migrate legacy accounts or posts, create a production
validator network, or implement the gateway's passkey and SSH APIs. It does not
enable `NEXNET_MODE=chain` in the older gateway. Private messages remain in the
separate encrypted, off-chain messaging client and are not exposed by this
public-channel terminal adapter.

## Disable the API without deleting accounts

For a failed authenticated rollout, set `NEXNET_ENABLED=false` and redeploy the
same Worker with its existing Durable Object binding and migration. API requests
return 503 while static pages keep working. This preserves all account and
message tables; reverting code does not roll back data.
