/* Test-only stand-in for Firefox's `browser` extension API, so the extension's own scripts
   can run in an ordinary page under Playwright. Messages go straight to the listeners in the
   same page, and storage lives in localStorage. */
(function () {
  try { window.localStorage; } catch (e) { return; } // sandboxed frames (saved-page viewer) get no mock
  const listeners = [];
  const store = JSON.parse(localStorage.getItem('__tk_storage') || '{}');
  window.__tkBadges = [];
  window.__tkTabEvents = { created: [], removed: [] };
  window.browser = {
    runtime: {
      onMessage: { addListener: (fn) => listeners.push(fn) },
      onInstalled: { addListener: () => {} },
      async sendMessage(msg) {
        for (const fn of listeners) {
          const r = await fn(JSON.parse(JSON.stringify(msg)), { tab: { id: 1 } });
          if (r !== undefined) return JSON.parse(JSON.stringify(r));
        }
        return undefined;
      },
      getURL: (p) => location.origin + '/' + p,
    },
    storage: {
      local: {
        async get(key) { return key in store ? { [key]: store[key] } : {}; },
        async set(obj) { Object.assign(store, obj); localStorage.setItem('__tk_storage', JSON.stringify(store)); },
      },
    },
    browserAction: {
      setBadgeText: (o) => window.__tkBadges.push(o.tabId + ':' + o.text),
      setBadgeBackgroundColor: () => {},
      setTitle: () => {},
    },
    tabs: {
      query: async () => [{ id: 1 }],
      create: () => {},
      update: async () => {},
      // The page under test plays tab 1: messages to it reach its content script's listeners.
      async sendMessage(tabId, msg) {
        if (tabId !== 1) throw new Error('No such tab');
        for (const fn of listeners) {
          const r = await fn(JSON.parse(JSON.stringify(msg)), {});
          if (r !== undefined) return JSON.parse(JSON.stringify(r));
        }
        return undefined;
      },
      onCreated: { addListener: (fn) => window.__tkTabEvents.created.push(fn) },
      onRemoved: { addListener: (fn) => window.__tkTabEvents.removed.push(fn) },
    },
    windows: { update: async () => {} },
  };
})();
