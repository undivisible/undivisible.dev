# undivisible.dev web

Moonshine, React 19, UnoCSS and Bun prerender the site to static HTML.

- `/` — the canonical portfolio. Semantic content is prerendered; the ASCII wordmark and field enhance it after hydration. JavaScript-disabled visitors still see the page.
- `/main/` and `/simple/` — permanent redirects to `/`.
- `/lab/` — the full-screen Alpenglow browser desktop. Startup has no time limit; actual startup errors return to the portfolio.
- `/agent` — direct links to the public Markdown snapshots.

Only required first-party application assets trigger the lab's resource-error fallback; blocked analytics and optional album theming are ignored.

The browser reads selected playback from `/api/now-playing` every 15 seconds and on returning to the tab. The Worker prefers recent Mac-published Apple Music, then Spotify currently playing, then Spotify last played; stale playing status expires and no static Last.fm snapshot is used. [Mac publisher, Worker secrets and Spotify setup](apple-music-setup.md) documents freshness windows and authorization. Album colors theme the portfolio, host controls and guest framebuffer palette. Track title, artist and listening/last-played status appear under the name and in the native guest card. The portfolio keeps its accessible name in semantic HTML and paints a high-contrast block wordmark into the ASCII field; desktop also composites page text into the field, while touch layouts keep body copy, links and projects as crisp DOM text. Coarse-pointer tablet layouts use stronger ASCII contrast and opaque text backplates, and full-width CJK glyphs advance by two cells wherever text is composed into the grid. The view fails open to its prerendered content if JavaScript, fonts or canvas rendering stalls. The portfolio places live HKG/KUL, MEL, NYC and TYO clocks plus a visitor-local row under the wordmark, with Hong Kong weather, clock links, wheel scrubbing and the current-status article. New York uses its IANA timezone so daylight-saving changes follow the selected date. Music and palette changes fade in; reduced-motion browsers skip web transitions. The OS shows live keycaps for Esc, Tab and Ctrl+C and a boot-only bars indicator; the original desktop wallpaper geometry stays intact. Window close controls have a shared 32×28 target that takes precedence over titlebar dragging. Music/artwork failures retain the last usable colors.

Selected project copy is curated in `src/data/profile.ts`; the full portfolio is reviewed in root `projects.md`. The résumé source is `content/resume.md`; `RESUME_MARKDOWN_URL` can pin an approved override. The `/resume` page, résumé API and public Markdown use that source. After editing the copy or print layout, run `bun run sync:resume` and `bun run scripts/build-resume.ts --pdf` to regenerate `public/resume.pdf` with the orb's Chromium through `agent-browser`. The static build generates the matching responsive HTML page. Verify the PDF before publishing; generating these local files does not deploy them. Do not silently publish a local draft.

## Commands

| Command                           | Purpose                                         |
| --------------------------------- | ----------------------------------------------- |
| `bun run build`                   | Sync public content, then prerender `out/`      |
| `bun run scripts/build-static.ts` | Prerender using already prepared public content |
| `bun run serve`                   | Serve `out/`; `PORT` defaults to 4321           |
| `bun test`                        | Tests                                           |
| `bun run typecheck`               | TypeScript; also the lint gate                  |
| `bun run format`                  | Prettier check                                  |

## Styling and rendering

`uno.config.ts` owns utility generation and the shared font theme. `src/index.css`
imports feature styles from `src/styles/`; common layout declarations use UnoCSS
`@apply`. Gradients, keyframes, print rules and canvas states remain explicit CSS.
`styles/studies.css` preserves the retired layout studies without shipping them.
`scripts/build-css.ts` compiles directives and utilities, then minifies and hashes
one static stylesheet. There is no CSS engine in the browser.

`src/lib/visuals/` separates the hidden artwork shader and DOM-to-character layout.
The hidden shader renders one pixel per character cell, and a single animation
loop repaints the visible field. Decorative frames are capped at 15 fps; content,
focus and clock changes repaint without waiting for that interval. The sky stays
at normal brightness and uses a 1× backing buffer, separate from the text canvas.
Contrast sampling lives in `hooks/use-sky-contrast.ts` and pauses in hidden tabs.

## Internal Nexnet

The same Worker serves `/v1/*` through a SQLite-backed Durable Object. Static
files continue through the assets binding. Preview and production each have their
own Worker, storage, origin and WebAuthn RP ID. This uses Nexnet's existing signed
protocol and a persistent site-backed authority, not its future consensus chain.
See [the integration notes](os-image/NEXNET.md) for storage, passkeys and ownership.

