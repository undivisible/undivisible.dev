import { z } from "zod";

export interface MusicEnv {
  MUSIC_WRITE_SECRET?: string;
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
  MUSIC_SITE_ORIGIN?: string;
}

export interface MusicStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

const BASE = "/api/now-playing";
const CALLBACK = "/api/music/spotify/callback";
const SCOPES = "user-read-currently-playing user-read-recently-played";
const text = z.string().max(4096).nullable();
const seconds = z.number().finite().nonnegative().nullable();
const stateSchema = z
  .object({
    schemaVersion: z.literal(1),
    status: z.enum(["playing", "paused", "stopped", "not_open", "unavailable"]),
    isPlaying: z.boolean(),
    title: text,
    artist: text,
    album: text,
    albumArtist: text,
    genre: text,
    year: z.number().int().positive().max(9999).nullable(),
    durationSeconds: seconds,
    positionSeconds: seconds,
    persistentId: z
      .string()
      .min(1)
      .max(512)
      .transform((id) => id.toUpperCase())
      .nullable(),
    capturedAt: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine((s) => s.isPlaying === (s.status === "playing"));
type State = z.infer<typeof stateSchema>;
type Selection = {
  state: State;
  source: "apple" | "spotify";
  artworkUrl: string | null;
  trackUrl?: string;
  artistUrl?: string;
};
type Apple = { state: State; lastActiveAt: number | null };
type Artwork = { id: string; version: string; chunks: number; length: number };
type Tokens = { access: string; refresh: string; expires: number };
type OAuth = { state: string; verifier: string; expires: number };
type SpotifyCache = {
  at: number;
  current: Selection | null;
  recent: Selection | null;
};

function empty(at: number): State {
  return {
    schemaVersion: 1,
    status: "unavailable",
    isPlaying: false,
    title: null,
    artist: null,
    album: null,
    albumArtist: null,
    genre: null,
    year: null,
    durationSeconds: null,
    positionSeconds: null,
    persistentId: null,
    capturedAt: new Date(at).toISOString(),
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function sameSecret(actual: string, expected: string): Promise<boolean> {
  const hash = async (value: string) =>
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    );
  const [a, b] = await Promise.all([hash(actual), hash(expected)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readBody(request: Request, limit: number): Promise<Uint8Array> {
  const declared = request.headers.get("Content-Length");
  if (declared && Number(declared) > limit)
    throw new HttpError(413, "Body too large");
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new HttpError(413, "Body too large");
      }
      parts.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
function random(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

const externalUrls = z
  .object({ spotify: z.string().max(4096).optional() })
  .optional();
const artistSchema = z.object({
  name: z.string().max(4096),
  external_urls: externalUrls,
});
const trackSchema = z.object({
  id: z.string().max(512).nullable(),
  name: z.string().max(4096),
  external_urls: externalUrls,
  duration_ms: z.number().finite().nonnegative(),
  artists: z.array(artistSchema).max(100),
  album: z.object({
    name: z.string().max(4096),
    artists: z.array(artistSchema).max(100).optional(),
    images: z
      .array(z.object({ url: z.string().max(4096) }))
      .max(100)
      .optional(),
  }),
  type: z.literal("track"),
});
function safeUrl(value: unknown, host?: string): string | undefined {
  if (typeof value !== "string" || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      (!host || url.hostname === host)
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
function spotifyTrack(
  value: unknown,
  at: number,
  playing: boolean,
  progress: number | null,
): Selection {
  const track = trackSchema.parse(value);
  return {
    source: "spotify",
    artworkUrl: safeUrl(track.album.images?.[0]?.url) ?? null,
    trackUrl: safeUrl(track.external_urls?.spotify, "open.spotify.com"),
    artistUrl: safeUrl(
      track.artists[0]?.external_urls?.spotify,
      "open.spotify.com",
    ),
    state: {
      ...empty(at),
      status: playing ? "playing" : "paused",
      isPlaying: playing,
      title: track.name,
      artist: track.artists
        .map((a) => a.name)
        .join(", ")
        .slice(0, 4096),
      album: track.album.name,
      albumArtist:
        track.album.artists
          ?.map((a) => a.name)
          .join(", ")
          .slice(0, 4096) ?? null,
      durationSeconds: track.duration_ms / 1000,
      positionSeconds: progress === null ? null : progress / 1000,
      persistentId: track.id,
    },
  };
}

/** Requests must be serialized by the owning Durable Object, including writes and OAuth callbacks. */
export function createMusicHandler({
  storage,
  env,
  fetchUpstream = fetch,
  now = Date.now,
}: {
  storage: MusicStorage;
  env: MusicEnv;
  fetchUpstream?: typeof fetch;
  now?: () => number;
}): (request: Request) => Promise<Response> {
  async function clearArtwork(): Promise<void> {
    const old = await storage.get<Artwork>("music:artwork");
    await storage.delete("music:artwork");
    if (old)
      for (let i = 0; i < old.chunks; i++)
        await storage.delete(`music:artwork:${i}`);
  }

  async function upstream(
    url: string,
    init: RequestInit = {},
  ): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetchUpstream(url, {
        ...init,
        redirect: "error",
        signal: controller.signal,
      });
      if (response.status === 204) return null;
      if (!response.ok) throw new Error("Provider unavailable");
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  function redirectURI(): string {
    if (
      !env.SPOTIFY_CLIENT_ID ||
      !env.SPOTIFY_CLIENT_SECRET ||
      !env.MUSIC_SITE_ORIGIN
    )
      throw new HttpError(
        503,
        "Spotify setup requires SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET and MUSIC_SITE_ORIGIN",
      );
    let origin: URL;
    try {
      origin = new URL(env.MUSIC_SITE_ORIGIN);
    } catch {
      throw new HttpError(503, "MUSIC_SITE_ORIGIN must be an HTTPS origin");
    }
    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    )
      throw new HttpError(503, "MUSIC_SITE_ORIGIN must be an HTTPS origin");
    return origin.origin + CALLBACK;
  }

  async function tokenRequest(
    body: URLSearchParams,
    oldRefresh?: string,
  ): Promise<Tokens> {
    const result = z
      .object({
        access_token: z.string().min(1).max(4096),
        refresh_token: z.string().min(1).max(4096).optional(),
        expires_in: z.number().finite().positive(),
        token_type: z.string().refine((v) => v.toLowerCase() === "bearer"),
      })
      .parse(
        await upstream("https://accounts.spotify.com/api/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Basic ${btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`)}`,
          },
          body,
        }),
      );
    const access = result.access_token;
    const refresh = result.refresh_token ?? oldRefresh;
    const expiresIn = result.expires_in;
    if (!refresh) throw new Error("Missing refresh token");
    const tokens = { access, refresh, expires: now() + expiresIn * 1000 };
    await storage.put("music:tokens", tokens);
    return tokens;
  }

  async function spotify(): Promise<SpotifyCache> {
    const cached = await storage.get<SpotifyCache>("music:spotify");
    if (
      cached &&
      now() - cached.at < 30_000 &&
      (!cached.current ||
        now() - Date.parse(cached.current.state.capturedAt) < 90_000)
    )
      return cached;
    const result: SpotifyCache = { at: now(), current: null, recent: null };
    try {
      let tokens = await storage.get<Tokens>("music:tokens");
      if (!tokens) return result;
      redirectURI();
      if (tokens.expires <= now() + 30_000)
        tokens = await tokenRequest(
          new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: tokens.refresh,
          }),
          tokens.refresh,
        );
      const headers = { Authorization: `Bearer ${tokens.access}` };
      try {
        const current = z
          .object({
            is_playing: z.boolean(),
            timestamp: z.number().finite().nonnegative(),
            progress_ms: z.number().finite().nonnegative().nullable(),
            item: trackSchema.nullable(),
          })
          .parse(
            await upstream(
              "https://api.spotify.com/v1/me/player/currently-playing",
              { headers },
            ),
          );
        if (
          current.is_playing === true &&
          current.item &&
          current.timestamp <= now() + 30_000
        )
          result.current = spotifyTrack(
            current.item,
            now(),
            true,
            current.progress_ms,
          );
      } catch {
        /* Recent playback can still be available when the player endpoint fails. */
      }
      if (!result.current) {
        const recent = z
          .object({
            items: z
              .array(
                z.object({
                  track: trackSchema,
                  played_at: z.string().datetime({ offset: true }),
                }),
              )
              .max(100),
          })
          .parse(
            await upstream(
              "https://api.spotify.com/v1/me/player/recently-played?limit=1",
              { headers },
            ),
          );
        const first = recent.items[0];
        if (first) {
          const captured = Date.parse(first.played_at);
          if (captured <= now() + 30_000)
            result.recent = spotifyTrack(first.track, captured, false, null);
        }
      }
    } catch {
      /* Provider failures must not revive a cached playing state. */
    }
    await storage.put("music:spotify", result);
    return result;
  }

  async function selected(): Promise<Selection | null> {
    const apple = await storage.get<Apple>("music:apple");
    const artwork = await storage.get<Artwork>("music:artwork");
    const appleSelection: Selection | null = apple?.state.title
      ? {
          state: apple.state,
          source: "apple",
          artworkUrl:
            artwork && artwork.id === apple.state.persistentId
              ? `${BASE}/artwork?id=${encodeURIComponent(artwork.id)}&v=${encodeURIComponent(artwork.version)}`
              : null,
        }
      : null;
    if (
      appleSelection &&
      apple?.lastActiveAt !== null &&
      apple?.lastActiveAt !== undefined &&
      now() - apple.lastActiveAt < 15 * 60_000
    ) {
      if (appleSelection.state.isPlaying && now() - apple.lastActiveAt < 90_000)
        return appleSelection;
      return {
        ...appleSelection,
        state: { ...appleSelection.state, status: "paused", isPlaying: false },
      };
    }
    const provider = await spotify();
    if (provider.current) return provider.current;
    if (provider.recent) return provider.recent;
    const fallback = await storage.get<Selection>("music:last");
    return fallback
      ? {
          ...fallback,
          artworkUrl:
            fallback.source === "apple" &&
            fallback.state.persistentId === appleSelection?.state.persistentId
              ? (appleSelection?.artworkUrl ?? null)
              : fallback.source === "apple"
                ? null
                : fallback.artworkUrl,
          state: { ...fallback.state, status: "paused", isPlaying: false },
        }
      : null;
  }

  return async (request) => {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      if (
        path === "/api/music/spotify/authorize" &&
        request.method === "POST"
      ) {
        if (!env.MUSIC_WRITE_SECRET)
          throw new HttpError(503, "MUSIC_WRITE_SECRET is not configured");
        if (
          !(await sameSecret(
            request.headers.get("Authorization") ?? "",
            `Bearer ${env.MUSIC_WRITE_SECRET}`,
          ))
        )
          throw new HttpError(401, "Unauthorized");
        const redirect = redirectURI();
        const pending: OAuth = {
          state: random(),
          verifier: random(),
          expires: now() + 600_000,
        };
        const challenge = base64url(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(pending.verifier),
            ),
          ),
        );
        await storage.put("music:oauth", pending);
        const authorize = new URL("https://accounts.spotify.com/authorize");
        authorize.search = new URLSearchParams({
          client_id: env.SPOTIFY_CLIENT_ID!,
          response_type: "code",
          redirect_uri: redirect,
          scope: SCOPES,
          state: pending.state,
          code_challenge_method: "S256",
          code_challenge: challenge,
        }).toString();
        return json({ url: authorize.href });
      }
      if (path === CALLBACK && request.method === "GET") {
        const redirect = redirectURI();
        const pending = await storage.get<OAuth>("music:oauth");
        if (
          !pending ||
          pending.expires <= now() ||
          !(await sameSecret(
            url.searchParams.get("state") ?? "",
            pending.state,
          ))
        )
          throw new HttpError(400, "Invalid or expired authorization state");
        await storage.delete("music:oauth");
        const code = url.searchParams.get("code");
        if (!code || code.length > 4096 || url.searchParams.has("error"))
          throw new HttpError(400, "Authorization was not completed");
        try {
          await tokenRequest(
            new URLSearchParams({
              grant_type: "authorization_code",
              code,
              redirect_uri: redirect,
              code_verifier: pending.verifier,
            }),
          );
        } catch {
          throw new HttpError(
            502,
            "Spotify authorization failed; start authorization again",
          );
        }
        await storage.delete("music:spotify");
        return new Response("Spotify connected. You can close this page.", {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (![BASE, `${BASE}/artwork`, `${BASE}/health`].includes(path))
        return json({ error: "Not found" }, 404);
      if (path === BASE && request.method === "POST") {
        if (!env.MUSIC_WRITE_SECRET)
          throw new HttpError(503, "MUSIC_WRITE_SECRET is not configured");
        if (
          !(await sameSecret(
            request.headers.get("X-Now-Playing-Secret") ?? "",
            env.MUSIC_WRITE_SECRET,
          ))
        )
          throw new HttpError(401, "Unauthorized");
        const type = request.headers
          .get("Content-Type")
          ?.split(";")[0]
          .trim()
          .toLowerCase();
        const action = request.headers.get("X-Now-Playing-Action");
        const previous = await storage.get<Apple>("music:apple");
        if (action === "upload-artwork") {
          if (type !== "image/jpeg")
            throw new HttpError(415, "Expected image/jpeg");
          const id = request.headers
            .get("X-Now-Playing-Persistent-Id")
            ?.toUpperCase();
          if (!id || id !== previous?.state.persistentId)
            throw new HttpError(409, "Artwork does not match current track");
          const bytes = await readBody(request, 2 * 1024 * 1024);
          if (
            bytes.length < 3 ||
            bytes[0] !== 0xff ||
            bytes[1] !== 0xd8 ||
            bytes[2] !== 0xff
          )
            throw new HttpError(400, "Invalid JPEG signature");
          await clearArtwork();
          const chunks = Math.ceil(bytes.length / 65_536);
          for (let i = 0; i < chunks; i++)
            await storage.put(
              `music:artwork:${i}`,
              bytes.slice(i * 65_536, (i + 1) * 65_536),
            );
          await storage.put("music:artwork", {
            id,
            version: random(),
            chunks,
            length: bytes.length,
          } satisfies Artwork);
          return json({ ok: true });
        }
        if (action) throw new HttpError(400, "Unknown publisher action");
        if (type !== "application/json")
          throw new HttpError(415, "Expected application/json");
        const bytes = await readBody(request, 64 * 1024);
        let input: unknown;
        try {
          input = JSON.parse(
            new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(
              bytes,
            ),
          );
        } catch {
          throw new HttpError(400, "Invalid JSON");
        }
        let state: State;
        try {
          state = stateSchema.parse(input);
        } catch {
          throw new HttpError(400, "Invalid v1 playback state");
        }
        const captured = Date.parse(state.capturedAt);
        if (captured > now() + 30_000)
          throw new HttpError(400, "Capture is too far in the future");
        if (previous && captured <= Date.parse(previous.state.capturedAt))
          throw new HttpError(409, "Stale playback state");
        if (previous?.state.title && !state.title && !state.isPlaying)
          state = {
            ...previous.state,
            status: state.status,
            isPlaying: false,
            capturedAt: state.capturedAt,
          };
        const sameTrack =
          previous?.state.persistentId === state.persistentId &&
          previous?.state.title === state.title &&
          previous?.state.artist === state.artist;
        const lastActiveAt = state.isPlaying
          ? Math.min(captured, now())
          : sameTrack
            ? (previous?.lastActiveAt ?? null)
            : null;
        await storage.put("music:apple", {
          state,
          lastActiveAt,
        } satisfies Apple);
        if (previous?.state.persistentId !== state.persistentId)
          await clearArtwork();
        if (state.title)
          await storage.put("music:last", {
            state,
            source: "apple",
            artworkUrl: null,
          } satisfies Selection);
        return json({ ok: true });
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        const response = json({ error: "Method not allowed" }, 405);
        response.headers.set(
          "Allow",
          path === BASE ? "GET, HEAD, POST" : "GET, HEAD",
        );
        return response;
      }
      let response: Response;
      if (path === `${BASE}/health`)
        response = json({ ok: true, version: "1" });
      else if (path === `${BASE}/artwork`) {
        const art = await storage.get<Artwork>("music:artwork");
        if (
          !art ||
          url.searchParams.get("id") !== art.id ||
          url.searchParams.get("v") !== art.version
        )
          response = json({ error: "Not found" }, 404);
        else {
          const bytes = new Uint8Array(art.length);
          for (let i = 0; i < art.chunks; i++) {
            const chunk = await storage.get<Uint8Array>(`music:artwork:${i}`);
            if (!chunk) throw new HttpError(404, "Artwork not found");
            bytes.set(chunk, i * 65_536);
          }
          response = new Response(bytes, {
            headers: {
              "Content-Type": "image/jpeg",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
      } else {
        const selection = await selected();
        if (selection?.source === "spotify")
          await storage.put("music:last", selection);
        response = json(
          selection
            ? {
                ...selection.state,
                source: selection.source,
                artworkUrl: selection.artworkUrl,
                trackUrl: selection.trackUrl,
                artistUrl: selection.artistUrl,
              }
            : { ...empty(now()), source: null, artworkUrl: null },
        );
      }
      response.headers.set("Access-Control-Allow-Origin", "*");
      return request.method === "HEAD"
        ? new Response(null, {
            status: response.status,
            headers: response.headers,
          })
        : response;
    } catch (error) {
      return json(
        {
          error:
            error instanceof HttpError
              ? error.message
              : "Music service unavailable",
        },
        error instanceof HttpError ? error.status : 503,
      );
    }
  };
}
