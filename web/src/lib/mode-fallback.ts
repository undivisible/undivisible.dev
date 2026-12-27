/** Kept self-contained so the static renderer can inline it before any client bundle. */
export function installLabFallback(browser: Window = window) {
  let ready = false;
  let navigating = false;

  const fallback = () => {
    if (navigating) return;
    navigating = true;
    browser.location.replace("https://undivisible.dev/");
  };

  browser.addEventListener("site:mode-ready", () => {
    if (navigating) return;
    ready = true;
  });
  browser.addEventListener("site:mode-start", () => {
    if (!navigating) ready = false;
  });
  browser.addEventListener("site:mode-failed", fallback);
  browser.addEventListener(
    "error",
    (event) => {
      const element = event.target as
        | HTMLScriptElement
        | HTMLLinkElement
        | null;
      const tag = element?.tagName;
      const resource =
        element &&
        ("src" in element
          ? element.src
          : "href" in element
            ? element.href
            : "");
      const criticalAsset =
        !element?.hasAttribute?.("data-optional") &&
        resource &&
        new URL(resource, browser.location.href).origin ===
          browser.location.origin &&
        new URL(resource, browser.location.href).pathname.startsWith(
          "/assets/",
        );
      if (
        !ready &&
        (event.target === browser ||
          (criticalAsset && (tag === "SCRIPT" || tag === "LINK")))
      )
        fallback();
    },
    true,
  );
  browser.addEventListener("unhandledrejection", () => {
    if (!ready) fallback();
  });
}
