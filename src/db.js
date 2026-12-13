/* Thread Keeper: IndexedDB storage, shared by the background script and the library page. */
(function (root) {
  'use strict';

  const DB_NAME = 'thread-keeper';
  const DB_VERSION = 2;
  const STORES = ['posts', 'search', 'pages', 'snapshots', 'threads', 'bookmarks', 'files'];

  /**
   * The slim copy of a post that search loads: everything except its formatted body and
   * image lists, so the library can hold tens of thousands of posts in memory cheaply.
   */
  function searchRecord(p) {
    return {
      key: p.key,
      host: p.host,
      postId: p.postId,
      postNumber: p.postNumber,
      author: p.author,
      datetime: p.datetime,
      url: p.url,
      text: p.text,
      threadKey: p.threadKey,
      threadTitle: p.threadTitle,
      page: p.page,
      imgCount: (p.images || []).length,
      attCount: (p.attachments || []).length,
      attNames: (p.attachments || []).map((a) => a.name).join(' '),
    };
  }
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = req.result;
        const tx = req.transaction;
        if (event.oldVersion < 1) {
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
        }
        if (event.oldVersion < 2) {
          // Version 2: posts can be looked up by page, and search gets its own slim store.
          const posts = tx.objectStore('posts');
          posts.createIndex('threadPage', ['threadKey', 'page']);
          const search = db.createObjectStore('search', { keyPath: 'key' });
          search.createIndex('threadKey', 'threadKey');
          posts.openCursor().onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) return;
            search.put(searchRecord(cursor.value));
            cursor.continue();
          };
        }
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
  /** Record a visit to a thread page in its thread: page list, last page, title, time. */
  function updateThread(threads, parsed, now) {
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

  /**
   * Is this page already saved exactly as it is now? `fingerprint` is computed from the posts.
   * Returns the saved page record when nothing has changed, otherwise null.
   */
  async function unchangedPage(pageUrl, fingerprint, needSnapshot) {
    if (!fingerprint) return null;
    const rec = await get('pages', pageUrl);
    if (!rec || rec.fingerprint !== fingerprint) return null;
    if (needSnapshot && !rec.hasSnapshot) return null;
    return rec;
  }

  /** A visit to an unchanged page: note the time, without rewriting the page. */
  async function touchPage(pageUrl, parsed) {
    const db = await open();
    const now = Date.now();
    const tx = db.transaction(['pages', 'threads'], 'readwrite');
    const pages = tx.objectStore('pages');
    const r = pages.get(pageUrl);
    r.onsuccess = () => {
      if (!r.result) return;
      r.result.checkedAt = now;
      pages.put(r.result);
    };
    if (parsed) updateThread(tx.objectStore('threads'), parsed, now);
    await done(tx);
  }

  /** What a forum list page keeps: its place in the list and one line per thread it showed. */
  function forumRecord(f) {
    if (!f || !f.forumKey || !Array.isArray(f.threads)) return null;
    const keep = ['threadId', 'threadKey', 'url', 'title', 'prefix', 'starter', 'started', 'lastPage', 'replies', 'views', 'lastPost', 'lastPoster', 'sticky'];
    return {
      forumKey: f.forumKey, forumId: f.forumId, forumUrl: f.forumUrl, forumName: f.forumName, section: f.section || '', host: f.host,
      page: f.page, lastPage: f.lastPage, order: f.order || '',
      threads: f.threads.map((t) => Object.fromEntries(keep.map((k) => [k, t[k] === undefined ? null : t[k]]))),
    };
  }

  /**
   * Every forum index: list pages from all sort orders combined, one entry per thread
   * (the newest list page's figures win). Returns [{forumKey, forumName, forumUrl, host,
   * listPages: [{url, page, lastPage, order, savedAt}], threads: Map threadId → entry}].
   */
  async function forumIndexes() {
    const pages = (await getAll('pages')).filter((p) => p.forum).sort((a, b) => a.savedAt - b.savedAt);
    const byKey = new Map();
    for (const p of pages) {
      const f = p.forum;
      let ix = byKey.get(f.forumKey);
      if (!ix) {
        ix = { forumKey: f.forumKey, forumName: f.forumName, forumUrl: f.forumUrl, host: f.host, listPages: [], threads: new Map() };
        byKey.set(f.forumKey, ix);
      }
      ix.forumName = f.forumName || ix.forumName;
      ix.section = f.section || ix.section || '';
      ix.listPages.push({ url: p.url, page: f.page, lastPage: f.lastPage, order: f.order, savedAt: p.savedAt });
      f.threads.forEach((t, i) => {
        const old = ix.threads.get(t.threadId);
        ix.threads.set(t.threadId, Object.assign({}, old, t, { seenAt: p.savedAt, listPage: f.page, listOrder: f.order, listPos: i }));
      });
    }
    return Array.from(byKey.values());
  }

  async function savePage(msg) {
    const { url, title, host, parsed, snapshot, fingerprint } = msg;
    const forum = parsed ? null : forumRecord(msg.forum);
    const db = await open();
    const now = Date.now();
    const pageUrl = parsed ? parsed.pageUrl : stripHash(url);
    const tx = db.transaction(['posts', 'search', 'pages', 'snapshots', 'threads'], 'readwrite');

    tx.objectStore('pages').put({
      url: pageUrl,
      host,
      title: parsed ? parsed.threadTitle : forum ? forum.forumName + (forum.page > 1 ? ' · list page ' + forum.page : '') : title,
      threadKey: parsed ? parsed.threadKey : null,
      forumKey: forum ? forum.forumKey : null,
      forum,
      forumChecked: 2, // 2: read with the breadcrumb (version 0.2.5)
      page: parsed ? parsed.page : null,
      postCount: parsed ? parsed.posts.length : 0,
      size: snapshot ? snapshot.length : 0,
      hasSnapshot: !!snapshot,
      fingerprint: fingerprint || null,
      savedAt: now,
      checkedAt: now,
    });
    if (snapshot) tx.objectStore('snapshots').put({ url: pageUrl, html: snapshot });

    if (parsed) {
      const postStore = tx.objectStore('posts');
      const searchStore = tx.objectStore('search');
      for (const p of parsed.posts) {
        const rec = Object.assign({}, p, {
          key: parsed.host + ':' + p.postId,
          host: parsed.host,
          threadKey: parsed.threadKey,
          threadId: parsed.threadId,
          threadTitle: parsed.threadTitle,
          page: parsed.page,
          savedAt: now,
        });
        postStore.put(rec);
        searchStore.put(searchRecord(rec));
      }
      updateThread(tx.objectStore('threads'), parsed, now);
    }
    await done(tx);
    return { pageUrl, posts: parsed ? parsed.posts.length : 0 };
  }

  /** The full posts of one page of a thread, in order. */
  async function postsOnPage(threadKey, page) {
    const posts = await getAll('posts', 'threadPage', [threadKey, page]);
    return posts.sort((a, b) => (a.postNumber || 0) - (b.postNumber || 0) || (a.datetime || '').localeCompare(b.datetime || ''));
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
    const tx = db.transaction(['posts', 'search', 'pages', 'snapshots', 'threads', 'files'], 'readwrite');
    const snaps = tx.objectStore('snapshots');
    const finished = done(tx);
    await deleteByIndex(tx, 'posts', threadKey);
    await deleteByIndex(tx, 'search', threadKey);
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
    const tx = db.transaction(['bookmarks', 'threads', 'posts', 'search'], 'readwrite');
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
    const search = tx.objectStore('search');
    for (const p of data.posts || []) {
      const r = posts.getKey(p.key);
      r.onsuccess = () => {
        if (r.result !== undefined) return;
        posts.put(p);
        search.put(searchRecord(p));
      };
      result.posts++;
    }
    await done(tx);
    return result;
  }

  /* ---------- full backup with images (.zip) ---------- */

  async function eachRecord(store, fn) {
    // Walk a store one key at a time, so big image stores are never all in memory at once.
    const db = await open();
    const allKeys = await reqP(db.transaction(store).objectStore(store).getAllKeys());
    for (const k of allKeys) {
      const rec = await get(store, k);
      if (rec) await fn(rec);
    }
  }

  /** Everything, images and attachments included, as one ZIP file (Blob).
      Posts go in one file per thread, and page copies and files are read one at a time as the
      ZIP is written, so a big library is never all in memory at once. */
  async function exportArchive(onProgress) {
    const data = await exportData(false);
    data.archive = true;
    data.pages = await getAll('pages');
    data.postFiles = [];
    data.snapshots = [];
    data.files = [];
    const entries = [];
    data.threads.forEach((t, i) => {
      const file = 'posts/' + (i + 1) + '.json';
      data.postFiles.push({ threadKey: t.threadKey, file });
      entries.push({ name: file, data: async () => JSON.stringify(await getAll('posts', 'threadKey', t.threadKey)), compress: true });
    });
    const db = await open();
    const snapKeys = await reqP(db.transaction('snapshots').objectStore('snapshots').getAllKeys());
    snapKeys.forEach((url, i) => {
      const file = 'pages/' + (i + 1) + '.html';
      data.snapshots.push({ url, file });
      entries.push({ name: file, data: async () => (await get('snapshots', url)).html, compress: true });
    });
    let n = 0;
    await eachRecord('files', async (f) => {
      const ext = (f.type.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'bin';
      const file = 'files/' + (++n) + '.' + ext;
      const meta = Object.assign({}, f, { file });
      delete meta.blob;
      data.files.push(meta);
      entries.push({ name: file, data: async () => (await get('files', f.url)).blob });
    });
    entries.unshift({ name: 'thread-keeper.json', data: JSON.stringify(data), compress: true });
    return root.TKZip.create(entries, onProgress);
  }

  /** Restore a ZIP made by exportArchive. Existing data is kept; saved threads are merged. */
  async function importArchive(blob, onProgress) {
    const zip = await root.TKZip.read(blob);
    const index = zip.get('thread-keeper.json');
    if (!index) throw new Error('Not a Thread Keeper backup (thread-keeper.json is missing)');
    const data = JSON.parse(await index.text());
    if (data.format !== 'thread-keeper' || !data.archive) throw new Error('Not a Thread Keeper backup');

    // Bookmarks merge the same way as a plain import; posts are only added where missing.
    const result = await importData({ format: 'thread-keeper', bookmarks: data.bookmarks, posts: data.posts || [], threads: [] });
    for (const pf of data.postFiles || []) {
      const entry = zip.get(pf.file);
      if (!entry) continue;
      const r = await importData({ format: 'thread-keeper', bookmarks: [], threads: [], posts: JSON.parse(await entry.text()) });
      result.posts += r.posts;
    }

    const db = await open();
    {
      const tx = db.transaction(['threads', 'pages'], 'readwrite');
      const threads = tx.objectStore('threads');
      for (const t of data.threads || []) {
        const r = threads.get(t.threadKey);
        r.onsuccess = () => {
          const cur = r.result;
          if (!cur) { threads.put(t); return; }
          cur.pages = Array.from(new Set([...(cur.pages || []), ...(t.pages || [])])).sort((a, b) => a - b);
          cur.lastPage = Math.max(cur.lastPage || 1, t.lastPage || 1);
          cur.title = cur.title || t.title;
          threads.put(cur);
        };
      }
      const pages = tx.objectStore('pages');
      for (const pg of data.pages || []) {
        const r = pages.getKey(pg.url);
        r.onsuccess = () => { if (r.result === undefined) pages.put(pg); };
      }
      await done(tx);
    }
    result.threads = (data.threads || []).length;
    result.pages = (data.pages || []).length;

    const total = (data.snapshots || []).length + (data.files || []).length;
    let doneCount = 0;
    result.files = 0;
    for (const s of data.snapshots || []) {
      const entry = zip.get(s.file);
      if (entry && (await get('snapshots', s.url)) === undefined) await put('snapshots', { url: s.url, html: await entry.text() });
      if (onProgress) onProgress(++doneCount, total);
    }
    for (const f of data.files || []) {
      const entry = zip.get(f.file);
      if (entry && (await hasFiles([f.url])).size === 0) {
        const rec = Object.assign({}, f, { blob: new Blob([await entry.blob()], { type: f.type }) });
        delete rec.file;
        await put('files', rec);
        result.files++;
      }
      if (onProgress) onProgress(++doneCount, total);
    }
    return result;
  }

  root.TKDB = {
    open, get, getAll, put, remove, counts, savePage, forumRecord, forumIndexes, unchangedPage, touchPage, postsOnPage, hasFiles, getFiles, searchRecord,
    deleteThread, clearAll, exportData, importData, exportArchive, importArchive, stripHash,
  };
})(typeof self !== 'undefined' ? self : this);
