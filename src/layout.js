// Phase 2-6: two-column layout, sidebar sizing/collapse controls, themes,
// fullscreen state and complete restore. Pure CSS where possible; JS mounts the
// sidebar, applies settings to root and signals YouTube's player to resize.
(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});
  const root = document.documentElement;

  const MIN_WIDTH = 20;
  const MAX_WIDTH = 60;
  const DEFAULT_WIDTH = 35;

  let active = false;
  let resizeRaf = 0;
  let layoutSettings = null;
  let dragging = false;
  let fullscreenBound = false;
  let sidebarRef = null;

  const fallbackDefaults = {
    layoutMode: 'classic',
    sidebarWidthPct: DEFAULT_WIDTH,
    collapsed: false,
    theme: 'system',
  };

  function clampWidth(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return DEFAULT_WIDTH;
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, num));
  }

  function normalizeSettings(raw) {
    const base = { ...fallbackDefaults, ...(YSV.state?.DEFAULT_SETTINGS || {}) };
    const merged = raw && typeof raw === 'object' ? { ...base, ...raw } : base;
    merged.layoutMode = ['classic', 'split'].includes(merged.layoutMode) ? merged.layoutMode : 'classic';
    merged.sidebarWidthPct = clampWidth(merged.sidebarWidthPct);
    merged.collapsed = !!merged.collapsed;
    merged.theme = ['system', 'light', 'dark'].includes(merged.theme) ? merged.theme : 'system';
    return merged;
  }

  function getSidebar() {
    return document.getElementById('ysv-sidebar');
  }

  function notifyPlayerResize() {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      // YouTube's player recalculates the inline video size on window resize.
      window.dispatchEvent(new Event('resize'));
    });
  }

  function ensureSidebar(flexy = YSV.dom.getWatchFlexy()) {
    const secondary = flexy?.querySelector('#secondary') || document.querySelector(YSV.dom.SELECTORS.secondary);
    if (!secondary) return null;

    let sidebar = getSidebar() || sidebarRef;
    if (!sidebar) {
      sidebar = document.createElement('aside');
      sidebar.id = 'ysv-sidebar';
      sidebar.className = 'ysv-sidebar';
      sidebar.dataset.ysvSidebar = '';
      sidebar.setAttribute('aria-label', 'SideView sidebar');
    }
    sidebarRef = sidebar;
    if (sidebar.parentElement !== secondary) {
      secondary.appendChild(sidebar);
    }
    return sidebar;
  }

  function syncChrome() {
    const collapsed = layoutSettings?.collapsed === true;
    const pct = clampWidth(layoutSettings?.sidebarWidthPct);
    const button = document.getElementById('ysv-collapse-btn');
    if (button) {
      button.textContent = collapsed ? '‹' : '›';
      button.setAttribute('aria-expanded', String(!collapsed));
      button.setAttribute('aria-label', collapsed ? 'Expand SideView sidebar' : 'Collapse SideView sidebar');
      button.title = `${collapsed ? 'Expand' : 'Collapse'} sidebar (Alt+Shift+S)`;
    }
    const resizer = document.getElementById('ysv-resizer');
    if (resizer) {
      resizer.setAttribute('aria-valuenow', String(Math.round(pct)));
      resizer.setAttribute('aria-valuetext', `${Math.round(pct)}% sidebar width`);
      resizer.setAttribute('aria-disabled', String(collapsed));
    }
  }

  function applyAppearance() {
    if (!active || !layoutSettings) return;
    const theme = layoutSettings.theme;
    root.dataset.ysvTheme = theme;
    root.dataset.ysvLayout = layoutSettings.layoutMode || 'classic';

    const pct = clampWidth(layoutSettings.sidebarWidthPct);
    root.style.setProperty(
      '--ysv-grid-columns',
      `minmax(0, ${(100 - pct).toFixed(2)}fr) minmax(0, ${pct.toFixed(2)}fr)`
    );

    if (layoutSettings.collapsed) root.dataset.ysvCollapsed = 'true';
    else delete root.dataset.ysvCollapsed;

    syncChrome();
  }

  function geometryChanged(previous, next) {
    if (!previous || !next) return true;
    return (
      Math.abs(clampWidth(previous.sidebarWidthPct) - clampWidth(next.sidebarWidthPct)) > 0.01 ||
      !!previous.collapsed !== !!next.collapsed
    );
  }

  function updateSettings(settings) {
    const previous = layoutSettings;
    layoutSettings = normalizeSettings(settings || layoutSettings);
    if (!active) return;
    applyAppearance();
    if (geometryChanged(previous, layoutSettings)) notifyPlayerResize();
  }

  function apply(settings) {
    const flexy = YSV.dom.getWatchFlexy();
    const secondary = flexy?.querySelector('#secondary') || null;
    const columns = flexy?.querySelector('#columns') || null;
    if (!flexy || !secondary || !columns) return false;

    const sidebar = ensureSidebar(flexy);
    if (!sidebar) return false;

    const previous = layoutSettings;
    const next = normalizeSettings(settings || layoutSettings);
    const wasActive = active && root.dataset.ysvActive === 'true';

    active = true;
    layoutSettings = next;
    root.dataset.ysvActive = 'true';
    bindFullscreenListener();
    syncFullscreenState();
    applyAppearance();

    if (!wasActive || geometryChanged(previous, next)) notifyPlayerResize();
    return true;
  }

  function restore() {
    endDrag(false);
    if (YSV.tabs?.isMounted?.()) YSV.tabs.unmount();
    const wasActive = active || root.dataset.ysvActive === 'true';
    active = false;

    const sidebar = getSidebar() || sidebarRef;
    if (sidebar) sidebar.remove();
    sidebarRef = null;
    unbindFullscreenListener();
    cleanupRootAttrs();

    if (wasActive) notifyPlayerResize();
  }

  function cleanupRootAttrs() {
    delete root.dataset.ysvActive;
    delete root.dataset.ysvLayout;
    delete root.dataset.ysvTheme;
    delete root.dataset.ysvCollapsed;
    delete root.dataset.ysvResizing;
    delete root.dataset.ysvFullscreen;
    for (let i = root.style.length - 1; i >= 0; i -= 1) {
      const prop = root.style[i];
      if (prop.startsWith('--ysv-')) root.style.removeProperty(prop);
    }
  }

  function isActive() {
    return active && root.dataset.ysvActive === 'true';
  }

  function getSidebarWidthPct() {
    return clampWidth(layoutSettings?.sidebarWidthPct ?? DEFAULT_WIDTH);
  }

  function isCollapsed() {
    return layoutSettings?.collapsed === true && root.dataset.ysvCollapsed === 'true';
  }

  function setSidebarWidthPct(value, { persist = true } = {}) {
    if (!active) return;
    const nextValue = Math.round(clampWidth(value) * 10) / 10;
    const previous = layoutSettings?.sidebarWidthPct;
    if (!layoutSettings) layoutSettings = normalizeSettings();
    layoutSettings = { ...layoutSettings, sidebarWidthPct: nextValue };
    applyAppearance();
    if (Math.abs(clampWidth(previous) - nextValue) > 0.01) notifyPlayerResize();
    if (persist) {
      const rounded = Math.round(nextValue);
      Promise.resolve(YSV.state?.saveSettings?.({ sidebarWidthPct: rounded })).catch(() => {});
    }
  }

  function toggleCollapsed(force) {
    if (!active) return;
    if (!layoutSettings) layoutSettings = normalizeSettings();
    const next = typeof force === 'boolean' ? force : !layoutSettings.collapsed;
    if (next === layoutSettings.collapsed) return;
    layoutSettings = { ...layoutSettings, collapsed: next };
    applyAppearance();
    notifyPlayerResize();
    Promise.resolve(YSV.state?.saveSettings?.({ collapsed: next })).catch(() => {});
  }

  function onResizerKeydown(event) {
    if (!active) return;
    if (isCollapsed()) return;
    let next = null;
    if (event.key === 'ArrowLeft') next = getSidebarWidthPct() + 2;
    else if (event.key === 'ArrowRight') next = getSidebarWidthPct() - 2;
    else if (event.key === 'Home') next = MIN_WIDTH;
    else if (event.key === 'End') next = MAX_WIDTH;
    if (next === null) return;
    event.preventDefault();
    setSidebarWidthPct(next, { persist: true });
  }

  function resetSidebarWidth() {
    if (!active) return;
    setSidebarWidthPct(DEFAULT_WIDTH, { persist: true });
  }

  function onResizerPointerDown(event) {
    if (!active || isCollapsed()) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    const columns = document.querySelector(YSV.dom.SELECTORS.columns);
    if (!columns) return;
    event.preventDefault();

    dragging = true;
    const resizer = event.currentTarget;
    root.dataset.ysvResizing = 'true';
    try {
      resizer.setPointerCapture?.(event.pointerId);
    } catch {}

    const onMove = (moveEvent) => {
      if (!dragging) return;
      const rect = columns.getBoundingClientRect();
      const cs = getComputedStyle(columns);
      const padLeft = parseFloat(cs.paddingLeft) || 0;
      const padRight = parseFloat(cs.paddingRight) || 0;
      const gap = parseFloat(cs.columnGap) || 0;
      const available = Math.max(1, rect.width - padLeft - padRight - gap);
      const right = rect.right - padRight;
      const pct = ((right - moveEvent.clientX) / available) * 100;
      setSidebarWidthPct(pct, { persist: false });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        resizer.releasePointerCapture?.(event.pointerId);
      } catch {}
    };

    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      delete root.dataset.ysvResizing;
      cleanup();
      const rounded = Math.round(clampWidth(layoutSettings?.sidebarWidthPct));
      if (layoutSettings) layoutSettings = { ...layoutSettings, sidebarWidthPct: rounded };
      applyAppearance();
      Promise.resolve(YSV.state?.saveSettings?.({ sidebarWidthPct: rounded })).catch(() => {});
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function endDrag(persist) {
    if (!dragging) return;
    dragging = false;
    delete root.dataset.ysvResizing;
    if (persist && layoutSettings) {
      const rounded = Math.round(clampWidth(layoutSettings.sidebarWidthPct));
      Promise.resolve(YSV.state?.saveSettings?.({ sidebarWidthPct: rounded })).catch(() => {});
    }
  }

  function decorateSidebar(sidebar) {
    const el = sidebar || getSidebar();
    if (!el) return;

    let resizer = el.querySelector('.ysv-resizer');
    if (!resizer) {
      resizer = document.createElement('div');
      resizer.id = 'ysv-resizer';
      resizer.className = 'ysv-resizer';
      resizer.setAttribute('role', 'separator');
      resizer.setAttribute('aria-orientation', 'vertical');
      resizer.setAttribute('aria-label', 'Resize SideView sidebar');
      resizer.setAttribute('aria-valuemin', String(MIN_WIDTH));
      resizer.setAttribute('aria-valuemax', String(MAX_WIDTH));
      resizer.tabIndex = 0;
      resizer.addEventListener('pointerdown', onResizerPointerDown);
      resizer.addEventListener('keydown', onResizerKeydown);
      resizer.addEventListener('dblclick', resetSidebarWidth);
      el.prepend(resizer);
    }

    let button = el.querySelector('.ysv-collapse-btn');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.id = 'ysv-collapse-btn';
      button.className = 'ysv-collapse-btn';
      button.addEventListener('click', () => toggleCollapsed());
      el.appendChild(button);
    }

    syncChrome();
  }

  function fullscreenIsPlayer(element) {
    if (!element) return false;
    // YouTube's fullscreen button requests fullscreen on the document element;
    // direct player requests use #movie_player, so accept both host shapes.
    return (
      element === document.documentElement ||
      element === document.body ||
      element.id === 'movie_player' ||
      !!element.querySelector?.('#movie_player') ||
      !!element.closest?.('#movie_player, ytd-watch-flexy, #player')
    );
  }

  function syncFullscreenState() {
    if (!active) {
      delete root.dataset.ysvFullscreen;
      return;
    }
    if (document.fullscreenElement && fullscreenIsPlayer(document.fullscreenElement)) {
      root.dataset.ysvFullscreen = 'true';
    } else {
      delete root.dataset.ysvFullscreen;
    }
  }

  function onFullscreenChange() {
    if (!active) return;
    syncFullscreenState();
    notifyPlayerResize();
  }

  function bindFullscreenListener() {
    if (fullscreenBound) return;
    fullscreenBound = true;
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  }

  function unbindFullscreenListener() {
    if (!fullscreenBound) return;
    fullscreenBound = false;
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
  }

  YSV.layout = {
    apply,
    restore,
    updateSettings,
    isActive,
    getSidebar,
    decorateSidebar,
    syncChrome,
    setSidebarWidthPct,
    getSidebarWidthPct,
    toggleCollapsed,
    isCollapsed,
  };
})();
