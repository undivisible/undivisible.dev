import { useEffect, useState } from "react";
import { extractColorsFromCanvasImage } from "./album-theme";

import { fetchMusicRecent, type MusicTrack } from "./music-client";

export type TrackInfo = MusicTrack;

const DEFAULT_COLORS = ["#ffffff", "#cccccc", "#999999", "#666666", "#333333"];

/**
 * Selected Apple Music/Spotify track + palette from the same-origin Worker.
 */
export function useMusicVisualData(enabled = true) {
  const [track, setTrack] = useState<TrackInfo | null>(null);
  const [colors, setColors] = useState<string[]>(DEFAULT_COLORS);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setReady(true);
      return undefined;
    }

    let cancelled = false;
    let pending = false;

    const finish = () => {
      if (!cancelled) {
        setReady(true);
      }
    };

    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const payload = await fetchMusicRecent();

        if (cancelled) return;

        const raw = payload.track;
        if (!raw) {
          setTrack(null);
          finish();
          return;
        }

        const nextTrack: TrackInfo = {
          artist: raw.artist ?? "Unknown Artist",
          track: raw.track ?? "Unknown Track",
          albumArt: (raw.albumArt ?? "").trim(),
          isNowPlaying: Boolean(raw.isNowPlaying),
          trackUrl: raw.trackUrl ?? "",
          artistUrl: raw.artistUrl ?? "",
          playedAtLabel:
            typeof raw.playedAtLabel === "string" ? raw.playedAtLabel : null,
          source: raw.source,
        };

        setTrack(nextTrack);

        const artHref = nextTrack.albumArt;
        if (!artHref) {
          finish();
          return;
        }

        const img = new Image();
        img.decoding = "async";
        img.crossOrigin = "anonymous";
        img.onload = () => {
          if (cancelled) return;
          const sampled = extractColorsFromCanvasImage(img);
          if (sampled) {
            setColors(sampled);
          }
          finish();
        };
        img.onerror = finish;
        img.src = artHref;
      } catch {
        finish();
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled]);

  return { track, colors, ready };
}
