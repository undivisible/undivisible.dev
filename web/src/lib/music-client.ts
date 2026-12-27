export type MusicTrack = {
  artist: string;
  track: string;
  albumArt: string;
  isNowPlaying: boolean;
  trackUrl: string;
  artistUrl: string;
  playedAtLabel: string | null;
  source: "apple" | "spotify";
};

function publicUrl(value: unknown, origin: string): string {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value, origin);
    return url.protocol === "https:" || url.origin === origin ? url.href : "";
  } catch {
    return "";
  }
}

export function parseMusicTrack(
  value: unknown,
  origin: string,
): MusicTrack | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("schemaVersion" in value) ||
    value.schemaVersion !== 1 ||
    !("source" in value) ||
    (value.source !== "apple" && value.source !== "spotify") ||
    !("title" in value) ||
    typeof value.title !== "string" ||
    !value.title.trim() ||
    !("artist" in value) ||
    (value.artist !== null && typeof value.artist !== "string") ||
    !("isPlaying" in value) ||
    typeof value.isPlaying !== "boolean" ||
    !("capturedAt" in value) ||
    typeof value.capturedAt !== "string"
  )
    return null;
  const capturedAt = Date.parse(value.capturedAt);
  if (!Number.isFinite(capturedAt) || capturedAt > Date.now() + 30_000)
    return null;
  const artist = value.artist?.trim() || "Unknown Artist";
  const search = new URL(
    value.source === "apple"
      ? "https://music.apple.com/us/search"
      : "https://open.spotify.com/search",
  );
  if (value.source === "apple")
    search.searchParams.set("term", `${value.title} ${artist}`);
  else
    search.pathname = `/search/${encodeURIComponent(`${value.title} ${artist}`)}`;
  const isNowPlaying = value.isPlaying && Date.now() - capturedAt < 90_000;
  return {
    artist,
    track: value.title,
    albumArt: publicUrl(
      "artworkUrl" in value ? value.artworkUrl : null,
      origin,
    ),
    isNowPlaying,
    trackUrl:
      publicUrl("trackUrl" in value ? value.trackUrl : null, origin) ||
      search.href,
    artistUrl:
      publicUrl("artistUrl" in value ? value.artistUrl : null, origin) ||
      search.href,
    playedAtLabel: isNowPlaying ? null : new Date(capturedAt).toLocaleString(),
    source: value.source,
  };
}

/** Credentials and provider selection stay in the Worker; never revive a build snapshot. */
export async function fetchMusicRecent(): Promise<{
  track: MusicTrack | null;
}> {
  try {
    const response = await fetch("/api/now-playing", {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return { track: null };
    return {
      track: parseMusicTrack(await response.json(), window.location.origin),
    };
  } catch {
    return { track: null };
  }
}
