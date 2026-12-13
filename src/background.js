/* Thread Keeper: background script. Saves pages sent by the content script and downloads their images. */
'use strict';

const DEFAULT_SETTINGS = {
  autoAllTabs: false,        // switch on automatically in every tab (otherwise per tab, from the toolbar button)
  sites: ['diyaudio.com'],   // a site also covers its subdomains
  snapshots: true,           // keep a copy of the whole page as well as the posts
  saveFiles: true,           // download images and attachments in posts
  maxFileMB: 15,
  folderMode: 'off',         // 'off' | 'downloads' | 'helper': also keep the library as files in a folder
  downloadsSubfolder: 'ThreadKeeper', // folder inside Firefox's Downloads folder ('downloads' mode)
  helperFolder: '',          // any folder, chosen in Settings ('helper' mode)
};

async function getSettings() {
  const { settings } = await browser.storage.local.get('settings');
  return Object.assign({}, DEFAULT_SETTINGS, settings || {});
}

/* ---------- per-tab on/off ---------- */

// tabId → true/false once the user switches a tab; tabs not in the map follow settings.autoAllTabs.
const tabSwitch = new Map();

async function isTabOn(tabId) {
  if (tabSwitch.has(tabId)) return tabSwitch.get(tabId);
  return (await getSettings()).autoAllTabs;
}

function paintBadge(tabId, on, text) {
  browser.browserAction.setBadgeBackgroundColor({ color: '#2f7d4a', tabId });
  browser.browserAction.setBadgeText({ text: on ? (text || 'ON') : '', tabId });
  browser.browserAction.setTitle({ title: on ? 'Thread Keeper: on in this tab' : 'Thread Keeper: off in this tab', tabId });
}

async function setTabOn(tabId, on) {
  tabSwitch.set(tabId, on);
  paintBadge(tabId, on);
  try {
    return await browser.tabs.sendMessage(tabId, { type: 'tabSwitched', on });
  } catch (e) {
    return null; // a page the add-on can't run on (e.g. about: pages)
  }
}

browser.tabs.onRemoved.addListener((tabId) => tabSwitch.delete(tabId));

// A tab opened from a switched-on tab (e.g. "open page 5 in new tab") is part of the same reading.
browser.tabs.onCreated.addListener((tab) => {
  if (tab.openerTabId != null && tabSwitch.get(tab.openerTabId) === true) {
    tabSwitch.set(tab.id, true);
    paintBadge(tab.id, true);
  }
});

/* ---------- image and attachment downloads ---------- */

const queue = [];
const queued = new Set();
let running = 0;
const MAX_PARALLEL = 2;
const PAUSE_MS = 250;

// Files that couldn't be saved, with the reason (too big, not logged in…). Kept between sessions so the
// reader and the data folder can say why a file is missing.
const failed = new Map();
const MAX_FAILURES = 5000;
browser.storage.local.get('fileFailures').then(({ fileFailures }) => {
  for (const [url, f] of Object.entries(fileFailures || {})) if (!failed.has(url)) failed.set(url, f.reason);
});
let failuresTimer = null;
function saveFailures() {
  clearTimeout(failuresTimer);
  failuresTimer = setTimeout(() => {
    const keep = Array.from(failed.entries()).slice(-MAX_FAILURES);
    browser.storage.local.set({ fileFailures: Object.fromEntries(keep.map(([url, reason]) => [url, { reason }])) });
  }, 500);
}
function setFailed(url, reason) {
  failed.delete(url);
  failed.set(url, reason);
  saveFailures();
}
function clearFailed(url) {
  if (failed.delete(url)) saveFailures();
}

// Per thread page: how many of its files are still to come, so its folder copy is rewritten once they're all done.
const pageJobs = new Map();

/** Queue the images and attachments of some posts that aren't saved yet. Returns how many were queued. */
async function enqueuePostFiles(posts, threadKey, settings, page) {
  const { urls: all, names } = TKParse.fileUrls(posts);
  const urls = all.filter((u) => !queued.has(u));
  if (!urls.length) return 0;
  const have = await TKDB.hasFiles(urls);
  let n = 0;
  for (const url of urls) {
    if (have.has(url) || queued.has(url)) continue;
    queued.add(url);
    queue.push({ url, threadKey, page, nameHint: names.get(url) || '', maxBytes: settings.maxFileMB * 1024 * 1024 });
    if (page != null) {
      const k = threadKey + '|' + page;
      pageJobs.set(k, (pageJobs.get(k) || 0) + 1);
    }
    n++;
  }
  pump();
  return n;
}

