/**
 * WebKit can reuse a failed module preload even after location.reload().
 * Remember only this window's built scripts, and refresh them only on Retry.
 */
export function trackStartupAssets() {
  // Match the exact local directory even on a custom scheme with an opaque origin.
  const base = new URL("/assets/", location.href).href;
  const failed = new Set<string>();
  const remember = ({ target }: Event) => {
    if (!(target instanceof HTMLLinkElement)) return;
    if (target.rel !== "modulepreload" && !(target.rel === "preload" && target.as === "script")) return;
    if (target.href.startsWith(base) && /^[\w.~-]+\.js$/.test(target.href.slice(base.length))) {
      failed.add(target.href);
    }
  };
  window.addEventListener("error", remember, true);

  return {
    stop: () => window.removeEventListener("error", remember, true),
    async refresh() {
      if (!failed.size) return;
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4000);
      try {
        await Promise.allSettled([...failed].map(async (url) => {
          const response = await fetch(url, { cache: "reload", redirect: "error", signal: controller.signal });
          await response.arrayBuffer();
        }));
      } finally {
        window.clearTimeout(timer);
      }
    },
  };
}
