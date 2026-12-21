// Detects watch-page changes, including YouTube's single-page navigation.
(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});

  let started = false;
  let lastKey = null;
  let debounceTimer = null;
  let pollTimer = null;
  const listeners = new Set();

  function computeContext() {
    const isWatch = YSV.dom.isWatchPage();
    return {
      isWatch,
      videoId: isWatch ? YSV.dom.getVideoId() : null,
      href: location.href,
      path: location.pathname,
    };
  }

  function emit(context, force = false) {
    const key = context.isWatch ? `watch:${context.videoId}` : `other:${context.path}`;
    if (!force && key === lastKey) return;
    lastKey = key;
    for (const fn of listeners) {
      try {
        fn(context);
      } catch (err) {
        console.error('[SideView] navigation handler failed', err);
      }
    }
  }

  function schedule(delay = 120) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => emit(computeContext()), delay);
  }

  function onNavigateEvent() {
    // yt-navigate-finish can fire before ytd-watch-flexy is stamped on cold loads.
    schedule(150);
  }

  function start() {
    if (started) return;
    started = true;

    for (const name of ['yt-navigate-finish', 'yt-page-data-updated', 'yt-navigate-start']) {
      document.addEventListener(name, onNavigateEvent);
    }
    window.addEventListener('popstate', onNavigateEvent);
    window.addEventListener('hashchange', onNavigateEvent);
    document.addEventListener('DOMContentLoaded', () => schedule(0), { once: true });

    // Safety net for layout updates that do not emit a navigation event.
    pollTimer = setInterval(() => emit(computeContext()), 1000);
    schedule(0);
  }

  function stop() {
    if (!started) return;
    started = false;
    for (const name of ['yt-navigate-finish', 'yt-page-data-updated', 'yt-navigate-start']) {
      document.removeEventListener(name, onNavigateEvent);
    }
    window.removeEventListener('popstate', onNavigateEvent);
    window.removeEventListener('hashchange', onNavigateEvent);
    clearTimeout(debounceTimer);
    clearInterval(pollTimer);
  }

  function onChange(callback) {
    listeners.add(callback);
    return () => listeners.delete(callback);
  }

  YSV.navigation = { start, stop, onChange, schedule };
})();
