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

function enqueueFiles(parsed, settings) {
  const items = [];
  const nameHints = new Map(); // attachment address → its file name, for the data folder
  for (const p of parsed.posts) {
    for (const url of p.images) items.push(url);
    for (const a of p.attachments) {
      items.push(a.url);
      nameHints.set(a.url, a.name);
      if (a.thumb) items.push(a.thumb);
    }
  }
  const urls = Array.from(new Set(items)).filter((u) => /^https?:/.test(u) && !queued.has(u));
  if (!urls.length) return;
  TKDB.hasFiles(urls).then((have) => {
    for (const url of urls) {
      if (have.has(url) || queued.has(url)) continue;
      queued.add(url);
      queue.push({ url, threadKey: parsed.threadKey, nameHint: nameHints.get(url) || '', maxBytes: settings.maxFileMB * 1024 * 1024 });
    }
    pump();
  });
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.shift();
    running++;
    download(job)
      .catch((e) => console.warn('Thread Keeper: could not save', job.url, e.message))
      .finally(() => {
        queued.delete(job.url);
        running--;
        setTimeout(pump, PAUSE_MS);
      });
  }
}

async function download({ url, threadKey, nameHint, maxBytes }) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  // A login page or error page instead of the file: don't keep it.
  if (type === 'text/html') throw new Error('got a web page, not a file');
  const declared = parseInt(res.headers.get('content-length') || '0', 10);
  if (declared > maxBytes) throw new Error('larger than the size limit');
  const blob = await res.blob();
  if (blob.size > maxBytes) throw new Error('larger than the size limit');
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
      if (msg.parsed && settings.saveFiles) enqueueFiles(msg.parsed, settings);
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
      if (msg.parsed && settings.saveFiles) enqueueFiles(msg.parsed, settings);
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

    case 'openLibrary':
      await openLibrary(msg.hash);
      return true;

    case 'stats':
      return Object.assign(await TKDB.counts(), { downloading: queue.length + running });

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
