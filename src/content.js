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

    const wantLayout = !!settings.enabled && context.isWatch;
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

    syncLayout();
    updateStatus();

    console.info(
      `[SideView] ${next.isWatch ? `watch page detected (${next.videoId || 'unknown'})` : 'not a watch page'}`
    );
  }

  YSV.navigation.onChange(applyContext);
  YSV.navigation.start();

  (async () => {
    settings = await YSV.state.getSettings();
    YSV.state.onSettingsChanged((next) => {
      settings = next;
      syncLayout();
      updateStatus();
    });
    await syncLayout();
  })();
})();
