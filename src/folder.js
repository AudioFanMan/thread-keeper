/* Thread Keeper: keeps a copy of the library as ordinary files in a folder on the computer.
   Two ways to write, chosen in Settings:
   - "downloads": inside Firefox's Downloads folder (no install needed; write-only)
   - "helper": any folder, through the Thread Keeper Helper program (can also read it back)
   Only new or changed pages are written; each image or attachment is written once. */
(function (root) {
  'use strict';

  const F = root.TKFormat;
  const HELPER = 'thread_keeper_helper';

  /* ---------- writing into the Downloads folder ---------- */

  function cleanRelPath(p) {
    return String(p).split('/').filter((s) => s && s !== '.' && s !== '..').map((s) => F.safeName(s, 100)).join('/');
  }

  async function downloadsWrite(subfolder, path, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const id = await browser.downloads.download({
        url,
        filename: cleanRelPath(subfolder) + '/' + cleanRelPath(path),
        conflictAction: 'overwrite',
        saveAs: false,
      });
      await new Promise((resolve, reject) => {
        const check = (delta) => {
          if (delta.id !== id || !delta.state) return;
          if (delta.state.current === 'complete') { browser.downloads.onChanged.removeListener(check); resolve(); }
          if (delta.state.current === 'interrupted') { browser.downloads.onChanged.removeListener(check); reject(new Error('download interrupted')); }
        };
        browser.downloads.onChanged.addListener(check);
        // In case it finished before the listener was added
        browser.downloads.search({ id }).then(([d]) => {
          if (d && d.state === 'complete') { browser.downloads.onChanged.removeListener(check); resolve(); }
        });
      });
      // Keep Firefox's list of downloads free of Thread Keeper's files (the files stay on disk).
      await browser.downloads.erase({ id });
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  /* ---------- the helper program ---------- */

  let port = null;
  let nextId = 1;
  const pending = new Map();

  function helperPort() {
    if (port) return port;
    port = browser.runtime.connectNative(HELPER);
    port.onMessage.addListener((msg) => {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg); else p.reject(new Error(msg.error || 'helper error'));
    });
    port.onDisconnect.addListener((p) => {
      const err = new Error((p && p.error && p.error.message) || 'The Thread Keeper Helper is not installed or stopped.');
      for (const { reject } of pending.values()) reject(err);
      pending.clear();
      port = null;
    });
    return port;
  }

  function helper(cmd, args) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      try {
        helperPort().postMessage(Object.assign({ id, cmd }, args || {}));
      } catch (e) {
        pending.delete(id);
        reject(e);
      }
    });
  }

  function toBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function helperWrite(folder, path, data) {
    if (typeof data === 'string') return helper('write', { root: folder, path: cleanRelPath(path), text: data });
    const bytes = new Uint8Array(await data.arrayBuffer());
    return helper('write', { root: folder, path: cleanRelPath(path), base64: toBase64(bytes) });
  }

  /** Read a file through the helper, in pieces (Firefox limits messages from programs to 1 MB). */
  async function helperRead(folder, path) {
    const chunks = [];
    let offset = 0;
    for (;;) {
      const r = await helper('read', { root: folder, path, offset, length: 600 * 1024 });
      const bin = atob(r.base64 || '');
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      chunks.push(bytes);
      offset += bytes.length;
      if (r.eof || !bytes.length) break;
    }
    return new Blob(chunks);
  }

  function mimeFromName(name) {
    const ext = (String(name).match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    return ({
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
      pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain',
    })[ext.toLowerCase()] || 'application/octet-stream';
  }

  /* ---------- the write queue ---------- */

  const queue = [];
  let running = false;
  let settingsRef = null;
  let lastError = null;
  let written = 0;

  function target(settings) {
    if (!settings || settings.folderMode === 'off' || !settings.folderMode) return null;
    if (settings.folderMode === 'helper' && !settings.helperFolder) return null;
    return settings.folderMode;
  }

  function enqueue(settings, path, data, mime) {
    if (!target(settings)) return;
    settingsRef = settings;
    // A later write to the same file replaces an earlier one that hasn't run yet.
    const i = queue.findIndex((j) => j.path === path);
    if (i !== -1) queue.splice(i, 1);
    queue.push({ path, data, mime });
    pump();
  }

  async function pump() {
    if (running) return;
    running = true;
    while (queue.length) {
      const job = queue.shift();
      const s = settingsRef;
      try {
        const data = typeof job.data === 'function' ? await job.data() : job.data;
        if (data == null) continue;
        if (s.folderMode === 'helper') await helperWrite(s.helperFolder, job.path, data);
        else await downloadsWrite(s.downloadsSubfolder || 'ThreadKeeper', job.path, data, job.mime);
        written++;
        lastError = null;
      } catch (e) {
        lastError = e.message;
        console.warn('Thread Keeper: could not write', job.path, e.message);
      }
    }
    running = false;
  }

  function status() {
    return { queued: queue.length + (running ? 1 : 0), written, lastError };
  }

  /* ---------- what gets written ---------- */

  async function bookmarkMap(threadKey) {
    const list = await root.TKDB.getAll('bookmarks', 'threadKey', threadKey);
    return new Map(list.map((b) => [b.key, b]));
  }

  function threadInfo(t, page) {
    return {
      threadKey: t.threadKey, host: t.host, threadId: t.threadId, threadTitle: t.title, threadUrl: t.url,
      page, lastPage: t.lastPage, pages: t.pages || [],
    };
  }

  /** Which of these posts' images and attachments are saved, and why others couldn't be. */
  async function fileState(posts) {
    const { urls } = root.TKParse.fileUrls(posts);
    const saved = await root.TKDB.hasFiles(urls);
    const { fileFailures } = await browser.storage.local.get('fileFailures');
    const failed = new Map();
    for (const u of urls) if (!saved.has(u) && fileFailures && fileFailures[u]) failed.set(u, fileFailures[u].reason);
    return { saved, failed };
  }

  /** The readable copy of a page, with links to the files that are saved (and marks on those that aren't). */
  function enqueuePageHtml(settings, threadKey, page, t) {
    const path = `${F.threadDir(threadInfo(t, page))}/pages/${F.pageName(page)}.html`;
    enqueue(settings, path, async () => {
      const thread = (await root.TKDB.get('threads', threadKey)) || t;
      const posts = await root.TKDB.postsOnPage(threadKey, page);
      return F.pageHtml(threadInfo(thread, page), posts, await bookmarkMap(threadKey), await fileState(posts));
    }, 'text/html');
  }

  /** All of a page's images and attachments have been saved or have failed: rewrite its readable copy once. */
  async function pageFilesSettled(settings, threadKey, page) {
    if (!target(settings)) return;
    const t = await root.TKDB.get('threads', threadKey);
    if (t && (t.pages || []).includes(page)) enqueuePageHtml(settings, threadKey, page, t);
  }

  /** A thread page that was just saved (new or changed): write its files. */
  async function pageSaved(settings, threadKey, page, snapshot) {
    if (!target(settings)) return;
    const t = await root.TKDB.get('threads', threadKey);
    if (!t) return;
    const dir = F.threadDir(threadInfo(t, page));
    const name = F.pageName(page);
    const info = threadInfo(t, page);
    enqueuePageHtml(settings, threadKey, page, t);
    enqueue(settings, `${dir}/text/${name}.md`, async () => F.pageMarkdown(info, await root.TKDB.postsOnPage(threadKey, page), await bookmarkMap(threadKey)), 'text/markdown');
    enqueue(settings, `${dir}/data/${name}.json`, async () => JSON.stringify({ format: 'thread-keeper-page', version: 1, thread: t, page, posts: await root.TKDB.postsOnPage(threadKey, page) }), 'application/json');
    if (snapshot) enqueue(settings, `${dir}/originals/${name}.html`, snapshot, 'text/html');
    threadChanged(settings, threadKey);
  }

  /** A page that isn't a forum thread page. */
  function otherPageSaved(settings, url, snapshot) {
    if (snapshot) enqueue(settings, F.nonThreadPath(url), snapshot, 'text/html');
  }

  function rootIndexChanged(settings) {
    enqueue(settings, 'index.html', async () => F.rootIndexHtml(await root.TKDB.getAll('threads'), await root.TKDB.forumIndexes()), 'text/html');
  }

  /** Index files for a thread and for the whole folder; small, rewritten when something changes. */
  function threadChanged(settings, threadKey) {
    if (!target(settings)) return;
    rootIndexChanged(settings);
    enqueue(settings, 'README.txt', F.README, 'text/plain');
    if (!threadKey) return;
    root.TKDB.get('threads', threadKey).then((t) => {
      if (!t) return;
      const dir = F.threadDir(threadInfo(t, 1));
      enqueue(settings, `${dir}/index.html`, async () => F.threadIndexHtml(t, await root.TKDB.getAll('bookmarks', 'threadKey', threadKey)), 'text/html');
      enqueue(settings, `${dir}/thread.json`, JSON.stringify(t, null, 1), 'application/json');
    });
    forumsChanged(settings, threadKey).catch(() => {});
  }

  /** Rewrite forum index pages: all of them, or only those that list this thread. */
  async function forumsChanged(settings, onlyThreadKey) {
    if (!target(settings)) return;
    const indexes = await root.TKDB.forumIndexes();
    if (!onlyThreadKey && indexes.length) rootIndexChanged(settings);
    for (const ix of indexes) {
      if (onlyThreadKey && !Array.from(ix.threads.values()).some((t) => t.threadKey === onlyThreadKey)) continue;
      enqueue(settings, F.forumDir(ix) + '/index.html', async () => {
        const fresh = (await root.TKDB.forumIndexes()).find((x) => x.forumKey === ix.forumKey) || ix;
        const saved = new Map((await root.TKDB.getAll('threads')).map((t) => [t.threadKey, t]));
        const counts = new Map();
        (await root.TKDB.getAll('bookmarks')).forEach((b) => counts.set(b.threadKey, (counts.get(b.threadKey) || 0) + 1));
        const { forumPins } = await browser.storage.local.get('forumPins');
        return F.forumIndexHtml(fresh, saved, counts, forumPins || [], true);
      }, 'text/html');
    }
  }

  function bookmarksChanged(settings, threadKey) {
    if (!target(settings)) return;
    enqueue(settings, 'bookmarks.json', async () => JSON.stringify(await root.TKDB.exportData(false), null, 1), 'application/json');
    if (threadKey) threadChanged(settings, threadKey);
  }

  /** An image or attachment that was just downloaded. */
  async function fileSaved(settings, rec) {
    if (!target(settings) || !rec.threadKey) return;
    const t = await root.TKDB.get('threads', rec.threadKey);
    if (!t) return;
    enqueue(settings, F.threadDir(threadInfo(t, 1)) + '/' + F.filePath(rec.url, rec.nameHint), rec.blob, rec.type);
  }

  /** Write the whole library to the folder (when it is first turned on, or on request). */
  async function writeAll(settings, onProgress) {
    if (!target(settings)) throw new Error('Choose a data folder first.');
    const threads = await root.TKDB.getAll('threads');
    let n = 0;
    const total = threads.reduce((a, t) => a + (t.pages || []).length, 0);
    for (const t of threads) {
      for (const page of t.pages || []) {
        const url = t.url + (page > 1 ? 'page-' + page : '');
        const snap = settings.snapshots ? await root.TKDB.get('snapshots', url) : null;
        await pageSaved(settings, t.threadKey, page, snap ? snap.html : null);
        if (onProgress) onProgress(++n, total);
        // Don't let the queue run far ahead of the disk.
        while (queue.length > 50) await new Promise((r) => setTimeout(r, 200));
      }
      const files = await root.TKDB.getAll('files', 'threadKey', t.threadKey);
      const names = new Map();
      (await root.TKDB.getAll('posts', 'threadKey', t.threadKey)).forEach((p) => (p.attachments || []).forEach((a) => names.set(a.url, a.name)));
      for (const f of files) {
        await fileSaved(settings, Object.assign({}, f, { nameHint: names.get(f.url) || '' }));
        while (queue.length > 50) await new Promise((r) => setTimeout(r, 200));
      }
    }
    bookmarksChanged(settings, null);
    threadChanged(settings, null);
    await forumsChanged(settings, null);
  }

  /** Rebuild the library from a helper folder (after a reinstall, or on another computer). */
  async function rebuildFromFolder(settings, onProgress) {
    if (settings.folderMode !== 'helper' || !settings.helperFolder) throw new Error('Rebuilding needs the helper and a chosen folder.');
    const folder = settings.helperFolder;
    const result = { threads: 0, pages: 0, posts: 0, files: 0, bookmarks: 0 };
    try {
      const bm = JSON.parse(await (await helperRead(folder, 'bookmarks.json')).text());
      result.bookmarks = (await root.TKDB.importData(Object.assign(bm, { threads: [] }))).bookmarks;
    } catch (e) { /* no bookmarks file yet */ }

    const hosts = (await helper('list', { root: folder, path: 'threads' })).entries.filter((e) => e.dir);
    const threadDirs = [];
    for (const h of hosts) {
      for (const e of (await helper('list', { root: folder, path: 'threads/' + h.name })).entries) {
        if (e.dir) threadDirs.push('threads/' + h.name + '/' + e.name);
      }
    }
    let n = 0;
    for (const dir of threadDirs) {
      let dataFiles = [];
      try { dataFiles = (await helper('list', { root: folder, path: dir + '/data' })).entries.filter((e) => /\.json$/.test(e.name)); } catch (e) { continue; }
      result.threads++;
      for (const df of dataFiles) {
        const d = JSON.parse(await (await helperRead(folder, dir + '/data/' + df.name)).text());
        const t = d.thread;
        const parsed = {
          host: t.host, threadId: t.threadId, threadKey: t.threadKey, threadUrl: t.url, threadTitle: t.title,
          page: d.page, lastPage: t.lastPage, pageUrl: t.url + (d.page > 1 ? 'page-' + d.page : ''),
          posts: d.posts.map((p) => { const c = Object.assign({}, p); ['key', 'host', 'threadKey', 'threadId', 'threadTitle', 'page', 'savedAt'].forEach((k) => delete c[k]); return c; }),
        };
        let snapshot = null;
        try { snapshot = await (await helperRead(folder, dir + '/originals/' + df.name.replace(/\.json$/, '.html'))).text(); } catch (e) { /* not kept */ }
        await root.TKDB.savePage({ url: parsed.pageUrl, title: t.title, host: t.host, parsed, snapshot });
        result.pages++;
        result.posts += parsed.posts.length;
        for (const p of d.posts) {
          const wanted = [...(p.images || []).map((u) => [u, '']), ...(p.attachments || []).map((a) => [a.url, a.name])];
          for (const [url, name] of wanted) {
            if ((await root.TKDB.hasFiles([url])).size) continue;
            try {
              const path = F.filePath(url, name);
              const blob = new Blob([await helperRead(folder, dir + '/' + path)], { type: mimeFromName(path) });
              await root.TKDB.put('files', { url, threadKey: t.threadKey, blob, type: blob.type, size: blob.size, name, savedAt: Date.now() });
              result.files++;
            } catch (e) { /* file wasn't saved */ }
          }
        }
        if (onProgress) onProgress(++n);
      }
    }
    return result;
  }

  root.TKFolder = {
    pageSaved, pageFilesSettled, otherPageSaved, threadChanged, bookmarksChanged, forumsChanged, fileSaved, writeAll, rebuildFromFolder,
    status, helper, target,
  };
})(typeof self !== 'undefined' ? self : this);
