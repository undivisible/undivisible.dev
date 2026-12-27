import { expect, test } from "bun:test";
import { parseMusicTrack } from "./music-client";

const state = () => ({
  schemaVersion: 1,
  source: "apple",
  title: "A song",
  artist: "An artist",
  isPlaying: true,
  capturedAt: new Date().toISOString(),
  artworkUrl: "/api/now-playing/artwork?id=abc&v=1",
});
const origin = "https://undivisible.dev";

test("music metadata uses the selected provider and safe artwork URLs", () => {
  const apple = parseMusicTrack(state(), origin);
  expect(apple?.source).toBe("apple");
  expect(apple?.isNowPlaying).toBe(true);
  expect(apple?.albumArt).toBe(`${origin}/api/now-playing/artwork?id=abc&v=1`);
  expect(apple?.trackUrl).toContain("music.apple.com");
  expect(parseMusicTrack({ ...state(), artist: null }, origin)?.artist).toBe(
    "Unknown Artist",
  );
  const spotify = parseMusicTrack(
    {
      ...state(),
      source: "spotify",
      isPlaying: false,
      trackUrl: "https://open.spotify.com/track/abc",
    },
    origin,
  );
  expect(spotify?.source).toBe("spotify");
  expect(spotify?.isNowPlaying).toBe(false);
  expect(spotify?.playedAtLabel).not.toBeNull();
  expect(spotify?.trackUrl).toBe("https://open.spotify.com/track/abc");
});

test("sleeping publisher data cannot remain playing or inject unsafe links", () => {
  const stale = parseMusicTrack(
    {
      ...state(),
      capturedAt: new Date(Date.now() - 90_001).toISOString(),
      trackUrl: "javascript:alert(1)",
      artworkUrl: "data:text/html,unsafe",
    },
    origin,
  );
  expect(stale?.isNowPlaying).toBe(false);
  expect(stale?.playedAtLabel).not.toBeNull();
  expect(stale?.trackUrl).toStartWith("https://music.apple.com/");
  expect(stale?.albumArt).toBe("");
});

test("empty, malformed and future music responses do not revive snapshot data", () => {
  for (const value of [
    null,
    {},
    { ...state(), source: null, title: null },
    { ...state(), isPlaying: "true" },
    { ...state(), capturedAt: new Date(Date.now() + 60_000).toISOString() },
  ])
    expect(parseMusicTrack(value, origin)).toBeNull();
});
