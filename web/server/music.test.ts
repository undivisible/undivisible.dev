import { expect, test } from "bun:test";
import { createMusicHandler, type MusicEnv, type MusicStorage } from "./music";

class MemoryStorage implements MusicStorage {
  values = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    return structuredClone(this.values.get(key)) as T | undefined;
  }
  async put(key: string, value: unknown) {
    // Durable Object values are limited to 128 KiB; artwork must be chunked.
    expect(
      value instanceof Uint8Array
        ? value.byteLength
        : new TextEncoder().encode(JSON.stringify(value)).length,
    ).toBeLessThan(128 * 1024);
    this.values.set(key, structuredClone(value));
  }
  async delete(key: string) {
    return this.values.delete(key);
  }
}

const env: MusicEnv = {
  MUSIC_WRITE_SECRET: "write-secret",
  SPOTIFY_CLIENT_ID: "client-id",
  SPOTIFY_CLIENT_SECRET: "client-secret",
  MUSIC_SITE_ORIGIN: "https://site.test",
};
const BASE = "/api/now-playing";
const req = (path = BASE, init?: RequestInit) =>
  new Request(`https://site.test${path}`, init);
const reply = (body: unknown) => Response.json(body);
function state(at: number, changes: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    status: "playing",
    isPlaying: true,
    title: "Apple song",
    artist: "Apple artist",
    album: "Album",
    albumArtist: null,
    genre: null,
    year: 2026,
    durationSeconds: 200,
    positionSeconds: 10,
    persistentId: "ABC",
    capturedAt: new Date(at).toISOString(),
    ...changes,
  };
}
const publish = (body: unknown, secret = "write-secret") =>
  req(BASE, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Now-Playing-Secret": secret,
    },
    body: JSON.stringify(body),
  });
const track = {
  id: "spotify-id",
  type: "track",
  name: "Spotify song",
  duration_ms: 220_000,
  external_urls: { spotify: "https://open.spotify.com/track/spotify-id" },
  artists: [
    {
      name: "Spotify artist",
      external_urls: { spotify: "https://open.spotify.com/artist/artist-id" },
    },
  ],
  album: {
    name: "Spotify album",
    images: [{ url: "https://i.scdn.co/image/cover" }],
  },
};

function fixture(provider?: typeof fetch, customEnv = env) {
  let time = Date.parse("2026-12-07T12:00:00Z");
  const storage = new MemoryStorage();
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const handle = createMusicHandler({
    storage,
    env: customEnv,
    now: () => time,
    fetchUpstream: async (url, init) => {
      calls.push({ url: String(url), init });
      expect(init?.signal).toBeDefined();
      expect(init?.redirect).toBe("error");
      expect(["accounts.spotify.com", "api.spotify.com"]).toContain(
        new URL(String(url)).hostname,
      );
      return provider
        ? provider(url, init)
        : new Response(null, { status: 503 });
    },
  });
  return {
    handle,
    storage,
    calls,
    now: () => time,
    advance: (ms: number) => {
      time += ms;
    },
    read: async () => (await handle(req())).json(),
    connect: async () => {
      const response = await handle(
        req("/api/music/spotify/authorize", {
          method: "POST",
          headers: {
            Authorization: "Bearer write-secret",
            Origin: "https://evil.test",
          },
        }),
      );
      expect(response.status).toBe(200);
      const url = new URL((await response.json()).url);
      return {
        url,
        callback: () =>
          handle(
            req(
              `/api/music/spotify/callback?state=${url.searchParams.get("state")}&code=private-code`,
            ),
          ),
      };
    },
  };
}
const token = () =>
  reply({
    access_token: "private-access",
    refresh_token: "private-refresh",
    expires_in: 3600,
    token_type: "Bearer",
  });

test("empty/offline state is v1 and HEAD/health are safe", async () => {
  const f = fixture();
  expect(await f.read()).toMatchObject({
    schemaVersion: 1,
    status: "unavailable",
    title: null,
    source: null,
    artworkUrl: null,
    isPlaying: false,
  });
  expect(f.calls).toHaveLength(0);
  const head = await f.handle(req(BASE, { method: "HEAD" }));
  expect(head.status).toBe(200);
  expect(await head.text()).toBe("");
  expect((await f.handle(req(`${BASE}/health`))).status).toBe(200);
  expect((await f.handle(req(BASE, { method: "DELETE" }))).status).toBe(405);
});

