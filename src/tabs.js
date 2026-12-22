(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});
  const root = document.documentElement;
  const S = YSV.dom.SELECTORS;

  const TAB_DEFS = Object.freeze([
    { id: 'description', label: 'Description' },
    { id: 'comments', label: 'Comments' },
    { id: 'chat', label: 'Live Chat' },
    { id: 'recommended', label: 'Recommended' },
  ]);
  const VALID_TABS = TAB_DEFS.map((tab) => tab.id);
  const COMMENTS_WAIT_MS = 12000;
  const CHAT_WAIT_MS = 6000;
  const RELATED_WAIT_MS = 4000;

  let mounted = false;
  let sidebarEl = null;
  let tabButtons = new Map();
  let panels = new Map();
  let slots = {};
  let states = {};
  let splitRecState = null;
  let activeTab = null;
  let currentVideoId = null;
  let lastSettings = null;
  let onTabChange = null;

  let descMovedEl = null;
  let descPlaceholder = null;
  let descHome = null;
  let descWasCollapsed = null;

  let commentsMovedEl = null;
  let commentsPlaceholder = null;
  let commentsHome = null;
  let commentsDockEl = null;
  let commentsGen = 0;
  let commentsWaitCancel = null;
  let commentsPhase = 'idle';
  let commentsStale = false;
  let commentsStaleEl = null;
  let commentsStaleFirst = null;
  let commentsStaleFirstText = '';

  let chatTimer = 0;
  let chatGen = 0;
  let chatContainerObserver = null;
  let relatedObserver = null;
  let contentObserver = null;
  let contentReconcileTimer = 0;

  let relatedTimer = 0;
  let relatedGen = 0;

  let resizeHandler = null;
  let resizeRaf = 0;
  let keydownHandler = null;

  const scrollMemory = {
    description: 0,
    comments: 0,
    chat: 0,
    recommended: 0,
  };
  let scrollRestoreToken = 0;

  function isSplitView() {
    return (lastSettings?.layoutMode || root.dataset.ysvLayout) === 'split';
  }

  function visibleTabs() {
    return isSplitView() ? TAB_DEFS.filter((tab) => tab.id !== 'recommended') : TAB_DEFS;
  }

  function applyStateBox(state, options) {
    if (!state) return;
    state.onAction = null;
    if (!options) {
      state.el.hidden = true;
      delete state.el.dataset.ysvStateKind;
      return;
    }
    state.el.hidden = false;
    state.el.dataset.ysvStateKind = options.kind || 'info';
    state.title.textContent = options.title || '';
    state.body.textContent = options.body || '';
    state.body.hidden = !options.body;
    if (options.actionLabel) {
      state.action.hidden = false;
      state.action.textContent = options.actionLabel;
      state.onAction = typeof options.onAction === 'function' ? options.onAction : null;
    } else {
      state.action.hidden = true;
      state.action.textContent = '';
    }
  }

  function setState(tab, options) {
    applyStateBox(states[tab], options);
    if (tab === 'recommended') {
      applyStateBox(splitRecState, options);
    }
  }

  function createStateBox(id, extraClass = '') {
    const state = document.createElement('div');
    state.className = extraClass ? `ysv-state ${extraClass}` : 'ysv-state';
    state.dataset.ysvState = id;
    state.hidden = true;

    const title = document.createElement('p');
    title.className = 'ysv-state-title';
    const body = document.createElement('p');
    body.className = 'ysv-state-body';
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'ysv-state-action';
    action.hidden = true;

    state.append(title, body, action);
    const box = { el: state, title, body, action, onAction: null };
    action.addEventListener('click', () => {
      if (typeof box.onAction === 'function') box.onAction();
    });
    return box;
  }

  function buildShell(sidebar) {
    sidebar.replaceChildren();

    const tabbar = document.createElement('div');
    tabbar.className = 'ysv-tabbar';
    tabbar.setAttribute('role', 'tablist');
    tabbar.setAttribute('aria-label', 'SideView sidebar sections');

    for (const def of TAB_DEFS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ysv-tab';
      btn.id = `ysv-tab-${def.id}`;
      btn.dataset.ysvTabBtn = def.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-controls', `ysv-panel-${def.id}`);
      btn.setAttribute('aria-selected', 'false');
      btn.tabIndex = -1;
      btn.textContent = def.label;
      btn.addEventListener('click', () => activateTab(def.id));
      btn.addEventListener('keydown', onTabKeydown);
      tabbar.appendChild(btn);
      tabButtons.set(def.id, btn);
    }

    const panelsWrap = document.createElement('div');
    panelsWrap.className = 'ysv-panels';

    for (const def of TAB_DEFS) {
      const panel = document.createElement('section');
      panel.className = 'ysv-panel';
      panel.id = `ysv-panel-${def.id}`;
      panel.dataset.ysvPanel = def.id;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', `ysv-tab-${def.id}`);
      panel.hidden = true;

      if (def.id === 'description' || def.id === 'comments') {
        const slot = document.createElement('div');
        slot.className = 'ysv-panel-scroll';
        slot.dataset.ysvSlot = def.id;
        panel.appendChild(slot);
        slots[def.id] = slot;
      }

      const box = createStateBox(def.id);
      panel.appendChild(box.el);
      panelsWrap.appendChild(panel);
      panels.set(def.id, panel);
      states[def.id] = box;
    }

    const splitRec = document.createElement('section');
    splitRec.className = 'ysv-split-rec';
    splitRec.setAttribute('aria-label', 'Recommended videos');

    const splitHeader = document.createElement('div');
    splitHeader.className = 'ysv-split-rec-header';
    splitHeader.textContent = 'Recommended';

    const splitBody = document.createElement('div');
    splitBody.className = 'ysv-split-rec-body';
    splitRecState = createStateBox('split-recommended', 'ysv-split-rec-state');
    splitBody.appendChild(splitRecState.el);
    splitRec.append(splitHeader, splitBody);

    sidebar.append(tabbar, panelsWrap, splitRec);
    YSV.layout?.decorateSidebar?.(sidebar);
  }

  function tabScroller(tab) {
    if (tab === 'description' || tab === 'comments') return slots[tab] || null;
    if (tab === 'chat') return document.querySelector(S.secondaryInner);
    if (tab === 'recommended') {
      return isSplitView()
        ? document.querySelector(S.related)
        : document.querySelector(S.secondaryInner);
    }
    return null;
  }

  function captureTabScroll(tab) {
    if (!tab || !(tab in scrollMemory)) return;
    const scroller = tabScroller(tab);
    if (!scroller) return;
    scrollMemory[tab] = scroller.scrollTop;
  }

  function resetTabScroll() {
    for (const key of VALID_TABS) scrollMemory[key] = 0;
    scrollRestoreToken += 1;
  }

  function restoreTabScroll(tab) {
    if (!tab || !(tab in scrollMemory)) return;
    const token = ++scrollRestoreToken;
    const apply = () => {
      if (!mounted || activeTab !== tab || token !== scrollRestoreToken) return;
      const scroller = tabScroller(tab);
      if (!scroller) return;
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const target = Math.min(Math.max(0, scrollMemory[tab] || 0), max);
      if (Math.abs(scroller.scrollTop - target) > 1) scroller.scrollTop = target;
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(apply);
    });
  }

  function onGlobalKeydown(event) {
    if (!mounted || !lastSettings || !lastSettings.shortcutsEnabled) return;
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || !event.altKey || !event.shiftKey) return;
    const target = event.target;
    if (
      target instanceof Element &&
      (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') ||
        target.isContentEditable)
    ) {
      return;
    }
    const key = String(event.key || '').toLowerCase();
    const mapped = { d: 'description', c: 'comments', l: 'chat', r: 'recommended' }[key];
    if (mapped) {
      if (isSplitView() && mapped === 'recommended') return;
      event.preventDefault();
      activateTab(mapped);
      return;
    }
    if (key === 's') {
      event.preventDefault();
      YSV.layout?.toggleCollapsed?.();
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const list = visibleTabs();
      const current = list.findIndex((tab) => tab.id === activeTab);
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const next = list[(Math.max(0, current) + delta + list.length) % list.length];
      if (next) {
        event.preventDefault();
        activateTab(next.id);
      }
    }
  }

  function applyTabPresentation(tab, focus = false) {
    if (!mounted) return;
    for (const [id, btn] of tabButtons) {
      const selected = id === tab;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      btn.tabIndex = selected ? 0 : -1;
      if (selected && focus) btn.focus();
    }
    for (const [id, panel] of panels) {
      panel.hidden = id !== tab;
    }
  }

  function onTabKeydown(event) {
    const keyMap = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    };
    const list = visibleTabs();
    let nextIndex = -1;
    if (keyMap[event.key]) {
      const current = list.findIndex((tab) => tab.id === activeTab);
      nextIndex = (Math.max(0, current) + keyMap[event.key] + list.length) % list.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = list.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    activateTab(list[nextIndex].id, { focus: true });
  }

  function activateTab(tab, { focus = false } = {}) {
    if (!mounted) return;
    let next = VALID_TABS.includes(tab) ? tab : 'description';
    if (isSplitView() && next === 'recommended') next = 'description';
    const prev = activeTab;
    if (prev === next) {
      applyTabPresentation(next, focus);
      return;
    }
    if (prev) captureTabScroll(prev);
    if (prev) deactivateTab(prev);
    activeTab = next;
    root.dataset.ysvTab = next;

    applyTabPresentation(next, focus);
    runActiveTab();
    syncOffscreenNativeTabs();
    restoreTabScroll(next);
    if (typeof onTabChange === 'function') {
      try {
        onTabChange(next, { userInitiated: true });
      } catch (err) {
        console.warn('[SideView] Tab change callback failed', err);
      }
    }
  }

  function deactivateTab(prev) {
    if (prev === 'comments') {
      if (commentsPhase === 'loading' || root.dataset.ysvComments === 'docking') {
        cancelCommentsWork();
        undockComments();
        commentsPhase = 'idle';
        root.dataset.ysvComments = 'idle';
        setState('comments', null);
      }
    } else if (prev === 'chat') {
      if (root.dataset.ysvChat === 'pending') cancelChatWait();
      setState('chat', null);
    } else if (prev === 'recommended') {
      if (root.dataset.ysvRelated === 'pending') cancelRelatedWait();
      setState('recommended', null);
    }
  }

  function runActiveTab() {
    if (activeTab === 'description') {
      reconcileDescription(false);
    } else if (activeTab === 'comments') {
      ensureComments();
    } else if (activeTab === 'chat') {
      syncChat();
    } else if (activeTab === 'recommended') {
      syncRelated();
    }
  }

  function syncOffscreenNativeTabs() {
    syncChat();
    syncRelated();
  }

  function isDescExpanded(desc) {
    if (!desc) return false;
    const collapse = desc.querySelector('#collapse');
    const expand = desc.querySelector('#expand');
    const visible = (el) => {
      if (!el || el.hidden) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    if (collapse && visible(collapse)) return true;
    if (expand) return !visible(expand);
    return false;
  }

  function reconcileDescription(videoChanged) {
    if (!mounted) return;
    const slot = slots.description;
    if (!slot) return;

    const meta = document.querySelector(S.watchMetadata);
    const nativeDesc = meta ? meta.querySelector('#description') : null;
    const desc = descMovedEl && descMovedEl.isConnected ? descMovedEl : null;

    if (nativeDesc && nativeDesc !== desc) {
      if (desc) desc.remove();
      if (descPlaceholder && descPlaceholder.parentNode) descPlaceholder.remove();

      descMovedEl = nativeDesc;
      descHome = nativeDesc.parentElement;
      descWasCollapsed = meta.hasAttribute('description-collapsed') || !isDescExpanded(nativeDesc);
      descPlaceholder = document.createComment('ysv:description');
      if (descHome) descHome.insertBefore(descPlaceholder, nativeDesc);
      slot.appendChild(nativeDesc);

      if (!isDescExpanded(nativeDesc) && nativeDesc.querySelector('#expand')) {
        descWasCollapsed = true;
        nativeDesc.querySelector('#expand').click();
      }
      root.dataset.ysvDesc = 'ready';
      setState('description', null);
      return;
    }

    if (desc) {
      if (desc.parentElement !== slot) slot.appendChild(desc);
      if (!isDescExpanded(desc) && desc.querySelector('#expand')) {
        if (videoChanged || descWasCollapsed === null) descWasCollapsed = true;
        desc.querySelector('#expand').click();
      }
      root.dataset.ysvDesc = 'ready';
      setState('description', null);
      return;
    }

    root.dataset.ysvDesc = 'unavailable';
    setState('description', {
      kind: 'unavailable',
      title: 'No description',
      body: "This video doesn't have a description.",
    });
  }

  function restoreDescription() {
    const desc = descMovedEl;
    const marker = descPlaceholder;
    const home = descHome;
    const wasCollapsed = descWasCollapsed;

    descMovedEl = null;
    descPlaceholder = null;
    descHome = null;
    descWasCollapsed = null;

    if (desc) {
      if (marker && marker.parentNode && marker.isConnected) {
        marker.parentNode.insertBefore(desc, marker);
      } else if (home && home.isConnected) {
        home.appendChild(desc);
      } else {
        const meta = document.querySelector(S.watchMetadata);
        const atf = meta?.querySelector('#above-the-fold') || meta;
        if (atf) atf.appendChild(desc);
      }

      if (wasCollapsed === true && isDescExpanded(desc)) {
        desc.querySelector('#collapse')?.click();
      } else if (wasCollapsed === false && !isDescExpanded(desc)) {
        desc.querySelector('#expand')?.click();
      }
    }

    if (marker && marker.parentNode) marker.remove();
    delete root.dataset.ysvDesc;
  }

  function commentsNativeEl() {
    const all = document.querySelectorAll(S.comments);
    for (const el of all) {
      if (!sidebarEl || !sidebarEl.contains(el)) return el;
    }
    return null;
  }

  function commentsHaveThreads(cm) {
    return !!cm && cm.querySelectorAll(S.commentThread).length > 0;
  }

  function commentsEmpty(cm) {
    if (!cm || commentsHaveThreads(cm)) return false;
    if (cm.hasAttribute('disable-upgrade') || cm.hidden) return false;
    const count = cm.querySelector('ytd-comments-header-renderer #count');
    if (!count) return false;
    const text = (count.innerText || count.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 60) return false;
    if (/\b(?:turned off|disabled|unavailable|hidden)\b/i.test(text)) return false;
    const digits = text.match(/\d[\d,.\s]*/);
    if (digits) return Number(digits[0].replace(/[^\d]/g, '')) === 0;
    return /^(?:no\b|sin\b|aucun\b|keine\b)/i.test(text);
  }

  function commentsLoaded(cm) {
    return commentsHaveThreads(cm) || commentsEmpty(cm);
  }

  function clearStaleComments() {
    commentsStale = false;
    commentsStaleEl = null;
    commentsStaleFirst = null;
    commentsStaleFirstText = '';
  }

  function markStaleComments(cm) {
    if (!cm || !commentsHaveThreads(cm)) {
      clearStaleComments();
      return;
    }
    const first = cm.querySelector(S.commentThread);
    commentsStale = true;
    commentsStaleEl = cm;
    commentsStaleFirst = first;
    commentsStaleFirstText = (first?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  }

  // YouTube reuses the same ytd-comments node across SPA navigation, marks it
  // hidden/disable-upgrade, and replaces its threads. Only accept it once the
  // old first thread is gone or replaced by different content.
  function commentsStaleChanged(cm) {
    if (!commentsStale) return true;
    if (cm !== commentsStaleEl) {
      clearStaleComments();
      return true;
    }
    const resetting = cm.hasAttribute('disable-upgrade') || cm.hidden;
    if (resetting) return false;
    const first = cm.querySelector(S.commentThread);
    if (!first) {
      clearStaleComments();
      return true;
    }
    if (!commentsStaleFirst || first !== commentsStaleFirst) {
      clearStaleComments();
      return true;
    }
    const text = (first.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (text !== commentsStaleFirstText) {
      clearStaleComments();
      return true;
    }
    return false;
  }

  function commentsOff(cm) {
    if (!cm) return false;
    const messageText = Array.from(
      cm.querySelectorAll('ytd-message-renderer, #message, ytd-comments-header-renderer #message, #error-message')
    )
      .map((el) => el.innerText || '')
      .join(' ');
    if (/turned off|comments are disabled|comments are unavailable|comments are hidden/i.test(messageText)) {
      return true;
    }
    const text = cm.innerText || '';
    return text.length < 500 && /comments are turned off|comments have been turned off|comments are disabled|comments are unavailable|comments are hidden/i.test(text);
  }

  function commentsLiveOnly() {
    const flexy = YSV.dom.getWatchFlexy();
    if (!flexy) return false;
    const live =
      flexy.hasAttribute('live-chat-present-and-expanded') || flexy.hasAttribute('should-stamp-chat');
    if (!live) return false;
    // Chat replays and some live pages can still expose a comments section.
    return !flexy.hasAttribute('response-has-comments');
  }

  function commentsUnavailableInfo(cm) {
    if (!cm) {
      return { title: 'Comments unavailable', body: 'Comments are not available for this video.' };
    }
    if (commentsLiveOnly()) {
      return { title: 'Comments unavailable', body: "Comments aren't available on live streams." };
    }
    if (commentsStale && cm === commentsStaleEl && cm.hidden) return null;
    // YouTube mounts ytd-comments as a hidden, un-upgraded element and only
    // populates it once it is near the viewport. Treat that as loading.
    if (cm.hasAttribute('disable-upgrade')) return null;
    if (cm.hidden) {
      return { title: 'Comments unavailable', body: 'Comments are turned off or unavailable for this video.' };
    }
    if (commentsOff(cm)) {
      return { title: 'Comments unavailable', body: 'Comments are turned off for this video.' };
    }
    return null;
  }

  function cancelCommentsWork() {
    commentsGen += 1;
    if (commentsWaitCancel) {
      const cancel = commentsWaitCancel;
      commentsWaitCancel = null;
      cancel();
    }
  }

  function waitForComments(cm, gen, timeout) {
    return new Promise((resolve) => {
      let done = false;
      let mo = null;
      let poll = 0;
      let timer = 0;

      const finish = (result) => {
        if (done) return;
        done = true;
        mo?.disconnect();
        clearInterval(poll);
        clearTimeout(timer);
        if (commentsWaitCancel === cancel) commentsWaitCancel = null;
        resolve(result);
      };
      const cancel = () => finish('cancelled');
      const check = () => {
        if (!mounted || gen !== commentsGen) return finish('cancelled');
        if (commentsLiveOnly()) return finish('live');
        if (commentsStale && !commentsStaleChanged(cm)) return undefined;
        if (commentsHaveThreads(cm)) return finish('loaded');
        if (commentsOff(cm)) return finish('off');
        if (commentsEmpty(cm)) return finish('loaded');
        return undefined;
      };

      mo = new MutationObserver(check);
      mo.observe(cm, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'disable-upgrade'],
      });
      poll = setInterval(check, 300);
      timer = setTimeout(() => finish('timeout'), timeout);
      commentsWaitCancel = cancel;
      check();
    });
  }

  function clearDockVars() {
    root.style.removeProperty('--ysv-dock-top');
    root.style.removeProperty('--ysv-dock-left');
    root.style.removeProperty('--ysv-dock-width');
    root.style.removeProperty('--ysv-dock-height');
  }

  function undockComments() {
    commentsDockEl = null;
    clearDockVars();
  }

  function updateDockRect() {
    if (!mounted || !commentsDockEl) return;
    const slot = slots.comments;
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const cs = getComputedStyle(slot);
    const padLeft = parseFloat(cs.paddingLeft) || 0;
    const padRight = parseFloat(cs.paddingRight) || 0;
    const padTop = parseFloat(cs.paddingTop) || 0;
    const padBottom = parseFloat(cs.paddingBottom) || 0;
    const left = Math.round(rect.left + padLeft);
    const top = Math.round(rect.top + padTop);
    const width = Math.round(Math.max(1, rect.width - padLeft - padRight));
    const height = Math.round(Math.max(1, rect.height - padTop - padBottom));
    root.style.setProperty('--ysv-dock-top', `${top}px`);
    root.style.setProperty('--ysv-dock-left', `${left}px`);
    root.style.setProperty('--ysv-dock-width', `${width}px`);
    root.style.setProperty('--ysv-dock-height', `${height}px`);
  }

  function restoreCommentsNode(cm) {
    if (!cm) return;
    if (cm.parentElement === slots.comments) {
      if (commentsPlaceholder && commentsPlaceholder.parentNode) {
        commentsPlaceholder.parentNode.insertBefore(cm, commentsPlaceholder);
      } else if (commentsHome && commentsHome.isConnected) {
        commentsHome.appendChild(cm);
      } else {
        const host =
          document.querySelector(`${S.watchFlexy} #below > div.box`) ||
          document.querySelector(S.below) ||
          document.querySelector(S.primaryInner);
        if (host) host.appendChild(cm);
      }
    }
  }

  function moveCommentsToSlot(cm) {
    if (!cm || !slots.comments) return;
    if (cm.parentElement !== slots.comments) {
      if (!commentsPlaceholder || !commentsPlaceholder.parentNode) {
        if (cm.parentElement) {
          commentsHome = cm.parentElement;
          commentsPlaceholder = document.createComment('ysv:comments');
          commentsHome.insertBefore(commentsPlaceholder, cm);
        }
      }
      slots.comments.appendChild(cm);
    }
    commentsMovedEl = cm;
  }

  function markCommentsReady(cm) {
    moveCommentsToSlot(cm);
    clearStaleComments();
    commentsPhase = 'ready';
    root.dataset.ysvComments = 'ready';
    setState('comments', null);
  }

  function markCommentsUnavailable(info) {
    if (commentsMovedEl && commentsMovedEl.isConnected) {
      restoreCommentsNode(commentsMovedEl);
      commentsMovedEl = null;
    }
    clearStaleComments();
    commentsPhase = 'unavailable';
    root.dataset.ysvComments = 'unavailable';
    setState('comments', {
      kind: 'unavailable',
      title: info.title,
      body: info.body,
    });
  }

  async function ensureComments() {
    if (!mounted || activeTab !== 'comments') return;
    if (commentsPhase === 'loading') {
      updateDockRect();
      return;
    }

    const existingMoved = commentsMovedEl && commentsMovedEl.isConnected ? commentsMovedEl : null;
    if (
      existingMoved &&
      existingMoved.parentElement === slots.comments &&
      commentsLoaded(existingMoved)
    ) {
      markCommentsReady(existingMoved);
      return;
    }

    const nativeNow = commentsNativeEl();
    if (existingMoved && nativeNow && nativeNow !== existingMoved) {
      existingMoved.remove();
      if (commentsPlaceholder && commentsPlaceholder.parentNode) commentsPlaceholder.remove();
      commentsPlaceholder = null;
      commentsMovedEl = null;
    }

    let cm = commentsMovedEl && commentsMovedEl.isConnected ? commentsMovedEl : commentsNativeEl();
    if (!cm) cm = document.querySelector(S.comments);
    if (!cm) {
      markCommentsUnavailable({ title: 'Comments unavailable', body: 'Comments are not available for this video.' });
      return;
    }

    if (cm.parentElement === slots.comments) {
      restoreCommentsNode(cm);
      commentsMovedEl = null;
    }

    const unavailable = commentsUnavailableInfo(cm);
    if (unavailable) {
      markCommentsUnavailable(unavailable);
      return;
    }

    if (commentsStale) commentsStaleChanged(cm);
    if (commentsLoaded(cm) && !commentsStale) {
      markCommentsReady(cm);
      return;
    }

    const gen = ++commentsGen;
    commentsMovedEl = null;
    commentsPhase = 'loading';
    root.dataset.ysvComments = 'docking';
    setState('comments', {
      kind: 'loading',
      title: 'Loading comments…',
      body: 'Fetching comments from YouTube.',
    });

    if (!commentsPlaceholder || !commentsPlaceholder.parentNode) {
      if (cm.parentElement) {
        commentsHome = cm.parentElement;
        commentsPlaceholder = document.createComment('ysv:comments');
        commentsHome.insertBefore(commentsPlaceholder, cm);
      }
    }
    commentsDockEl = cm;
    updateDockRect();

    const result = await waitForComments(cm, gen, COMMENTS_WAIT_MS);
    if (!mounted || gen !== commentsGen) return;

    undockComments();

    if (result === 'loaded') {
      markCommentsReady(cm);
    } else if (result === 'off' || result === 'live') {
      commentsPhase = 'unavailable';
      root.dataset.ysvComments = 'unavailable';
      setState('comments', {
        kind: 'unavailable',
        title: 'Comments unavailable',
        body:
          result === 'live'
            ? "Comments aren't available on live streams."
            : 'Comments are turned off for this video.',
      });
    } else if (commentsOff(cm) || cm.hidden) {
      commentsPhase = 'unavailable';
      root.dataset.ysvComments = 'unavailable';
      setState('comments', {
        kind: 'unavailable',
        title: 'Comments unavailable',
        body: 'Comments are turned off or unavailable for this video.',
      });
    } else {
      commentsPhase = 'error';
      root.dataset.ysvComments = 'error';
      setState('comments', {
        kind: 'unavailable',
        title: "Comments didn't load",
        body: 'YouTube took too long to load comments.',
        actionLabel: 'Try again',
        onAction: () => {
          commentsPhase = 'idle';
          ensureComments();
        },
      });
    }
  }

  function resetCommentsForVideo(previousVideoId) {
    cancelCommentsWork();
    undockComments();
    commentsPhase = 'idle';

    const moved = commentsMovedEl;
    const nativeNow = commentsNativeEl();
    const staleCandidate =
      (moved && moved.isConnected ? moved : null) || nativeNow || document.querySelector(S.comments);

    if (previousVideoId && previousVideoId !== currentVideoId && staleCandidate) {
      markStaleComments(staleCandidate);
    } else {
      clearStaleComments();
    }

    if (moved && moved.isConnected) {
      if (nativeNow && nativeNow !== moved) {
        moved.remove();
        if (commentsPlaceholder && commentsPlaceholder.parentNode) commentsPlaceholder.remove();
        commentsPlaceholder = null;
      } else {
        restoreCommentsNode(moved);
      }
    } else if (moved) {
      if (commentsPlaceholder && commentsPlaceholder.parentNode) commentsPlaceholder.remove();
      commentsPlaceholder = null;
    }

    commentsMovedEl = null;
    root.dataset.ysvComments = 'idle';
    setState('comments', null);
  }

  function cleanupCommentsOnUnmount() {
    cancelCommentsWork();
    undockComments();
    if (commentsMovedEl && commentsMovedEl.isConnected) restoreCommentsNode(commentsMovedEl);
    if (commentsPlaceholder && commentsPlaceholder.parentNode) commentsPlaceholder.remove();
    commentsMovedEl = null;
    commentsPlaceholder = null;
    commentsHome = null;
    commentsDockEl = null;
    commentsPhase = 'idle';
    clearStaleComments();
    delete root.dataset.ysvComments;
  }

  function chatIsRelevant() {
    const flexy = YSV.dom.getWatchFlexy();
    if (!flexy) return false;
    if (document.querySelector(S.liveChatFrame)) return true;
    return flexy.hasAttribute('live-chat-present-and-expanded') || flexy.hasAttribute('should-stamp-chat');
  }

  function chatUnavailableMessage() {
    const flexy = YSV.dom.getWatchFlexy();
    const hinted =
      !!flexy &&
      (flexy.hasAttribute('live-chat-present-and-expanded') || flexy.hasAttribute('should-stamp-chat'));
    return hinted
      ? "Live chat isn't available for this video."
      : 'Live chat is only available on live streams and chat replays.';
  }

  function cancelChatWait() {
    clearTimeout(chatTimer);
    chatTimer = 0;
    chatGen += 1;
  }

  function syncChat() {
    if (!mounted) return;
    const relevant = chatIsRelevant();
    const hasFrame = !!document.querySelector(S.liveChatFrame);

    if (!relevant) {
      cancelChatWait();
      root.dataset.ysvChat = 'unavailable';
      if (activeTab === 'chat') {
        setState('chat', {
          kind: 'unavailable',
          title: 'Live chat unavailable',
          body: chatUnavailableMessage(),
        });
      } else {
        setState('chat', null);
      }
      return;
    }

    if (hasFrame) {
      cancelChatWait();
      root.dataset.ysvChat = 'native';
      setState('chat', null);
      return;
    }

    root.dataset.ysvChat = 'pending';

    if (activeTab !== 'chat') {
      if (chatTimer) cancelChatWait();
      root.dataset.ysvChat = 'pending';
      setState('chat', null);
      return;
    }

    setState('chat', {
      kind: 'loading',
      title: 'Loading live chat…',
      body: 'Waiting for YouTube to connect chat.',
    });

    if (!chatTimer) {
      const gen = chatGen;
      chatTimer = setTimeout(() => {
        chatTimer = 0;
        if (!mounted || gen !== chatGen) return;
        if (activeTab === 'chat' && !document.querySelector(S.liveChatFrame)) {
          root.dataset.ysvChat = 'unavailable';
          setState('chat', {
            kind: 'unavailable',
            title: 'Live chat unavailable',
            body: chatUnavailableMessage(),
          });
        }
      }, CHAT_WAIT_MS);
    }
  }

  function relatedIsReady() {
    return !!document.querySelector(`${S.related} ${S.relatedRenderer}`);
  }

  function cancelRelatedWait() {
    clearTimeout(relatedTimer);
    relatedTimer = 0;
    relatedGen += 1;
  }

  function relatedUnavailableState() {
    return {
      kind: 'unavailable',
      title: 'Recommendations unavailable',
      body: "YouTube didn't provide recommended videos for this page.",
      actionLabel: 'Try again',
      onAction: () => {
        cancelRelatedWait();
        syncRelated();
      },
    };
  }

  function syncRelated() {
    if (!mounted) return;
    if (relatedIsReady()) {
      cancelRelatedWait();
      root.dataset.ysvRelated = 'native';
      setState('recommended', null);
      return;
    }

    root.dataset.ysvRelated = 'pending';

    const recActive = activeTab === 'recommended' || isSplitView();
    if (!recActive) {
      if (relatedTimer) cancelRelatedWait();
      root.dataset.ysvRelated = 'pending';
      setState('recommended', null);
      return;
    }

    setState('recommended', {
      kind: 'loading',
      title: 'Loading recommendations…',
      body: 'Fetching recommended videos.',
    });

    if (!relatedTimer) {
      const gen = relatedGen;
      relatedTimer = setTimeout(() => {
        relatedTimer = 0;
        if (!mounted || gen !== relatedGen) return;
        if ((activeTab === 'recommended' || isSplitView()) && !relatedIsReady()) {
          root.dataset.ysvRelated = 'unavailable';
          setState('recommended', relatedUnavailableState());
        }
      }, RELATED_WAIT_MS);
    }
  }

  function handleNativeStructureChange() {
    if (!mounted) return;
    if (activeTab === 'chat' || root.dataset.ysvChat === 'pending') syncChat();
    if (activeTab === 'recommended' || isSplitView() || root.dataset.ysvRelated === 'pending') syncRelated();
  }

  function handleContentMutations() {
    if (!mounted || contentReconcileTimer) return;
    contentReconcileTimer = setTimeout(() => {
      contentReconcileTimer = 0;
      if (!mounted) return;
      reconcileDescription(false);
    }, 150);
  }

  function observeTargets() {
    if (chatContainerObserver) {
      chatContainerObserver.disconnect();
      const container = document.querySelector(S.chatContainer);
      if (container) chatContainerObserver.observe(container, { childList: true });
    }
    if (relatedObserver) {
      relatedObserver.disconnect();
      const related = document.querySelector(S.related);
      if (related) relatedObserver.observe(related, { childList: true });
    }
    if (contentObserver) {
      contentObserver.disconnect();
      const primary = document.querySelector(S.primary) || document.querySelector(S.watchMetadata);
      if (primary) contentObserver.observe(primary, { childList: true, subtree: true });
      // The description is moved out of ytd-watch-metadata, so observe its new
      // home too. YouTube can hydrate the description after adoption on cold
      // SPA navigations, and those mutations are invisible to the metadata node.
      if (slots.description) {
        contentObserver.observe(slots.description, { childList: true, subtree: true, characterData: true });
      }
    }
  }

  function disconnectObservers() {
    if (chatContainerObserver) chatContainerObserver.disconnect();
    if (relatedObserver) relatedObserver.disconnect();
    if (contentObserver) contentObserver.disconnect();
    if (contentReconcileTimer) {
      clearTimeout(contentReconcileTimer);
      contentReconcileTimer = 0;
    }
  }

  function onVideoChange(previousVideoId) {
    cancelCommentsWork();
    cancelChatWait();
    cancelRelatedWait();
    resetTabScroll();
    resetCommentsForVideo(previousVideoId);
    reconcileDescription(true);
    observeTargets();
  }

  function sync(force = false) {
    if (!mounted) return;
    const videoId = YSV.dom.getVideoId();
    const changed = force || videoId !== currentVideoId;
    if (changed) {
      const previousVideoId = currentVideoId;
      currentVideoId = videoId;
      onVideoChange(previousVideoId);
    } else {
      reconcileDescription(false);
      observeTargets();
    }
    runActiveTab();
    syncOffscreenNativeTabs();
    if (changed) restoreTabScroll(activeTab);
  }

  function mount({ sidebar, settings = null, onTabChange: changeHandler = null } = {}) {
    if (!YSV.layout?.isActive?.()) return;
    const el = sidebar || YSV.layout.getSidebar();
    if (!el) return;

    if (
      mounted &&
      sidebarEl === el &&
      el.isConnected &&
      el.querySelector('.ysv-tabbar') &&
      el.querySelector('.ysv-panels') &&
      el.querySelector('.ysv-split-rec')
    ) {
      if (settings) lastSettings = settings;
      if (typeof changeHandler === 'function') onTabChange = changeHandler;
      if (isSplitView() && activeTab === 'recommended') {
        activeTab =
          lastSettings?.defaultTab && lastSettings.defaultTab !== 'recommended'
            ? lastSettings.defaultTab
            : 'description';
        root.dataset.ysvTab = activeTab;
        applyTabPresentation(activeTab, false);
      }
      YSV.layout?.decorateSidebar?.(el);
      sync();
      if (commentsDockEl) requestAnimationFrame(updateDockRect);
      return;
    }

    const incomingSettings = settings || lastSettings;
    const incomingHandler = typeof changeHandler === 'function' ? changeHandler : onTabChange;
    if (mounted) unmount();

    sidebarEl = el;
    lastSettings = incomingSettings;
    onTabChange = incomingHandler;
    tabButtons = new Map();
    panels = new Map();
    slots = {};
    states = {};
    buildShell(sidebarEl);

    chatContainerObserver = new MutationObserver(handleNativeStructureChange);
    relatedObserver = new MutationObserver(handleNativeStructureChange);
    contentObserver = new MutationObserver(handleContentMutations);

    resizeHandler = () => {
      if (!commentsDockEl) return;
      cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(updateDockRect);
    };
    window.addEventListener('resize', resizeHandler);
    keydownHandler = onGlobalKeydown;
    window.addEventListener('keydown', keydownHandler, true);

    let preferred =
      lastSettings && lastSettings.rememberLastTab && VALID_TABS.includes(lastSettings.lastTab)
        ? lastSettings.lastTab
        : lastSettings && VALID_TABS.includes(lastSettings.defaultTab)
          ? lastSettings.defaultTab
          : 'description';
    if (isSplitView() && preferred === 'recommended') preferred = 'description';
    resetTabScroll();
    activeTab = preferred;
    currentVideoId = null;
    root.dataset.ysvTab = activeTab;
    mounted = true;
    applyTabPresentation(activeTab, false);
    root.dataset.ysvChat = 'none';
    root.dataset.ysvRelated = 'pending';
    root.dataset.ysvComments = 'idle';
    observeTargets();
    sync(true);
  }

  function unmount() {
    if (!mounted && !sidebarEl) {
      cleanupRootAttrs();
      return;
    }
    cancelCommentsWork();
    cancelChatWait();
    cancelRelatedWait();
    disconnectObservers();
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler = null;
    }
    if (keydownHandler) {
      window.removeEventListener('keydown', keydownHandler, true);
      keydownHandler = null;
    }
    cancelAnimationFrame(resizeRaf);
    scrollRestoreToken += 1;

    cleanupCommentsOnUnmount();
    restoreDescription();

    if (sidebarEl) sidebarEl.replaceChildren();
    tabButtons.clear();
    panels.clear();
    slots = {};
    states = {};
    splitRecState = null;

    mounted = false;
    sidebarEl = null;
    activeTab = null;
    currentVideoId = null;
    lastSettings = null;
    onTabChange = null;
    cleanupRootAttrs();
  }

  function cleanupRootAttrs() {
    clearDockVars();
    delete root.dataset.ysvTab;
    delete root.dataset.ysvChat;
    delete root.dataset.ysvRelated;
    delete root.dataset.ysvComments;
    delete root.dataset.ysvDesc;
  }

  function isMounted() {
    return mounted;
  }

  function getActiveTab() {
    return activeTab;
  }

  function updateSettings(settings) {
    if (!mounted) return;
    if (settings) lastSettings = settings;
  }

  YSV.tabs = { mount, unmount, sync, updateSettings, isMounted, getActiveTab, activateTab };
})();