function enqueueFiles(parsed, settings) {
  return enqueuePostFiles(parsed.posts, parsed.threadKey, settings, parsed.page);
}

/** For one page: how many of its files are still waiting, and which couldn't be saved. */
function filesProgress(urls) {
  let pending = 0;
  const problems = [];
  for (const u of urls) {
    if (queued.has(u)) pending++;
    else if (failed.has(u)) problems.push(failed.get(u));
  }
  return { pending, failed: problems.length, reasons: Array.from(new Set(problems)) };
}

/**
 * Images and attachments of saved posts that aren't saved yet, without visiting the pages again.
 * With fetch = true they are queued for download. threadKey limits it to one thread.
 */
async function missingFiles(threadKey, fetch) {
  const settings = await getSettings();
  const threads = threadKey ? [await TKDB.get('threads', threadKey)].filter(Boolean) : await TKDB.getAll('threads');
  let missing = 0, queuedNow = 0, failedBefore = 0;
  const reasons = new Set();
  for (const t of threads) {
    for (const page of t.pages || []) {
      const posts = await TKDB.postsOnPage(t.threadKey, page);
      const { urls } = TKParse.fileUrls(posts);
      if (!urls.length) continue;
      const have = await TKDB.hasFiles(urls);
      const lacking = urls.filter((u) => !have.has(u));
      missing += lacking.length;
      for (const u of lacking) if (failed.has(u)) { failedBefore++; reasons.add(failed.get(u)); }
      if (fetch && lacking.length) {
        lacking.forEach(clearFailed); // try them again
        queuedNow += await enqueuePostFiles(posts, t.threadKey, settings, page);
      }
    }
  }
  return { missing, queued: queuedNow, failedBefore, reasons: Array.from(reasons), downloading: queue.length + running, saveFiles: settings.saveFiles };
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.shift();
    running++;
    download(job)
      .then(() => clearFailed(job.url))
      .catch((e) => {
        setFailed(job.url, e.message);
        console.warn('Thread Keeper: could not save', job.url, e.message);
      })
      .finally(() => {
        queued.delete(job.url);
        running--;
        if (job.page != null) {
          const k = job.threadKey + '|' + job.page;
          const left = (pageJobs.get(k) || 1) - 1;
          if (left > 0) pageJobs.set(k, left);
          else {
            pageJobs.delete(k);
            getSettings().then((st) => TKFolder.pageFilesSettled(st, job.threadKey, job.page));
          }
        }
        setTimeout(pump, PAUSE_MS);
      });
  }
}

async function download({ url, threadKey, nameHint, maxBytes }) {
  const res = await fetch(url, { credentials: 'include' });
  if (res.status === 403 || res.status === 401) throw new Error('you need to be logged in to the forum');
  if (res.status === 404 || res.status === 410) throw new Error('it was removed from the forum');
  if (!res.ok) throw new Error('the forum answered with error ' + res.status);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  // A login page or error page instead of the file: don't keep it.
  if (type === 'text/html') throw new Error('you need to be logged in to the forum');
  const declared = parseInt(res.headers.get('content-length') || '0', 10);
  const tooBig = 'it is larger than the size limit in Settings';
  if (declared > maxBytes) throw new Error(tooBig);
  const blob = await res.blob();
  if (blob.size > maxBytes) throw new Error(tooBig);
  let name = '';
  const cd = res.headers.get('content-disposition') || '';
  const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  if (m) { try { name = decodeURIComponent(m[1]); } catch (e) { name = m[1]; } }
  const rec = { url, threadKey, blob, type: type || blob.type, size: blob.size, name, savedAt: Date.now() };
  await TKDB.put('files', rec);
  TKFolder.fileSaved(await getSettings(), Object.assign({ nameHint }, rec));
}

/* ---------- messages from content script, popup and library ---------- */