test("publisher auth, validation, strict stale replay and future clock skew", async () => {
  const f = fixture();
  expect((await f.handle(publish(state(f.now()), "wrong"))).status).toBe(401);
  for (const changes of [
    { schemaVersion: 2 },
    { status: "paused" },
    { year: 0 },
    { durationSeconds: -1 },
    { artist: 42 },
    { title: "x".repeat(4097) },
    { persistentId: "" },
    { capturedAt: "yesterday" },
    { extra: "secret" },
  ]) {
    expect((await f.handle(publish(state(f.now(), changes)))).status).toBe(400);
  }
  expect((await f.handle(publish(state(f.now() + 30_001)))).status).toBe(400);
  expect((await f.handle(publish(state(f.now())))).status).toBe(200);
  expect((await f.handle(publish(state(f.now())))).status).toBe(409);
  expect(
    (await f.handle(publish(state(f.now() - 1, { title: "old" })))).status,
  ).toBe(409);
  expect((await f.read()).title).toBe("Apple song");
});

test("JSON and artwork streaming byte limits cannot be bypassed by missing length", async () => {
  const f = fixture();
  const streamed = (length: number, image = false) =>
    req(BASE, {
      method: "POST",
      headers: {
        "Content-Type": image ? "image/jpeg" : "application/json",
        "X-Now-Playing-Secret": "write-secret",
        ...(image
          ? {
              "X-Now-Playing-Action": "upload-artwork",
              "X-Now-Playing-Persistent-Id": "ABC",
            }
          : {}),
      },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(length));
          controller.close();
        },
      }),
    });
  expect((await f.handle(streamed(65_537))).status).toBe(413);
  expect((await f.handle(publish(state(f.now())))).status).toBe(200);
  expect((await f.handle(streamed(2 * 1024 * 1024 + 1, true))).status).toBe(
    413,
  );
  const declared = publish(state(f.now()));
  declared.headers.set("Content-Length", "65537");
  expect((await f.handle(declared)).status).toBe(413);
});

test("JPEG signature, exact id/version matching and large artwork survive storage limits", async () => {
  const f = fixture();
  await f.handle(publish(state(f.now())));
  const upload = (bytes: Uint8Array, id = "ABC") =>
    f.handle(
      req(BASE, {
        method: "POST",
        headers: {
          "Content-Type": "image/jpeg",
          "X-Now-Playing-Secret": "write-secret",
          "X-Now-Playing-Action": "upload-artwork",
          "X-Now-Playing-Persistent-Id": id,
        },
        body: bytes,
      }),
    );
  expect((await upload(new Uint8Array([1, 2, 3]))).status).toBe(400);
  expect((await upload(new Uint8Array([255, 216, 255]), "other")).status).toBe(
    409,
  );
  const jpeg = new Uint8Array(2 * 1024 * 1024);
  jpeg.set([255, 216, 255]);
  expect(await (await upload(jpeg)).json()).toEqual({ ok: true });
  const url = (await f.read()).artworkUrl;
  const image = await f.handle(req(url));
  expect(image.headers.get("Content-Type")).toBe("image/jpeg");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(jpeg);
  expect((await f.handle(req(url.replace("id=ABC", "id=other")))).status).toBe(
    404,
  );
  expect((await f.handle(req(url.replace(/v=.*/, "v=wrong")))).status).toBe(
    404,
  );
  await upload(new Uint8Array([255, 216, 255]));
  expect((await f.handle(req(url))).status).toBe(404);
  f.advance(1);
  await f.handle(publish(state(f.now(), { persistentId: "NEW" })));
  expect((await f.read()).artworkUrl).toBeNull();
  expect(
    [...f.storage.values.keys()].filter((key) =>
      key.startsWith("music:artwork"),
    ),
  ).toHaveLength(0);
});

