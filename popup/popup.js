const STATUS_KEY = 'ysv:status';

const versionEl = document.getElementById('version');
const dotEl = document.getElementById('dot');
const titleEl = document.getElementById('status-title');
const detailEl = document.getElementById('status-detail');
const enableToggle = document.getElementById('enable-toggle');
const widthRange = document.getElementById('width-range');
const widthValue = document.getElementById('width-value');
const collapseToggle = document.getElementById('collapse-toggle');
const defaultTabSelect = document.getElementById('default-tab');
const rememberLastTabToggle = document.getElementById('remember-last-tab');
const themeSelect = document.getElementById('theme-select');
const shortcutsToggle = document.getElementById('shortcuts-toggle');
const resetButton = document.getElementById('reset-settings');
const layoutClassicBtn = document.getElementById('layout-classic');
const layoutSplitBtn = document.getElementById('layout-split');

const { state } = YSV;

const TAB_LABELS = Object.freeze({
  description: 'Description',
  comments: 'Comments',
  chat: 'Live Chat',
  recommended: 'Recommended',
});

versionEl.textContent = chrome.runtime.getManifest().version;

let status = null;
let settings = null;
let widthSaveTimer = 0;

function renderStatus() {
  if (!status || !status.watchPage) {
    dotEl.classList.remove('active');
    titleEl.textContent = 'No YouTube watch page detected';
    detailEl.textContent = 'Open a YouTube video to use SideView.';
    return;
  }

  const enabled = settings ? settings.enabled : status.enabled !== false;
  const layoutActive = !!status.layoutActive;

  if (!enabled) {
    dotEl.classList.remove('active');
    titleEl.textContent = 'YouTube watch page detected';
    detailEl.textContent = 'SideView is disabled. Enable it to apply the layout.';
    return;
  }

  dotEl.classList.toggle('active', layoutActive);
  titleEl.textContent = layoutActive ? 'SideView is active' : 'YouTube watch page detected';
  const tabLabel = TAB_LABELS[status.activeTab];
  const isSplit = (settings?.layoutMode || 'classic') === 'split';
  const parts = [isSplit ? 'Split view' : 'Two-column layout'];
  if (settings?.collapsed && layoutActive) parts.push('Collapsed');
  if (tabLabel) parts.push(`${tabLabel} tab`);
  if (status.videoId) parts.push(status.videoId);
  detailEl.textContent = layoutActive
    ? parts.join(' · ')
    : status.videoId
      ? `Video ID: ${status.videoId}`
      : 'Waiting for the player to load…';
}

function renderControls() {
  if (!settings) return;
  const layoutMode = settings.layoutMode === 'split' ? 'split' : 'classic';
  layoutClassicBtn.classList.toggle('active', layoutMode === 'classic');
  layoutClassicBtn.setAttribute('aria-checked', String(layoutMode === 'classic'));
  layoutSplitBtn.classList.toggle('active', layoutMode === 'split');
  layoutSplitBtn.setAttribute('aria-checked', String(layoutMode === 'split'));
  const recOption = defaultTabSelect.querySelector('option[value="recommended"]');
  if (recOption) recOption.disabled = layoutMode === 'split';

  enableToggle.checked = !!settings.enabled;
  const width = Number(settings.sidebarWidthPct) || 35;
  widthRange.value = String(width);
  widthValue.textContent = `${Math.round(width)}%`;
  collapseToggle.checked = !!settings.collapsed;
  defaultTabSelect.value = settings.defaultTab || 'description';
  rememberLastTabToggle.checked = !!settings.rememberLastTab;
  themeSelect.value = settings.theme || 'system';
  shortcutsToggle.checked = !!settings.shortcutsEnabled;
}

function render() {
  renderControls();
  renderStatus();
}

async function applyPatch(patch) {
  settings = await state.saveSettings(patch);
  render();
}

async function flushWidth() {
  clearTimeout(widthSaveTimer);
  widthSaveTimer = 0;
  await applyPatch({ sidebarWidthPct: Number(widthRange.value) });
}

enableToggle.addEventListener('change', () => applyPatch({ enabled: enableToggle.checked }));
layoutClassicBtn.addEventListener('click', () => applyPatch({ layoutMode: 'classic' }));
layoutSplitBtn.addEventListener('click', () => applyPatch({ layoutMode: 'split' }));

widthRange.addEventListener('input', () => {
  widthValue.textContent = `${Math.round(Number(widthRange.value))}%`;
  clearTimeout(widthSaveTimer);
  widthSaveTimer = setTimeout(() => {
    widthSaveTimer = 0;
    applyPatch({ sidebarWidthPct: Number(widthRange.value) });
  }, 100);
});
widthRange.addEventListener('change', flushWidth);

collapseToggle.addEventListener('change', () => applyPatch({ collapsed: collapseToggle.checked }));
defaultTabSelect.addEventListener('change', () => applyPatch({ defaultTab: defaultTabSelect.value }));
rememberLastTabToggle.addEventListener('change', () =>
  applyPatch({ rememberLastTab: rememberLastTabToggle.checked })
);
themeSelect.addEventListener('change', () => applyPatch({ theme: themeSelect.value }));
shortcutsToggle.addEventListener('change', () => applyPatch({ shortcutsEnabled: shortcutsToggle.checked }));

resetButton.addEventListener('click', async () => {
  clearTimeout(widthSaveTimer);
  widthSaveTimer = 0;
  settings = await state.saveSettings({ ...state.DEFAULT_SETTINGS });
  render();
});

chrome.storage.local.get(STATUS_KEY).then((result) => {
  status = result[STATUS_KEY] || null;
  renderStatus();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[STATUS_KEY]) {
    status = changes[STATUS_KEY].newValue || null;
    renderStatus();
  }
});

(async () => {
  settings = await state.getSettings();
  render();

  state.onSettingsChanged((next) => {
    settings = next;
    render();
  });
})();
