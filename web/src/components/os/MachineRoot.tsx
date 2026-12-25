"use client";

import { useEffect, useRef, useState } from "react";
import { KeyboardHints } from "@/components/os/KeyboardHints";
import { MachineIntro } from "@/components/os/MachineIntro";
import { coverVisible } from "@/lib/os/machine-input";
import { vm, type VmProgress } from "@/lib/os/vm";

/**
 * The page is the machine.
 *
 * No DOM windows, no web desktop — a real i686 PC (v86) boots the real
 * alpenglow image and its screen is the site, edge to edge. Even the sky
 * is a program in there now — alpenwall holds a background surface the
 * compositor blits under everything else.
 *
 * The boot log is the kernel's own. The cover reports download and boot
 * progress until the desktop is ready; it can be skipped.
 */
export default function MachineRoot() {
  const screenRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<VmProgress>({
    message: "cold",
    percent: null,
    ready: false,
    stage: "cold",
  });
  const [skipped, setSkipped] = useState(false);
  const [introMounted, setIntroMounted] = useState(true);
  const [mobileLine, setMobileLine] = useState("");
  const [coarse, setCoarse] = useState(false);
  const [askedUrl, setAskedUrl] = useState<string | null>(null);
  const [resumed, setResumed] = useState(false);
  const [mouseUnavailable, setMouseUnavailable] = useState(false);
  const [passkeyNote, setPasskeyNote] = useState<string | null>(null);
  const touchRef = useRef<{
    x: number;
    y: number;
    moved: boolean;
    held: boolean;
  } | null>(null);

  const introOpen = coverVisible({ skipped, stage: progress.stage });

  useEffect(() => {
    document.documentElement.classList.add("machine-page");
    return () => {
      document.documentElement.classList.remove("machine-page");
    };
  }, []);

  useEffect(() => {
    if (introOpen) {
      setIntroMounted(true);
      return;
    }
    const wait = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0
      : 320;
    const id = window.setTimeout(() => setIntroMounted(false), wait);
    return () => window.clearTimeout(id);
  }, [introOpen]);

  useEffect(() => {
    setCoarse(window.matchMedia("(pointer: coarse)").matches);
    if (screenRef.current) void vm.start(screenRef.current);
    vm.onOpenRequest((url) => {
      // An app inside the machine asked for a tab. Only ever to my own
      // domains — the list lives inside the image, but belt and braces.
      try {
        const parsed = new URL(url);
        if (
          /(^|\.)((undivisible\.dev)|(tsc\.hk)|(github\.com))$/.test(
            parsed.hostname,
          )
        ) {
          // The request arrives seconds after the keystroke that caused it,
          // so the popup blocker usually wins — offer the tab instead of
          // silently losing it.
          const win = window.open(url, "_blank", "noopener,noreferrer");
          if (!win) setAskedUrl(url);
        }
      } catch {
        /* not a url; ignore */
      }
    });
    const detach = vm.attachProgress((next) => {
      setProgress(next);
      if (next.stage === "ready")
        window.dispatchEvent(new Event("site:mode-ready"));
      if (next.stage === "failed")
        window.dispatchEvent(new Event("site:mode-failed"));
      // Keep progress until the guest signals its first desktop frame.
    });
    // A hidden tab has its timers clamped, so the machine stops dead —
    // usually mid-boot, which reads as a hang. Say so when it comes back.
    let hiddenAt = 0;
    let clear: ReturnType<typeof setTimeout> | undefined;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (!hiddenAt || Date.now() - hiddenAt < 2000) return;
      hiddenAt = 0;
      setResumed(true);
      clearTimeout(clear);
      clear = setTimeout(() => setResumed(false), 5000);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(clear);
      detach();
      vm.stop();
    };
  }, []);

  useEffect(() => {
    const el = screenRef.current;
    if (!el) return;
    let release: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const point = (touch: Touch) => {
      const rect = el.getBoundingClientRect();
      vm.touchAt(
        touch.clientX - rect.left,
        touch.clientY - rect.top,
        rect.width,
        rect.height,
      );
    };

    const onStart = (event: TouchEvent) => {
      const t = event.touches[0];
      if (!t) return;
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(release);
      vm.touchButton(false);
      touchRef.current ??= {
        x: t.clientX,
        y: t.clientY,
        moved: false,
        held: false,
      };
      point(t);
      // A second finger holds the button down: two-finger drag moves
      // windows, one-finger drag just moves the cursor.
      if (event.touches.length > 1) {
        touchRef.current.held = true;
        vm.touchButton(true);
      }
    };

    const onMove = (event: TouchEvent) => {
      const t = event.touches[0];
      const s = touchRef.current;
      if (!t || !s) return;
      event.preventDefault();
      event.stopPropagation();
      point(t);
      if (Math.hypot(t.clientX - s.x, t.clientY - s.y) > 10) {
        s.moved = true;
      }
    };

    const onEnd = (event: TouchEvent) => {
      const s = touchRef.current;
      if (!s) return;
      event.preventDefault();
      // Our scaled coordinates already reached the guest. Do not let v86's
      // window-level touch adapter send a second, unscaled mouse movement.
      event.stopPropagation();
      if (event.touches.length === 0 || event.type === "touchcancel") {
        if (s.held || event.type === "touchcancel") {
          vm.touchButton(false);
        } else if (!s.moved) {
          // A tap: press and release where the cursor already is.
          void vm.touchButton(true).then(() => {
            if (!disposed)
              release = setTimeout(() => void vm.touchButton(false), 60);
          });
        }
        touchRef.current = null;
      }
    };

    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: false });
    el.addEventListener("touchcancel", onEnd, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      disposed = true;
      clearTimeout(release);
      touchRef.current = null;
      vm.touchButton(false);
    };
  }, []);

  return (
    <main
      className="lab-root machine-root"
      aria-label="Linux machine"
      data-machine-stage={progress.stage}
    >
      <div className="machine-frame">
        {/* v86 renders here: the text layer for VGA text mode, the canvas
            for graphical modes. Structure is what libv86 expects. */}
        <div
          className="machine-screen"
          ref={screenRef}
          tabIndex={0}
          role="group"
          aria-label="Linux screen. Press Escape to return to page controls."
          onFocus={() => vm.captureKeyboard(true)}
          onBlur={() => vm.captureKeyboard(false)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            vm.releaseKeyboard();
            document
              .querySelector<HTMLAnchorElement>(".lab-navigation a")
              ?.focus();
          }}
          onClick={(event) => {
            event.currentTarget.focus();
            void vm.lockMouse().then((locked) => setMouseUnavailable(!locked));
          }}
          title="Click to capture the mouse. Escape releases it."
        >
          <div className="machine-text" style={{ whiteSpace: "pre" }} />
          <canvas style={{ display: "none" }} />
        </div>

        {resumed ? <p className="machine-resumed">Resumed.</p> : null}

        {introMounted ? (
          <MachineIntro
            progress={progress}
            exiting={!introOpen}
            onSkip={() => setSkipped(true)}
          />
        ) : null}
      </div>

      {coarse ? (
        <form
          className="machine-mobile-input"
          onSubmit={(event) => {
            event.preventDefault();
            void vm.typeText(`${mobileLine}\n`);
            setMobileLine("");
          }}
        >
          <input
            value={mobileLine}
            onChange={(event) => setMobileLine(event.target.value)}
            placeholder="Type a command"
            aria-label="machine keyboard"
            disabled={!progress.ready}
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="submit"
            aria-label="Send command"
            disabled={!progress.ready}
          >
            ⏎
          </button>
          <button
            type="button"
            aria-label="Send Control C to machine"
            title="Exit Nexnet or interrupt a console command"
            disabled={!progress.ready}
            onClick={() => void vm.interrupt()}
          >
            Ctrl+C
          </button>
        </form>
      ) : null}

      {askedUrl ? (
        <div className="machine-ask">
          the machine asked to open{" "}
          <a
            href={askedUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setAskedUrl(null)}
          >
            {askedUrl.replace("https://", "")}
          </a>
          <button
            type="button"
            onClick={() => setAskedUrl(null)}
            aria-label="dismiss"
          >
            ×
          </button>
        </div>
      ) : null}

      {progress.ready && !coarse ? <KeyboardHints /> : null}

      <details className="machine-foot">
        <summary>Controls</summary>
        <div className="machine-controls">
          {mouseUnavailable ? (
            <span role="status">
              Mouse capture is unavailable. Keyboard and touch controls still
              work.
            </span>
          ) : null}
          <span>
            linux 7.1.3 i686 · v86 · image built from{" "}
            <a
              href="https://github.com/softwarecorporation/alpenglow"
              target="_blank"
              rel="noopener noreferrer"
            >
              softwarecorporation/alpenglow
            </a>
          </span>
          <span className="machine-foot-hint">
            Nexnet: type <code>nexnet</code> in the launcher. Read Updates and
            Public chat; create an identity and sign in on the Identity page
            (3). Press q outside the editor or Ctrl+C to return to the desktop.{" "}
            <button
              type="button"
              className="machine-foot-escape"
              disabled={!progress.ready || !vm.nexnetPasskeyAvailable()}
              onClick={() => {
                setPasskeyNote("waiting for your authenticator…");
                vm.registerNexnetPasskey().then(
                  () =>
                    setPasskeyNote(
                      "passkey added; restart nexnet to pick it on the Identity page",
                    ),
                  (error: unknown) =>
                    setPasskeyNote(
                      error instanceof Error ? error.message : "passkey failed",
                    ),
                );
              }}
              title="Register a passkey for your Nexnet identity (create the identity in the terminal first)"
            >
              add a passkey
            </button>
            {passkeyNote ? <span role="status"> {passkeyNote}</span> : null}
          </span>
          <span className="machine-foot-hint">
            Type to launch · Escape releases the mouse · Tab switches windows ·{" "}
            <button
              type="button"
              className="machine-foot-escape"
              onClick={() => vm.exitBrowser()}
              title="Close the browser and return to the desktop"
            >
              Return to desktop
            </button>
          </span>
        </div>
      </details>
    </main>
  );
}