Local Worker development: `bun run dev:worker`, then open `http://localhost:8790`.
Browser integration checks use an isolated browser and virtual authenticator:
`python3 tests/nexnet-browser.py http://localhost:8790` (Playwright tooling required).
The test refuses production and never registers a real user's passkey.

## Linux image

`public/v86/` contains the committed kernel, initramfs, emulator, BIOS and WebAssembly files. The existing i686 Alpenglow kernel boots a Zig framebuffer desktop (`os-image/de/`) and packaged offline pages. Ordinary site releases do not need the full `scripts/build-de.sh` desktop rebuild.

After a canonical static build, run `bun run scripts/bake-os-content.ts`, then `sh scripts/build-os-initramfs.sh`. This repacks the upstream initramfs with the overlay and a script-free copy of the prerendered homepage and agent pages. The guest has no network. Its `web` app opens NetSurf; `links` is the smaller fallback. The host browser escape control returns to the desktop.

Type `nexnet` in the desktop launcher to open the Nexnet terminal chat. It reads Updates and Public chat from a gateway and lets you create an identity, sign in and post; set `NEXT_PUBLIC_NEXNET_GATEWAY_URL` at build time only to override the internal same-origin gateway (an empty string disables it). Press q outside the editor or Ctrl+C to return to the desktop. See [the bridge, provenance and gateway notes](os-image/NEXNET.md).

## Deployment

### Social banner

Every GET or HEAD of `/og/home.png` invokes the Worker's Browser Run binding to
render a new 1200×630 PNG. The image is not a build artifact. Builds compile only
the rendering page (`/og/render.html`), using the site's real `Ascii` component
and local JetBrains Mono font: a 67×15 grid with 30px/42px regular text. Text is
composed into background cells, not overlaid.

Each render makes an uncached same-origin playback request, samples the selected cover
with the site's album-palette extractor, and captures the completed static frame.
There is no saved-snapshot fallback. Unavailable music or
artwork uses the renderer's deterministic default palette; a browser-rendering
failure returns an uncached 503, never an old PNG. The fixed rendering destination
does not accept caller-supplied URLs or palette overrides.

Both the response and rendering page use `Cache-Control: no-store`; Browser Run's
image-result cache is disabled with `cacheTTL: 0`. `X-OG-Render-Id` and
`X-OG-Generated-At` identify each successful generation. Requests consume Browser
Run usage and incur rendering latency; no schedule, image store or rebuild is
involved. Social crawlers receive a finished PNG without running JavaScript,
although social platforms can still cache cards externally.

Homepage HTML serializes OG and Twitter large-image tags pointing directly at
`https://undivisible.dev/og/home.png`. Test the Worker route through Wrangler, not
the static-only Bun server. Both Wrangler configs declare the browser binding.

`wrangler.production.jsonc` deploys `out/` to Worker `undivisible` in the personal Cloudflare account, serving `undivisible.dev/*`. `wrangler.jsonc` remains the separate `undivisible-next` preview at `next.undivisible.dev`.

For a code-only release preserve the currently approved public Markdown snapshots
and use `SITE_URL=https://undivisible.dev bun run scripts/build-static.ts`. A full
content refresh remains `SITE_URL=https://undivisible.dev bun run build`.

Build the OS host with `SITE_MODE=os SITE_URL=https://next.undivisible.dev bun run build`, then deploy it with `bunx wrangler deploy --config wrangler.jsonc`. Music credentials stay in the Worker's secrets, not the build. Validate sign-in,
posting and passkeys there before approving authentication changes for production.

Production: prepare the static output, then `bunx wrangler deploy --config wrangler.production.jsonc`. Rebuild the native desktop and initramfs when their inputs change. Roll back with `bunx wrangler rollback <previous-version-id> --config wrangler.production.jsonc`.

Kernel and initramfs URLs revalidate on every load. Hashed `/assets/` files are immutable. BIOS/emulator/WebAssembly caches stay unchanged when those files stay unchanged. Check live headers and verify the image after a release.

The browser desktop is Undesk, a Zig framebuffer compositor. Latest Alpenglowed upstream checked on 15 October 2026: `c386c6cf4c1191f39b1e0a6a7ad55835ab17f464`. It uses Wayland and Vulkan/GLES; its integration into this i686 v86 image is not implemented.
