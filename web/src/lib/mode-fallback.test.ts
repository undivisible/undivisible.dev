import { expect, test } from "bun:test";
import { installLabFallback } from "./mode-fallback";

function browserFor() {
  let now = 0;
  let sequence = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const visits: string[] = [];
  const browser = {
    location: {
      href: "https://undivisible.dev/lab/",
      origin: "https://undivisible.dev",
      replace: (path: string) => visits.push(path),
    },
    setTimeout: (run: () => void, delay: number) => {
      timers.set(++sequence, { at: now + delay, run });
      return sequence;
    },
    clearTimeout: (id: number) => timers.delete(id),
    addEventListener: (name: string, run: (event: unknown) => void) => {
      listeners.set(name, [...(listeners.get(name) ?? []), run]);
    },
  };
  installLabFallback(browser as unknown as Window);
  return {
    visits,
    emit: (name: string, event = {}) =>
      listeners.get(name)?.forEach((run) => run(event)),
    advance: (ms: number) => {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
      }
    },
    browser,
  };
}

test("a slow lab is not redirected just because time passes", () => {
  const b = browserFor();
  b.advance(12000);
  expect(b.visits).toEqual([]);
  b.advance(90000);
  expect(b.visits).toEqual([]);
  b.advance(600000);
  expect(b.visits).toEqual([]);
  b.emit("site:mode-ready");
  b.advance(600000);
  expect(b.visits).toEqual([]);
});

test("restarting waits without a deadline but still handles real startup errors", () => {
  const b = browserFor();
  b.emit("site:mode-ready");
  b.emit("error", { target: b.browser });
  expect(b.visits).toEqual([]);
  b.emit("site:mode-start");
  b.advance(600000);
  expect(b.visits).toEqual([]);
  b.emit("error", { target: b.browser });
  expect(b.visits).toEqual(["https://undivisible.dev/"]);
});

test("a critical local asset or explicit startup failure returns home", () => {
  const assetFailure = browserFor();
  assetFailure.emit("error", {
    target: {
      tagName: "SCRIPT",
      src: "https://undivisible.dev/assets/client.js",
    },
  });
  expect(assetFailure.visits).toEqual(["https://undivisible.dev/"]);

  const startupFailure = browserFor();
  startupFailure.emit("site:mode-failed");
  expect(startupFailure.visits).toEqual(["https://undivisible.dev/"]);
});

test("optional analytics and images do not eject the visitor", () => {
  const b = browserFor();
  b.emit("error", { target: { tagName: "IMG" } });
  b.emit("error", {
    target: {
      tagName: "SCRIPT",
      src: "https://static.cloudflareinsights.com/beacon.min.js",
    },
  });
  b.emit("error", {
    target: {
      tagName: "SCRIPT",
      src: "https://undivisible.dev/assets/album-theme.js",
      hasAttribute: (name: string) => name === "data-optional",
    },
  });
  expect(b.visits).toEqual([]);
});

test("unhandled startup rejections return to the portfolio", () => {
  const b = browserFor();
  b.emit("unhandledrejection");
  expect(b.visits).toEqual(["https://undivisible.dev/"]);
});
