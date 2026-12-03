/* Thread Keeper: IndexedDB storage, shared by the background script and the library page. */
(function (root) {
  'use strict';

  const DB_NAME = 'thread-keeper';
  const DB_VERSION = 1;
  const STORES = ['posts', 'pages', 'snapshots', 'threads', 'bookmarks', 'files'];
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        const posts = db.createObjectStore('posts', { keyPath: 'key' });
        posts.createIndex('threadKey', 'threadKey');
        const pages = db.createObjectStore('pages', { keyPath: 'url' });
        pages.createIndex('threadKey', 'threadKey');
        db.createObjectStore('snapshots', { keyPath: 'url' });
        db.createObjectStore('threads', { keyPath: 'threadKey' });
        const bookmarks = db.createObjectStore('bookmarks', { keyPath: 'key' });
        bookmarks.createIndex('threadKey', 'threadKey');
        const files = db.createObjectStore('files', { keyPath: 'url' });
        files.createIndex('threadKey', 'threadKey');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
    });
  }

  function stripHash(url) {
    const i = url.indexOf('#');
    return i === -1 ? url : url.slice(0, i);
  }

  async function getAll(store, index, key) {
    const db = await open();
    const s = db.transaction(store).objectStore(store);
    return reqP(index ? s.index(index).getAll(key) : s.getAll());
  }

  async function get(store, key) {
    const db = await open();
    return reqP(db.transaction(store).objectStore(store).get(key));
  }

  async function put(store, value) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    await done(tx);
  }

  async function remove(store, key) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    await done(tx);
  }

  async function counts() {
    const db = await open();
    const tx = db.transaction(STORES);
    const out = {};
    await Promise.all(STORES.map(async (s) => { out[s] = await reqP(tx.objectStore(s).count()); }));
    return out;
  }

  /**
   * Store one visited page.
   * msg: { url, title, host, parsed (from TKParse.parse or null), snapshot (HTML string or null) }
   */
  async function savePage(msg) {
    const { url, title, host, parsed, snapshot } = msg;
    const db = await open();
    const now = Date.now();
    const pageUrl = parsed ? parsed.pageUrl : stripHash(url);
    const tx = db.transaction(['posts', 'pages', 'snapshots', 'threads'], 'readwrite');

    tx.objectStore('pages').put({
      url: pageUrl,
      host,
      title: parsed ? parsed.threadTitle : title,
      threadKey: parsed ? parsed.threadKey : null,
      page: parsed ? parsed.page : null,
      postCount: parsed ? parsed.posts.length : 0,
      size: snapshot ? snapshot.length : 0,
      hasSnapshot: !!snapshot,
      savedAt: now,
    });
    if (snapshot) tx.objectStore('snapshots').put({ url: pageUrl, html: snapshot });

    if (parsed) {
      const postStore = tx.objectStore('posts');
      for (const p of parsed.posts) {
        postStore.put(Object.assign({}, p, {
          key: parsed.host + ':' + p.postId,
          host: parsed.host,
          threadKey: parsed.threadKey,
          threadId: parsed.threadId,
          threadTitle: parsed.threadTitle,
          page: parsed.page,
          savedAt: now,
        }));
      }
      const threads = tx.objectStore('threads');
      const getReq = threads.get(parsed.threadKey);
      getReq.onsuccess = () => {
        const t = getReq.result || {
          threadKey: parsed.threadKey,
          host: parsed.host,
          threadId: parsed.threadId,
          firstSeen: now,
          pages: [],
        };
        t.title = parsed.threadTitle || t.title;
        t.url = parsed.threadUrl;
        t.lastPage = Math.max(t.lastPage || 1, parsed.lastPage || 1, parsed.page || 1);
        if (!t.pages.includes(parsed.page)) {
          t.pages.push(parsed.page);
          t.pages.sort((a, b) => a - b);
        }
        t.lastVisited = now;
        threads.put(t);
      };
    }
    await done(tx);
    return { pageUrl, posts: parsed ? parsed.posts.length : 0 };
  }

  async function hasFiles(urls) {
    const db = await open();
    const store = db.transaction('files').objectStore('files');
    const found = new Set();
    await Promise.all(urls.map(async (u) => {
      const k = await reqP(store.getKey(u));
      if (k !== undefined) found.add(u);
    }));
    return found;
  }

  async function getFiles(urls) {
    const db = await open();
    const store = db.transaction('files').objectStore('files');
    const map = new Map();
    await Promise.all(urls.map(async (u) => {
      const rec = await reqP(store.get(u));
      if (rec) map.set(u, rec);
    }));
    return map;
  }

  async function deleteByIndex(tx, storeName, threadKey, alsoDelete) {
    const store = tx.objectStore(storeName);
    const keys = await reqP(store.index('threadKey').getAllKeys(threadKey));
    for (const k of keys) {
      store.delete(k);
      if (alsoDelete) alsoDelete(k);
    }
  }

  /** Delete everything saved for a thread except its bookmarks. */
  async function deleteThread(threadKey) {
    const db = await open();
    const tx = db.transaction(['posts', 'pages', 'snapshots', 'threads', 'files'], 'readwrite');
    const snaps = tx.objectStore('snapshots');
    const finished = done(tx);
    await deleteByIndex(tx, 'posts', threadKey);
    await deleteByIndex(tx, 'pages', threadKey, (url) => snaps.delete(url));
    await deleteByIndex(tx, 'files', threadKey);
    tx.objectStore('threads').delete(threadKey);
    await finished;
  }

  async function clearAll() {
    const db = await open();
    const tx = db.transaction(STORES, 'readwrite');
    for (const s of STORES) tx.objectStore(s).clear();
    await done(tx);
  }

  async function exportData(full) {
    const data = {
      format: 'thread-keeper',
      version: 1,
      exportedAt: new Date().toISOString(),
      bookmarks: await getAll('bookmarks'),
      threads: await getAll('threads'),
    };
    if (full) data.posts = await getAll('posts');
    return data;
  }

  /** Merge an export into the database. Bookmarks on the same post get their tags combined. */
  async function importData(data) {
    if (!data || data.format !== 'thread-keeper') throw new Error('Not a Thread Keeper export file');
    const db = await open();
    const tx = db.transaction(['bookmarks', 'threads', 'posts'], 'readwrite');
    const result = { bookmarks: 0, threads: 0, posts: 0 };
    const bms = tx.objectStore('bookmarks');
    for (const b of data.bookmarks || []) {
      const r = bms.get(b.key);
      r.onsuccess = () => {
        const cur = r.result;
        if (cur) {
          cur.tags = Array.from(new Set([...(cur.tags || []), ...(b.tags || [])]));
          if (b.note && b.note !== cur.note) cur.note = cur.note ? cur.note + '\n' + b.note : b.note;
          bms.put(cur);
        } else {
          bms.put(b);
        }
      };
      result.bookmarks++;
    }
    const threads = tx.objectStore('threads');
    for (const t of data.threads || []) {
      const r = threads.get(t.threadKey);
      r.onsuccess = () => {
        if (!r.result) threads.put(Object.assign({}, t, { pages: data.posts ? t.pages : [] }));
      };
      result.threads++;
    }
    const posts = tx.objectStore('posts');
    for (const p of data.posts || []) {
      const r = posts.getKey(p.key);
      r.onsuccess = () => { if (r.result === undefined) posts.put(p); };
      result.posts++;
    }
    await done(tx);
    return result;
  }

  root.TKDB = {
    open, get, getAll, put, remove, counts, savePage, hasFiles, getFiles,
    deleteThread, clearAll, exportData, importData, stripHash,
  };
})(typeof self !== 'undefined' ? self : this);