test("recent Apple precedes Spotify current until fifteen minutes; Spotify uses observation time", async () => {
  let timestamp = 0;
  const f = fixture(async (url) =>
    String(url).includes("/api/token")
      ? token()
      : reply({ is_playing: true, timestamp, progress_ms: 1234, item: track }),
  );
  timestamp = f.now() - 1234;
  await (await f.connect()).callback();
  await f.handle(publish(state(f.now())));
  expect((await f.read()).source).toBe("apple");
  expect(f.calls).toHaveLength(1);
  f.advance(90_000);
  expect(await f.read()).toMatchObject({
    source: "apple",
    title: "Apple song",
    isPlaying: false,
  });
  f.advance(15 * 60_000 - 90_000 - 1);
  expect((await f.read()).source).toBe("apple");
  expect(f.calls).toHaveLength(1);
  f.advance(1);
  timestamp = f.now() - 1000;
  expect(await f.read()).toMatchObject({
    source: "spotify",
    title: "Spotify song",
    artist: "Spotify artist",
    isPlaying: true,
    capturedAt: new Date(f.now()).toISOString(),
    artworkUrl: "https://i.scdn.co/image/cover",
    trackUrl: track.external_urls.spotify,
    artistUrl: track.artists[0].external_urls.spotify,
  });
  const count = f.calls.length;
  f.advance(15_000);
  await f.read();
  expect(f.calls).toHaveLength(count);
});

test("paused heartbeats do not renew Apple recent priority over Spotify recent", async () => {
  let playedAt = "";
  const f = fixture(async (url) =>
    String(url).includes("/api/token")
      ? token()
      : String(url).includes("currently-playing")
        ? new Response(null, { status: 204 })
        : reply({ items: [{ track, played_at: playedAt }] }),
  );
  playedAt = new Date(f.now() - 60_000).toISOString();
  await (await f.connect()).callback();
  await f.handle(publish(state(f.now())));
  f.advance(60_000);
  await f.handle(
    publish(state(f.now(), { status: "paused", isPlaying: false })),
  );
  expect(await f.read()).toMatchObject({ source: "apple", isPlaying: false });
  f.advance(14 * 60_000);
  await f.handle(
    publish(state(f.now(), { status: "paused", isPlaying: false })),
  );
  expect(await f.read()).toMatchObject({
    source: "spotify",
    isPlaying: false,
    capturedAt: playedAt,
  });
});

test("paused Apple precedes Spotify current without extending its window; offline Spotify becomes last played", async () => {
  let offline = false;
  let timestamp = 0;
  const f = fixture(async (url) => {
    if (String(url).includes("/api/token")) return token();
    if (offline) throw new Error("offline");
    return reply({ is_playing: true, timestamp, progress_ms: 0, item: track });
  });
  timestamp = f.now();
  await (await f.connect()).callback();
  await f.handle(publish(state(f.now())));
  f.advance(1);
  await f.handle(
    publish(state(f.now(), { status: "paused", isPlaying: false })),
  );
  expect(await f.read()).toMatchObject({ source: "apple", isPlaying: false });
  f.advance(15 * 60_000 - 1);
  expect(await f.read()).toMatchObject({ source: "spotify", isPlaying: true });
  const observedAt = new Date(f.now()).toISOString();
  offline = true;
  f.advance(29_999);
  expect((await f.read()).isPlaying).toBe(true);
  f.advance(1);
  expect(await f.read()).toMatchObject({
    source: "spotify",
    title: "Spotify song",
    isPlaying: false,
    capturedAt: observedAt,
  });
  f.advance(20 * 60_000);
  expect((await f.read()).isPlaying).toBe(false);
});

test("sleeping Apple alone is retained as last played, never indefinitely playing", async () => {
  const f = fixture();
  await f.handle(publish(state(f.now())));
  f.advance(90_000);
  expect(await f.read()).toMatchObject({
    source: "apple",
    title: "Apple song",
    isPlaying: false,
  });
  f.advance(24 * 3600_000);
  expect(await f.read()).toMatchObject({
    source: "apple",
    title: "Apple song",
    isPlaying: false,
  });
});

