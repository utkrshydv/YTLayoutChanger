// Bootstrap: detect watch pages, apply/restore SideView layout, report status.
(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});
  if (YSV.booted) return;
  YSV.booted = true;

  const root = document.documentElement;

  let settings = null;
  let context = null;
  let generation = 0;
  let pendingAbort = null;
  let repairInFlight = false;
  let theaterObserver = null;
  let theaterTarget = null;

  function observeTheater() {
    const flexy = context?.isWatch ? YSV.dom.getWatchFlexy() : null;
    if (flexy === theaterTarget) return;
    theaterObserver?.disconnect();
    theaterTarget = flexy;
    if (!flexy) return;
    if (!theaterObserver) {
      theaterObserver = new MutationObserver(() => {
        syncLayout();
      });
    }
    theaterObserver.observe(flexy, { attributes: true, attributeFilter: ['theater'] });
  }

  function updateStatus() {
    if (!context) return;
    YSV.state.setStatus({
      watchPage: context.isWatch,
      videoId: context.videoId || null,
      enabled: settings ? settings.enabled : null,
      layoutActive: YSV.layout.isActive(),
      activeTab: YSV.tabs?.getActiveTab?.() || null,
      version: chrome.runtime.getManifest().version,
    });
  }

  async function syncLayout() {
    if (!settings || !context) return;

    const wantLayout = !!settings.enabled && context.isWatch && !YSV.dom.isTheaterMode();
    const gen = ++generation;

    if (pendingAbort) {
      pendingAbort.abort();
      pendingAbort = null;
    }

    if (!wantLayout) {
      YSV.layout.restore();
      updateStatus();
      return;
    }

    const abort = new AbortController();
    pendingAbort = abort;

    try {
      await Promise.all([
        YSV.dom.waitFor(YSV.dom.SELECTORS.columns, { timeout: 15000, signal: abort.signal }),
        YSV.dom.waitFor(YSV.dom.SELECTORS.secondary, { timeout: 15000, signal: abort.signal }),
      ]);
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        console.warn('[SideView] Layout targets did not appear', err);
      }
      return;
    }

    if (gen !== generation || !settings.enabled || !context || !context.isWatch) return;
    observeTheater();
    if (YSV.dom.isTheaterMode()) {
      YSV.layout.restore();
      updateStatus();
      return;
    }

    const applied = YSV.layout.apply(settings);
    if (!applied) {
      console.warn('[SideView] Could not apply layout');
    } else {
      YSV.tabs?.mount?.({
        settings,
        onTabChange: (tab, meta) => {
          updateStatus();
          if (meta?.userInitiated && settings && settings.lastTab !== tab) {
            settings = { ...settings, lastTab: tab };
            Promise.resolve(YSV.state.saveSettings({ lastTab: tab })).catch(() => {});
          }
        },
      });
    }
    updateStatus();
  }

  function applyContext(next) {
    context = next;

    if (next.isWatch) {
      root.dataset.ysvPage = 'watch';
      if (next.videoId) root.dataset.ysvVideoId = next.videoId;
      else delete root.dataset.ysvVideoId;
    } else {
      root.dataset.ysvPage = 'other';
      delete root.dataset.ysvVideoId;
    }

    observeTheater();
    syncLayout();
    updateStatus();

    console.info(
      `[SideView] ${next.isWatch ? `watch page detected (${next.videoId || 'unknown'})` : 'not a watch page'}`
    );
  }

  function needsRepair() {
    if (!settings || !context || !context.isWatch || !settings.enabled) return false;
    if (YSV.dom.isTheaterMode()) return YSV.layout.isActive();
    if (!YSV.layout.isActive()) return true;

    const flexy = YSV.dom.getWatchFlexy();
    const secondary = flexy?.querySelector('#secondary') || document.querySelector(YSV.dom.SELECTORS.secondary);
    const sidebar = YSV.layout.getSidebar();
    if (!sidebar || !sidebar.isConnected || !secondary || sidebar.parentElement !== secondary) return true;
    if (!YSV.tabs?.isMounted?.()) return true;
    if (!sidebar.querySelector('.ysv-tabbar') || !sidebar.querySelector('.ysv-panels')) return true;

    const panel = sidebar.querySelector('.ysv-panel:not([hidden])');
    if (!panel) return true;
    if (panel.querySelector('.ysv-state:not([hidden])')) return false;

    const tab = panel.dataset.ysvPanel;
    if (tab === 'description') {
      const desc = panel.querySelector('[data-ysv-slot="description"] #description');
      return !desc || !(desc.innerText || desc.textContent || '').trim();
    }
    if (tab === 'comments') {
      const cm = panel.querySelector('[data-ysv-slot="comments"] ytd-comments#comments');
      return !!cm && !(cm.innerText || cm.textContent || '').trim();
    }
    return false;
  }

  async function repairIfNeeded() {
    if (repairInFlight || !needsRepair()) return;
    repairInFlight = true;
    try {
      await syncLayout();
    } catch (err) {
      console.warn('[SideView] Layout repair failed', err);
    } finally {
      repairInFlight = false;
    }
  }

  YSV.navigation.onChange(applyContext);
  YSV.navigation.start();
  setInterval(repairIfNeeded, 500);

  (async () => {
    settings = await YSV.state.getSettings();
    YSV.state.onSettingsChanged((next) => {
      settings = next;
      observeTheater();
    syncLayout();
      updateStatus();
    });
    await syncLayout();
  })();
})();
