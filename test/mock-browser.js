/* Test-only stand-in for Firefox's `browser` extension API, so the extension's own scripts
   can run in an ordinary page under Playwright. Messages go straight to the listeners in the
   same page, and storage lives in localStorage. */
(function () {
  try { window.localStorage; } catch (e) { return; } // sandboxed frames (saved-page viewer) get no mock
  const listeners = [];
  const store = JSON.parse(localStorage.getItem('__tk_storage') || '{}');
  window.__tkBadges = [];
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
      setBadgeText: (o) => window.__tkBadges.push(o.text),
      setBadgeBackgroundColor: () => {},
    },
    tabs: { query: async () => [{ id: 1 }], create: () => {}, sendMessage: async () => undefined },
  };
})();