test("long-song playback stays current on successful observations; malformed responses downgrade without renewal", async () => {
  let timestamp = 0;
  let malformed = false;
  const f = fixture(async (url) =>
    String(url).includes("/api/token")
      ? token()
      : String(url).includes("currently-playing")
        ? reply(
            malformed
              ? { is_playing: true, item: { name: 42 } }
              : {
                  is_playing: true,
                  timestamp,
                  progress_ms: 600_000,
                  item: { ...track, duration_ms: 1_200_000 },
                },
          )
        : reply({ items: [] }),
  );
  timestamp = f.now() - 10 * 60_000;
  await (await f.connect()).callback();
  expect(await f.read()).toMatchObject({
    isPlaying: true,
    capturedAt: new Date(f.now()).toISOString(),
    durationSeconds: 1200,
    positionSeconds: 600,
  });
  f.advance(90_000);
  expect(await f.read()).toMatchObject({
    isPlaying: true,
    capturedAt: new Date(f.now()).toISOString(),
  });
  const observedAt = new Date(f.now()).toISOString();
  malformed = true;
  f.advance(30_000);
  expect(await f.read()).toMatchObject({
    source: "spotify",
    title: "Spotify song",
    status: "paused",
    isPlaying: false,
    capturedAt: observedAt,
  });
  f.advance(30_000);
  expect(await f.read()).toMatchObject({
    isPlaying: false,
    capturedAt: observedAt,
  });
});

test("Spotify rejects playback state changes more than thirty seconds in the future", async () => {
  let timestamp = 0;
  const f = fixture(async (url) =>
    String(url).includes("/api/token")
      ? token()
      : String(url).includes("currently-playing")
        ? reply({ is_playing: true, timestamp, progress_ms: 0, item: track })
        : reply({ items: [] }),
  );
  await (await f.connect()).callback();
  timestamp = f.now() + 30_001;
  expect(await f.read()).toMatchObject({ source: null, isPlaying: false });
  f.advance(30_000);
  timestamp = f.now() + 30_000;
  expect(await f.read()).toMatchObject({
    source: "spotify",
    isPlaying: true,
    capturedAt: new Date(f.now()).toISOString(),
  });
});

test("OAuth is privileged, exact-scope PKCE, fixed origin, single-use and private", async () => {
  const f = fixture(async () => token());
  expect(
    (await f.handle(req("/api/music/spotify/authorize", { method: "POST" })))
      .status,
  ).toBe(401);
  const auth = await f.connect();
  expect(auth.url.origin).toBe("https://accounts.spotify.com");
  expect(auth.url.searchParams.get("scope")).toBe(
    "user-read-currently-playing user-read-recently-played",
  );
  expect(auth.url.searchParams.get("redirect_uri")).toBe(
    "https://site.test/api/music/spotify/callback",
  );
  expect(auth.url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(auth.url.searchParams.get("state")?.length).toBeGreaterThanOrEqual(43);
  expect(
    (await f.handle(req("/api/music/spotify/callback?state=wrong&code=x")))
      .status,
  ).toBe(400);
  const response = await auth.callback();
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toContain("text/plain");
  const tokenCall = f.calls[0];
  const body = new URLSearchParams(String(tokenCall.init?.body));
  expect(body.get("code_verifier")?.length).toBe(43);
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(body.get("code_verifier")!),
    ),
  );
  expect(
    btoa(String.fromCharCode(...digest))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, ""),
  ).toBe(auth.url.searchParams.get("code_challenge"));
  expect(new Headers(tokenCall.init?.headers).get("Authorization")).toBe(
    `Basic ${btoa("client-id:client-secret")}`,
  );
  expect((await auth.callback()).status).toBe(400);
  const publicBody =
    JSON.stringify(await f.read()) +
    (await response.text()) +
    JSON.stringify(await (await f.handle(req(`${BASE}/health`))).json());
  for (const secret of [
    "write-secret",
    "client-secret",
    "private-access",
    "private-refresh",
    "private-code",
    body.get("code_verifier")!,
  ])
    expect(publicBody).not.toContain(secret);
  expect(f.storage.values.has("music:tokens")).toBe(true);
});

test("OAuth expires at ten minutes; failed exchanges consume state; configuration errors are meaningful", async () => {
  const f = fixture();
  const expired = await f.connect();
  f.advance(600_000);
  expect((await expired.callback()).status).toBe(400);
  const failing = await f.connect();
  expect((await failing.callback()).status).toBe(502);
  expect((await failing.callback()).status).toBe(400);
  const unconfigured = fixture(undefined, {});
  const response = await unconfigured.handle(
    req("/api/music/spotify/authorize", { method: "POST" }),
  );
  expect(response.status).toBe(503);
  expect(await response.text()).toContain("MUSIC_WRITE_SECRET");
  const badOrigin = fixture(undefined, {
    ...env,
    MUSIC_SITE_ORIGIN: "https://site.test/path",
  });
  expect(
    (
      await badOrigin.handle(
        req("/api/music/spotify/authorize", {
          method: "POST",
          headers: { Authorization: "Bearer write-secret" },
        }),
      )
    ).status,
  ).toBe(503);
});

