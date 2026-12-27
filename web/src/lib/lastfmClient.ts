export type LastFmTrackNormalized = {
  artist: string;
  track: string;
  albumArt: string;
  isNowPlaying: boolean;
  trackUrl: string;
  artistUrl: string;
  playedAtLabel: string | null;
};

function lastFmArtistUrl(artist: string) {
  return `https://www.last.fm/music/${encodeURIComponent(artist).replace(/%20/g, "+")}`;
}

function formatPlayedAtLabel(utsSeconds: number) {
  const played = new Date(utsSeconds * 1000);
  const diffMs = Date.now() - played.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return played.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function normalizeLastFmTrack(
  track: unknown,
): LastFmTrackNormalized | null {
  if (!track || typeof track !== "object") {
    return null;
  }

  const t = track as Record<string, unknown>;
  const artistRaw = t.artist;
  const images = t.image;

  let albumArt = "";
  const imageList = Array.isArray(images)
    ? images
    : images != null && typeof images === "object"
      ? [images]
      : [];
  if (imageList.length > 0) {
    const last = imageList[imageList.length - 1] as
      | Record<string, string>
      | undefined;
    albumArt = typeof last?.["#text"] === "string" ? last["#text"].trim() : "";
  }

  const name = typeof t.name === "string" ? t.name : "Unknown Track";
  const attrs = t["@attr"] as Record<string, string> | undefined;
  const isNowPlaying = attrs?.nowplaying === "true";

  let artist = "Unknown Artist";
  if (typeof artistRaw === "string" && artistRaw.trim()) {
    artist = artistRaw.trim();
  } else if (artistRaw && typeof artistRaw === "object") {
    const af = artistRaw as Record<string, string>;
    if (typeof af["#text"] === "string" && af["#text"].trim()) {
      artist = af["#text"].trim();
    }
  }

  let playedAtLabel: string | null = null;
  if (!isNowPlaying) {
    const dateField = t.date;
    if (dateField && typeof dateField === "object") {
      const du = dateField as Record<string, string>;
      const utsRaw = du.uts;
      if (typeof utsRaw === "string") {
        const uts = parseInt(utsRaw, 10);
        if (!Number.isNaN(uts)) {
          playedAtLabel = formatPlayedAtLabel(uts);
        }
      }
    }
  }

  const pageUrl = typeof t.url === "string" ? t.url.trim() : "";
  const trackUrl =
    pageUrl ||
    `https://www.last.fm/search?q=${encodeURIComponent(`${artist} ${name}`)}`;
  const artistUrl = lastFmArtistUrl(artist);

  return {
    artist,
    track: name,
    albumArt,
    isNowPlaying,
    trackUrl,
    artistUrl,
    playedAtLabel,
  };
}