async function handle(msg, sender) {
  switch (msg.type) {
    case 'getSettings':
      return getSettings();

    case 'savePage': {
      const settings = await getSettings();
      const result = await TKDB.savePage(msg);
      // Only real saves (new or changed pages) reach here, so only those are written to the folder.
      if (msg.parsed) TKFolder.pageSaved(settings, msg.parsed.threadKey, msg.parsed.page, msg.snapshot);
      else TKFolder.otherPageSaved(settings, msg.url, msg.snapshot);
      if (!msg.parsed && msg.forum) TKFolder.forumsChanged(settings, null);
      if (msg.parsed && settings.saveFiles) await enqueueFiles(msg.parsed, settings);
      if (sender && sender.tab) paintBadge(sender.tab.id, true, msg.parsed ? String(result.posts) : '✓');
      return result;
    }

    case 'checkPage': {
      // Before the page sends its full copy: has anything changed since it was last saved?
      const settings = await getSettings();
      const rec = await TKDB.unchangedPage(msg.pageUrl, msg.fingerprint, settings.snapshots);
      if (!rec) return { unchanged: false };
      await TKDB.touchPage(msg.pageUrl, msg.parsed);
      // Retry any images that failed to download last time (already-saved ones are skipped).
      if (msg.parsed && settings.saveFiles) await enqueueFiles(msg.parsed, settings);
      if (sender && sender.tab) paintBadge(sender.tab.id, true, msg.parsed ? String(msg.parsed.posts.length) : '✓');
      return { unchanged: true, savedAt: rec.savedAt };
    }

    case 'tabState': {
      // From a content script as its page loads. Firefox clears the badge on navigation, so repaint it.
      const tabId = sender && sender.tab ? sender.tab.id : msg.tabId;
      const on = tabId == null ? false : await isTabOn(tabId);
      if (tabId != null) paintBadge(tabId, on);
      return { on, settings: await getSettings() };
    }

    case 'getTabOn':
      return isTabOn(msg.tabId);

    case 'setTabOn':
      return setTabOn(msg.tabId, !!msg.on);

    case 'getBookmarks': {
      const list = await TKDB.getAll('bookmarks', 'threadKey', msg.threadKey);
      return list;
    }

    case 'setBookmark': {
      const existing = await TKDB.get('bookmarks', msg.bookmark.key);
      const b = Object.assign({ createdAt: Date.now() }, existing || {}, msg.bookmark, { updatedAt: Date.now() });
      await TKDB.put('bookmarks', b);
      TKFolder.bookmarksChanged(await getSettings(), b.threadKey);
      return b;
    }

    case 'removeBookmark': {
      const old = await TKDB.get('bookmarks', msg.key);
      await TKDB.remove('bookmarks', msg.key);
      TKFolder.bookmarksChanged(await getSettings(), old && old.threadKey);
      return true;
    }

    case 'bookmarksChanged': // the library changed bookmarks itself
      TKFolder.bookmarksChanged(await getSettings(), msg.threadKey || null);
      return true;

    /* ---- data folder ---- */
    case 'folderStatus':
      return Object.assign(TKFolder.status(), { mode: TKFolder.target(await getSettings()) });

    case 'folderWriteAll':
      // Runs in the background; the library polls folderStatus for progress.
      TKFolder.writeAll(await getSettings()).catch((e) => console.warn('Thread Keeper: write all failed', e));
      return true;

    case 'folderRebuild':
      return TKFolder.rebuildFromFolder(await getSettings());

    case 'helperHello':
      return TKFolder.helper('hello');

    case 'helperPickFolder':
      return TKFolder.helper('pickFolder', { start: msg.start || '' });

    case 'helperOpenFolder': {
      const st = await getSettings();
      return TKFolder.helper('openFolder', { root: st.helperFolder, path: msg.path || '' });
    }

    case 'getTags': {
      const all = await TKDB.getAll('bookmarks');
      const tags = new Set();
      all.forEach((b) => (b.tags || []).forEach((t) => tags.add(t)));
      return Array.from(tags).sort((a, b) => a.localeCompare(b));
    }

    case 'forumsChanged': // the library pinned a thread or read forum lists out of older saved pages
      await TKFolder.forumsChanged(await getSettings(), null);
      return true;

    case 'openLibrary':
      await openLibrary(msg.hash);
      return true;

    case 'stats':
      return Object.assign(await TKDB.counts(), { downloading: queue.length + running, failed: failed.size });

    case 'filesProgress': // a page asks how its own images and attachments are doing
      return filesProgress(msg.urls || []);

    case 'missingFiles':
      return missingFiles(msg.threadKey || null, !!msg.fetch);

    default:
      return undefined;
  }
}

async function openLibrary(hash) {
  const base = browser.runtime.getURL('library/library.html');
  const url = base + (hash ? '#' + hash : '');
  // Reuse an open library tab rather than opening another one.
  const tabs = (await browser.tabs.query({})).filter((t) => t.url && t.url.startsWith(base));
  if (tabs.length) {
    await browser.tabs.update(tabs[0].id, { active: true, url });
    await browser.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await browser.tabs.create({ url });
  }
}

browser.runtime.onMessage.addListener((msg, sender) => handle(msg, sender));

browser.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') openLibrary('welcome');
});
