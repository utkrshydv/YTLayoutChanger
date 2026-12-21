// YouTube DOM adapter. Every YouTube-specific selector lives in this file.
(() => {
  const YSV = (globalThis.YSV = globalThis.YSV || {});

  // Verified against rendered YouTube watch pages on 2026-12-19.
  // Keep this table as the single source of truth for YouTube selectors.
  const SELECTORS = Object.freeze({
    app: 'ytd-app',
    pageManager: 'ytd-page-manager',
    watchFlexy: 'ytd-watch-flexy',
    columns: '#columns',
    primary: '#primary',
    primaryInner: '#primary-inner',
    player: '#player',
    playerContainerOuter: '#player-container-outer',
    playerContainer: '#player-container',
    playerContainerInner: '#player-container-inner',
    ytdPlayer: 'ytd-player#ytd-player',
    moviePlayer: '#movie_player',
    below: '#below',
    watchMetadata: 'ytd-watch-metadata',
    title: 'ytd-watch-metadata #title h1 yt-formatted-string, ytd-watch-metadata #title h1',
    owner: 'ytd-watch-metadata #owner #channel-name',
    description: 'ytd-watch-metadata #description',
    descriptionInner: 'ytd-watch-metadata #description-inner',
    descriptionExpander: 'ytd-watch-metadata ytd-text-inline-expander#description-inline-expander',
    structuredDescription: 'ytd-watch-metadata ytd-structured-description-content-renderer',
    infoText: 'ytd-watch-metadata ytd-watch-info-text#ytd-watch-info-text',
    comments: 'ytd-comments#comments',
    commentsSections: 'ytd-comments#comments #sections',
    commentsHeader: 'ytd-comments#comments ytd-comments-header-renderer',
    commentCount: 'ytd-comments#comments #count',
    commentSortMenu: 'ytd-comments#comments #sort-menu',
    commentThread: 'ytd-comments#comments ytd-comment-thread-renderer',
    commentView: 'ytd-comments#comments ytd-comment-view-model',
    commentReplies: 'ytd-comments#comments ytd-comment-replies-renderer',
    commentGhost: 'ytd-comments#comments yt-ghost-comments',
    secondary: '#secondary',
    secondaryInner: '#secondary-inner',
    chatContainer: '#chat-container',
    liveChatFrame: 'ytd-live-chat-frame#chat',
    chatFrame: 'ytd-live-chat-frame#chat iframe#chatframe',
    panels: '#panels',
    playlist: 'ytd-playlist-panel-renderer#playlist',
    related: '#related',
    relatedRenderer: 'ytd-watch-next-secondary-results-renderer',
    relatedItems: 'ytd-watch-next-secondary-results-renderer #items',
    relatedLockup: 'ytd-watch-next-secondary-results-renderer yt-lockup-view-model',
    relatedLink: 'ytd-watch-next-secondary-results-renderer a[href*="/watch"]',
  });

  function q(selector, root = document) {
    return root.querySelector(selector);
  }

  function qa(selector, root = document) {
    return Array.from(root.querySelectorAll(selector));
  }

  function getWatchFlexy() {
    return document.querySelector(SELECTORS.watchFlexy);
  }

  function isWatchPath() {
    return location.pathname === '/watch' || location.pathname.startsWith('/live/');
  }

  function isWatchPage() {
    return isWatchPath() && !!getWatchFlexy();
  }

  function getVideoId() {
    try {
      const url = new URL(location.href);
      return url.searchParams.get('v') || getWatchFlexy()?.getAttribute('video-id') || null;
    } catch {
      return getWatchFlexy()?.getAttribute('video-id') || null;
    }
  }

  // Resolves once a matching element exists. Rejects on timeout or abort.
  function waitFor(selector, { root = document, timeout = 15000, signal } = {}) {
    return new Promise((resolve, reject) => {
      const existing = root.querySelector(selector);
      if (existing) return resolve(existing);

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`waitFor timed out: ${selector}`));
      }, timeout);

      const observer = new MutationObserver(() => {
        const el = root.querySelector(selector);
        if (el) {
          cleanup();
          resolve(el);
        }
      });

      const onAbort = () => {
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };

      function cleanup() {
        clearTimeout(timer);
        observer.disconnect();
        signal?.removeEventListener('abort', onAbort);
      }

      observer.observe(root === document ? document.documentElement : root, {
        childList: true,
        subtree: true,
      });
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  YSV.dom = {
    SELECTORS,
    q,
    qa,
    getWatchFlexy,
    isWatchPath,
    isWatchPage,
    getVideoId,
    waitFor,
  };
})();
