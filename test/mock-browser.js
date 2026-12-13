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
      getManifest() {
        const x = new XMLHttpRequest();
        x.open('GET', location.origin + '/__ext/manifest.json', false);
        x.send();
        return JSON.parse(x.responseText);
      },
      // Native messaging: the test runner bridges window.__tkNative to the real helper program.
      connectNative() {
        const onMsg = [], onDisc = [];
        const port = {
          onMessage: { addListener: (fn) => onMsg.push(fn) },
          onDisconnect: { addListener: (fn) => onDisc.push(fn) },
          postMessage(msg) {
            if (typeof window.__tkNative !== 'function') {
              setTimeout(() => onDisc.forEach((fn) => fn({ error: { message: 'No such native application thread_keeper_helper' } })), 0);
              return;
            }
            window.__tkNative(JSON.parse(JSON.stringify(msg))).then((r) => onMsg.forEach((fn) => fn(r)));
          },
          disconnect() {},
        };
        return port;
      },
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
      create: (o) => { (window.__tkTabsCreated = window.__tkTabsCreated || []).push(o.url); },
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
    permissions: {
      request: async () => true,
      contains: async () => true,
    },
    // Downloads: files "written" are recorded in window.__tkDownloads (path → { type, size, text }).
    downloads: (() => {
      const changed = [];
      let nextId = 1;
      window.__tkDownloads = {};
      window.__tkDownloadLog = [];
      return {
        async download({ url, filename, conflictAction, saveAs }) {
          const id = nextId++;
          const blob = await (await fetch(url)).blob();
          const textLike = /^(text\/|application\/json)/.test(blob.type) || /\.(html|md|json|txt)$/.test(filename);
          window.__tkDownloads[filename] = { type: blob.type, size: blob.size, text: textLike ? await blob.text() : null, conflictAction, saveAs };
          window.__tkDownloadLog.push(filename);
          setTimeout(() => changed.forEach((fn) => fn({ id, state: { current: 'complete' } })), 0);
          return id;
        },
        onChanged: {
          addListener: (fn) => changed.push(fn),
          removeListener: (fn) => { const i = changed.indexOf(fn); if (i !== -1) changed.splice(i, 1); },
        },
        search: async () => [],
        erase: async () => { window.__tkErased = (window.__tkErased || 0) + 1; },
      };
    })(),
  };
})();