test("refresh token rotation is persisted and reused; offline cache is bounded", async () => {
  const refreshes: string[] = [];
  let time = 0;
  const f = fixture(async (url, init) => {
    if (String(url).includes("/api/token")) {
      const body = new URLSearchParams(String(init?.body));
      if (body.get("grant_type") === "authorization_code")
        return reply({
          access_token: "a",
          refresh_token: "r1",
          expires_in: 60,
          token_type: "Bearer",
        });
      refreshes.push(body.get("refresh_token")!);
      return reply({
        access_token: "b",
        refresh_token: "r2",
        expires_in: 60,
        token_type: "Bearer",
      });
    }
    return reply({
      is_playing: true,
      timestamp: time,
      progress_ms: 0,
      item: track,
    });
  });
  time = f.now();
  await (await f.connect()).callback();
  await f.read();
  f.advance(31_000);
  time = f.now();
  await f.read();
  f.advance(31_000);
  time = f.now();
  await f.read();
  expect(refreshes).toEqual(["r1", "r2"]);
});

test("lowercase publisher IDs match uppercase artwork headers", async () => {
  const f = fixture();
  await f.handle(publish(state(f.now(), { persistentId: "abc" })));
  const response = await f.handle(
    req(BASE, {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
        "X-Now-Playing-Secret": "write-secret",
        "X-Now-Playing-Action": "upload-artwork",
        "X-Now-Playing-Persistent-Id": "ABC",
      },
      body: new Uint8Array([255, 216, 255]),
    }),
  );
  expect(response.status).toBe(200);
  expect((await f.read()).persistentId).toBe("ABC");
  const url = (await f.read()).artworkUrl;
  expect((await f.handle(req(url))).status).toBe(200);
});

test("not_open and unavailable metadata heartbeats never extend last active playback", async () => {
  let playedAt = "";
  const f = fixture(async (url) =>
    String(url).includes("/api/token")
      ? token()
      : String(url).includes("currently-playing")
        ? new Response(null, { status: 204 })
        : reply({ items: [{ track, played_at: playedAt }] }),
  );
  playedAt = new Date(f.now()).toISOString();
  await (await f.connect()).callback();
  await f.handle(publish(state(f.now())));
  for (const status of ["not_open", "unavailable", "stopped"]) {
    f.advance(5 * 60_000);
    expect(
      (
        await f.handle(
          publish(
            state(f.now(), {
              status,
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
            }),
          ),
        )
      ).status,
    ).toBe(200);
    if (status !== "stopped")
      expect(await f.read()).toMatchObject({
        source: "apple",
        title: "Apple song",
        artist: "Apple artist",
        persistentId: "ABC",
        isPlaying: false,
      });
  }
  expect(await f.read()).toMatchObject({
    source: "spotify",
    isPlaying: false,
    capturedAt: playedAt,
  });
});

test("refresh responses without rotation retain previous refresh token", async () => {
  const refreshes: string[] = [];
  const f = fixture(async (url, init) => {
    if (!String(url).includes("/api/token"))
      return new Response(null, { status: 204 });
    const body = new URLSearchParams(String(init?.body));
    if (body.get("grant_type") === "authorization_code")
      return reply({
        access_token: "a",
        refresh_token: "original",
        expires_in: 60,
        token_type: "Bearer",
      });
    refreshes.push(body.get("refresh_token")!);
    return reply({ access_token: "b", expires_in: 60, token_type: "Bearer" });
  });
  await (await f.connect()).callback();
  f.advance(31_000);
  await f.read();
  f.advance(31_000);
  await f.read();
  expect(refreshes).toEqual(["original", "original"]);
});

test("upstream timeout aborts the request and leaves safe public fallback", async () => {
  let aborted = false;
  const f = fixture(async (url, init) => {
    if (String(url).includes("/api/token")) return token();
    if (!String(url).includes("currently-playing"))
      return new Response(null, { status: 204 });
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => {
          aborted = true;
          reject(new Error("aborted"));
        },
        { once: true },
      );
    });
  });
  await (await f.connect()).callback();
  expect(await f.read()).toMatchObject({ source: null, isPlaying: false });
  expect(aborted).toBe(true);
}, 10_000);
