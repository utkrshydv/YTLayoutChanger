// Detects watch-page changes, including YouTube's single-page navigation.
(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});

  let started = false;
  let lastKey = null;
  let debounceTimer = null;
  let pendingForce = false;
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

  function schedule(delay = 120, force = false) {
    pendingForce = pendingForce || force;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const shouldForce = pendingForce;
      pendingForce = false;
      emit(computeContext(), shouldForce);
    }, delay);
  }

  function onNavigateEvent(event) {
    // yt-navigate-finish can fire before ytd-watch-flexy is stamped on cold loads.
    schedule(150, event?.type === 'yt-navigate-finish');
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
    pendingForce = false;
    clearInterval(pollTimer);
  }

  function onChange(callback) {
    listeners.add(callback);
    return () => listeners.delete(callback);
  }

  YSV.navigation = { start, stop, onChange, schedule };
})();
