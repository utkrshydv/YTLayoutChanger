// Persistent preferences and lightweight runtime status.
(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});

  const SETTINGS_KEY = 'ysv:settings';
  const STATUS_KEY = 'ysv:status';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    layoutMode: 'classic',
    defaultTab: 'description',
    lastTab: 'description',
    rememberLastTab: false,
    sidebarWidthPct: 35,
    collapsed: false,
    theme: 'system',
    shortcutsEnabled: true,
  });

  const VALID_TABS = Object.freeze(['description', 'comments', 'chat', 'recommended']);
  const VALID_LAYOUTS = Object.freeze(['classic', 'split']);

  function sanitizeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
    if (!VALID_LAYOUTS.includes(s.layoutMode)) s.layoutMode = DEFAULT_SETTINGS.layoutMode;
    if (!VALID_TABS.includes(s.defaultTab)) s.defaultTab = DEFAULT_SETTINGS.defaultTab;
    if (!VALID_TABS.includes(s.lastTab)) s.lastTab = s.defaultTab;
    s.rememberLastTab = !!s.rememberLastTab;
    const width = Number(s.sidebarWidthPct);
    s.sidebarWidthPct = Number.isFinite(width) ? Math.min(60, Math.max(20, width)) : DEFAULT_SETTINGS.sidebarWidthPct;
    if (!['system', 'light', 'dark'].includes(s.theme)) s.theme = 'system';
    s.enabled = !!s.enabled;
    s.collapsed = !!s.collapsed;
    s.shortcutsEnabled = !!s.shortcutsEnabled;
    return s;
  }

  async function getSettings() {
    try {
      const stored = await chrome.storage.sync.get(SETTINGS_KEY);
      return sanitizeSettings(stored[SETTINGS_KEY]);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  async function saveSettings(patch) {
    const current = await getSettings();
    const next = sanitizeSettings({ ...current, ...patch });
    await chrome.storage.sync.set({ [SETTINGS_KEY]: next });
    return next;
  }

  function onSettingsChanged(callback) {
    const listener = (changes, areaName) => {
      if (areaName !== 'sync' || !changes[SETTINGS_KEY]) return;
      callback(sanitizeSettings(changes[SETTINGS_KEY].newValue));
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  async function setStatus(status) {
    try {
      await chrome.storage.local.set({
        [STATUS_KEY]: { ...status, updatedAt: Date.now() },
      });
    } catch {
      // Storage may be unavailable during extension reloads; status is non-critical.
    }
  }

  YSV.state = {
    DEFAULT_SETTINGS,
    VALID_TABS,
    VALID_LAYOUTS,
    sanitizeSettings,
    getSettings,
    saveSettings,
    onSettingsChanged,
    setStatus,
  };
})();
