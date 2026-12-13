/* Thread Keeper: library page (search, threads, offline reader, table of contents, saved pages, settings). */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const DEFAULT_SETTINGS = {
  autoAllTabs: false, sites: ['diyaudio.com'], snapshots: true, saveFiles: true, maxFileMB: 15,
  folderMode: 'off', downloadsSubfolder: 'ThreadKeeper', helperFolder: '',
};

const state = {
  posts: [],
  postsLoadedAt: 0,
  threads: new Map(),
  bookmarks: new Map(),
  results: [],
  shown: 0,
  objectUrls: [],
};

/* ---------- helpers ---------- */

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDate(iso, withTime) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return withTime ? d.toLocaleString() : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

function download(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function safeName(s) {
  return String(s || 'thread').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'thread';
}

function readerHash(threadKey, page, postId) {
  return '#reader/' + encodeURIComponent(threadKey) + '/' + page + (postId ? '/' + postId : '');
}

function revokeObjectUrls() {
  state.objectUrls.forEach((u) => URL.revokeObjectURL(u));
  state.objectUrls = [];
}

async function getSettings() {
  const { settings } = await browser.storage.local.get('settings');
  return Object.assign({}, DEFAULT_SETTINGS, settings || {});
}

/* ---------- data loading ---------- */

async function loadMeta() {
  const [threads, bookmarks] = await Promise.all([TKDB.getAll('threads'), TKDB.getAll('bookmarks')]);
  state.threads = new Map(threads.map((t) => [t.threadKey, t]));
  state.bookmarks = new Map(bookmarks.map((b) => [b.key, b]));
  const counts = await TKDB.counts();
  $('#totals').textContent = `${counts.threads} threads · ${counts.posts.toLocaleString()} posts · ${counts.bookmarks} bookmarks`;
}

async function loadPosts(force) {
  if (!force && state.posts.length && Date.now() - state.postsLoadedAt < 5000) return;
  // The slim search copies (no formatted bodies), so large libraries stay light in memory.
  const posts = await TKDB.getAll('search');
  for (const p of posts) {
    p._hay = (p.text + '\n' + (p.attNames || '')).toLowerCase();
    p._author = (p.author || '').toLowerCase();
  }
  state.posts = posts;
  state.postsLoadedAt = Date.now();
}

function threadTitle(threadKey) {
  const t = state.threads.get(threadKey);
  return (t && t.title) || threadKey;
}

function fillThreadSelect(select, opts = {}) {
  const current = select.value;
  select.textContent = '';
  if (opts.all) select.append(el('option', { value: '' }, opts.all));
  const threads = Array.from(state.threads.values()).sort((a, b) => (b.lastVisited || 0) - (a.lastVisited || 0));
  const keys = new Set(threads.map((t) => t.threadKey));
  for (const t of threads) select.append(el('option', { value: t.threadKey }, t.title || t.threadKey));
  // Threads known only from imported bookmarks
  for (const b of state.bookmarks.values()) {
    if (!keys.has(b.threadKey)) {
      keys.add(b.threadKey);
      select.append(el('option', { value: b.threadKey }, b.threadTitle || b.threadKey));
    }
  }
  if (current && keys.has(current)) select.value = current;
}

/* ---------- bookmark dialog ---------- */

function editBookmark(post) {
  return new Promise((resolve) => {
    const dlg = $('#bm-dialog');
    const existing = state.bookmarks.get(post.key);
    $('#bm-title').textContent = `#${post.postNumber || '?'} by ${post.author}`;
    $('#bm-tags').value = existing ? (existing.tags || []).join(', ') : '';
    $('#bm-note').value = existing ? existing.note || '' : '';
    $('#bm-remove').hidden = !existing;
    const dl = $('#bm-taglist');
    dl.textContent = '';
    const tags = new Set();
    state.bookmarks.forEach((b) => (b.tags || []).forEach((t) => tags.add(t)));
    Array.from(tags).sort().forEach((t) => dl.append(el('option', { value: t })));
    dlg.returnValue = '';
    dlg.onclose = async () => {
      const action = dlg.returnValue;
      if (action === 'save') {
        const b = Object.assign({ createdAt: Date.now() }, existing || {}, {
          key: post.key,
          host: post.host,
          postId: post.postId,
          postNumber: post.postNumber,
          threadKey: post.threadKey,
          threadTitle: post.threadTitle,
          threadUrl: (state.threads.get(post.threadKey) || {}).url,
          page: post.page,
          author: post.author,
          datetime: post.datetime,
          url: post.url,
          excerpt: (post.text || post.excerpt || '').slice(0, 400),
          tags: Array.from(new Set($('#bm-tags').value.split(',').map((t) => t.trim()).filter(Boolean))),
          note: $('#bm-note').value.trim(),
          updatedAt: Date.now(),
        });
        await TKDB.put('bookmarks', b);
        state.bookmarks.set(b.key, b);
        browser.runtime.sendMessage({ type: 'bookmarksChanged', threadKey: b.threadKey });
      } else if (action === 'remove') {
        await TKDB.remove('bookmarks', post.key);
        state.bookmarks.delete(post.key);
        browser.runtime.sendMessage({ type: 'bookmarksChanged', threadKey: post.threadKey });
      }
      resolve(action);
    };
    dlg.showModal();
    $('#bm-tags').focus();
  });
}

function starButton(post, onChange) {
  const btn = el('button', { class: 'star-btn', type: 'button' });
  const paint = () => {
    const b = state.bookmarks.get(post.key);
    btn.textContent = b ? '★' : '☆';
    btn.classList.toggle('on', !!b);
    btn.title = b ? 'Edit bookmark' : 'Bookmark this post';
  };
  paint();
  btn.addEventListener('click', async () => {
    const action = await editBookmark(post);
    paint();
    if (action && action !== 'cancel' && onChange) onChange();
  });
  return btn;
}

/* ---------- search ---------- */

function parseQuery(q) {
  const out = { terms: [], phrases: [], authors: [], tags: [], exclude: [] };
  const re = /(-?)(?:(\w+):)?(?:"([^"]+)"|(\S+))/g;
  let m;
  while ((m = re.exec(q))) {
    const neg = m[1] === '-';
    const field = (m[2] || '').toLowerCase();
    const value = (m[3] || m[4] || '').toLowerCase();
    if (!value) continue;
    if (field === 'author' || field === 'by') out.authors.push(value);
    else if (field === 'tag') out.tags.push(value);
    else if (neg) out.exclude.push(value);
    else if (m[3]) out.phrases.push(value);
    else if (field) out.terms.push((field + ':' + value));
    else out.terms.push(value);
  }
  return out;
}

function countOcc(hay, needle) {
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1 && n < 20) { n++; i = hay.indexOf(needle, i + needle.length); }
  return n;
}

function runSearch() {
  const q = parseQuery($('#q').value.trim());
  const threadKey = $('#f-thread').value;
  const onlyBm = $('#f-bm').checked;
  const withAtt = $('#f-att').checked;
  const withImg = $('#f-img').checked;
  const sort = $('#f-sort').value;
  const needles = [...q.terms, ...q.phrases];
  const empty = !needles.length && !q.authors.length && !q.tags.length;

  const results = [];
  for (const p of state.posts) {
    if (threadKey && p.threadKey !== threadKey) continue;
    const bm = state.bookmarks.get(p.key);
    if (onlyBm && !bm) continue;
    if (withAtt && !p.attCount) continue;
    if (withImg && !p.imgCount) continue;
    if (q.authors.length && !q.authors.some((a) => p._author.includes(a))) continue;
    if (q.tags.length && !(bm && q.tags.every((t) => (bm.tags || []).some((bt) => bt.toLowerCase().includes(t))))) continue;
    if (q.exclude.some((x) => p._hay.includes(x))) continue;
    const bmText = bm ? ((bm.note || '') + ' ' + (bm.tags || []).join(' ')).toLowerCase() : '';
    let score = 0;
    let ok = true;
    for (const n of needles) {
      const c = countOcc(p._hay, n) + 3 * countOcc(bmText, n) + (p._author.includes(n) ? 2 : 0);
      if (!c) { ok = false; break; }
      score += c;
    }
    if (!ok) continue;
    if (bm) score += 2;
    results.push({ p, score });
  }

  const byDate = (a, b) => (a.p.datetime || '').localeCompare(b.p.datetime || '') || (a.p.postNumber || 0) - (b.p.postNumber || 0);
  if (sort === 'oldest' || (empty && sort === 'relevance')) results.sort(byDate);
  else if (sort === 'newest') results.sort((a, b) => byDate(b, a));
  else results.sort((a, b) => b.score - a.score || byDate(a, b));

  state.results = results;
  state.shown = 0;
  state.needles = needles;
  $('#results').textContent = '';
  const total = state.posts.length;
  $('#search-summary').textContent = total
    ? `${results.length.toLocaleString()} of ${total.toLocaleString()} saved posts`
    : 'Nothing saved yet. Open a thread on diyAudio and Thread Keeper saves each page you read. See Help for a short guide.';
  showMoreResults();
}

/** Text around the first match, with every match wrapped in <mark>. Returns DOM nodes. */
function snippet(text, needles) {
  const lower = text.toLowerCase();
  let pos = -1;
  for (const n of needles) {
    const i = lower.indexOf(n);
    if (i !== -1 && (pos === -1 || i < pos)) pos = i;
  }
  const len = 320;
  let start = pos === -1 ? 0 : Math.max(0, pos - 100);
  if (start > 0) {
    const sp = text.indexOf(' ', start);
    if (sp !== -1 && sp - start < 20) start = sp + 1;
  }
  const s = (start > 0 ? '…' : '') + text.slice(start, start + len) + (start + len < text.length ? '…' : '');
  const frag = document.createDocumentFragment();
  if (!needles.length) { frag.append(s); return frag; }
  const re = new RegExp(needles.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (!m[0]) { re.lastIndex++; continue; }
    frag.append(s.slice(last, m.index), el('mark', {}, m[0]));
    last = m.index + m[0].length;
  }
  frag.append(s.slice(last));
  return frag;
}

function showMoreResults() {
  const list = $('#results');
  const next = state.results.slice(state.shown, state.shown + 50);
  for (const { p } of next) {
    const bm = state.bookmarks.get(p.key);
    const li = el('li', { class: 'result' });
    const meta = el('div', { class: 'result-meta' },
      starButton(p, () => runSearch()),
      el('a', { href: readerHash(p.threadKey, p.page, p.postId) }, el('strong', {}, `#${p.postNumber || '?'}`)),
      el('span', {}, p.author),
      el('span', {}, fmtDate(p.datetime)),
      $('#f-thread').value ? null : el('span', {}, threadTitle(p.threadKey)),
      el('span', {}, `page ${p.page}`),
      p.attCount ? el('span', {}, `📎 ${p.attCount}`) : null,
      p.imgCount ? el('span', {}, `🖼 ${p.imgCount}`) : null,
      bm ? (bm.tags || []).map((t) => el('span', { class: 'tag' }, t)) : null,
      el('a', { href: p.url, target: '_blank', rel: 'noopener' }, 'on forum ↗'),
    );
    li.append(meta);
    if (bm && bm.note) li.append(el('div', { class: 'post-note' }, bm.note));
    li.append(el('p', { class: 'result-snippet' }, snippet(p.text || '(no text, e.g. only a picture or attachment)', state.needles)));
    list.append(li);
  }
  state.shown += next.length;
  $('#more').hidden = state.shown >= state.results.length;
}

/* ---------- threads ---------- */

/**
 * "Get missing images & files": downloads images and attachments of saved posts that aren't saved yet
 * (still queued when Firefox closed, or failed), straight from the saved posts, without revisiting pages.
 */
function missingButton(threadKey) {
  const msg = el('span', { class: 'muted missing-msg', role: 'status' });
  const btn = el('button', {
    type: 'button',
    class: 'missing-btn',
    onclick: async () => {
      btn.disabled = true;
      msg.textContent = 'Checking…';
      try {
        const r = await browser.runtime.sendMessage({ type: 'missingFiles', threadKey, fetch: true });
        if (!r.saveFiles) { msg.textContent = 'Saving images and files is switched off in Settings.'; return; }
        if (!r.missing) { msg.textContent = '✓ Nothing missing: all images and files are saved.'; return; }
        // Wait for the downloads, then check again
        for (;;) {
          const s = await browser.runtime.sendMessage({ type: 'stats' });
          if (!s.downloading) break;
          msg.textContent = `Getting ${r.missing} missing file${r.missing > 1 ? 's' : ''}… ${s.downloading} still to go (you can leave this page).`;
          await new Promise((res) => setTimeout(res, 1000));
        }
        const after = await browser.runtime.sendMessage({ type: 'missingFiles', threadKey, fetch: false });
        msg.textContent = after.missing
          ? `Saved ${r.missing - after.missing} of ${r.missing}. ${after.missing} couldn't be saved${after.reasons.length ? ' because ' + after.reasons.join('; ') : ''}.`
          : (r.missing > 1 ? `✓ Done: all ${r.missing} missing files saved.` : '✓ Done: the missing file was saved.');
      } catch (e) {
        msg.textContent = 'Something went wrong: ' + e.message;
      } finally {
        btn.disabled = false;
      }
    },
  }, threadKey ? 'Get missing images & files' : 'Get missing images & files for all threads');
  return el('span', { class: 'missing' }, btn, msg);
}

async function renderThreads() {
  await loadPosts();
  const box = $('#thread-list');
  box.textContent = '';
  if (state.threads.size) box.append(el('div', { class: 'toolbar' }, missingButton(null)));
  const threads = Array.from(state.threads.values()).sort((a, b) => (b.lastVisited || 0) - (a.lastVisited || 0));
  if (!threads.length) {
    box.append(el('div', { class: 'empty' }, 'No threads saved yet. Visit a thread on one of your sites (see Settings) and it appears here.'));
    return;
  }
  const postCounts = new Map();
  state.posts.forEach((p) => postCounts.set(p.threadKey, (postCounts.get(p.threadKey) || 0) + 1));
  const bmCounts = new Map();
  state.bookmarks.forEach((b) => bmCounts.set(b.threadKey, (bmCounts.get(b.threadKey) || 0) + 1));

  for (const t of threads) {
    const have = new Set(t.pages || []);
    const last = Math.max(t.lastPage || 1, ...have);
    const card = el('div', { class: 'thread-card' },
      el('h3', {}, t.title || t.threadKey),
      el('div', { class: 'muted' },
        `${have.size} of ${last} pages saved · ${(postCounts.get(t.threadKey) || 0).toLocaleString()} posts · ${bmCounts.get(t.threadKey) || 0} bookmarks · last visited ${fmtDate(new Date(t.lastVisited).toISOString(), true)}`),
    );
    const cov = el('div', { class: 'coverage' });
    if (last <= 3000) {
      for (let i = 1; i <= last; i++) {
        const href = have.has(i) ? readerHash(t.threadKey, i) : t.url + (i > 1 ? 'page-' + i : '');
        cov.append(el('a', {
          href,
          class: have.has(i) ? 'have' : '',
          title: `Page ${i}${have.has(i) ? ' (saved)' : ' (not saved: opens on the forum)'}`,
          target: have.has(i) ? null : '_blank',
          rel: have.has(i) ? null : 'noopener',
        }));
      }
    }
    const first = Math.min(...have);
    card.append(cov, el('div', { class: 'actions' },
      have.size ? el('a', { href: readerHash(t.threadKey, first) }, el('button', { type: 'button' }, 'Read offline')) : null,
      el('button', { type: 'button', onclick: () => { state.pendingThread = t.threadKey; location.hash = '#search'; } }, 'Search this thread'),
      el('a', { href: '#contents/' + encodeURIComponent(t.threadKey) }, el('button', { type: 'button' }, 'Contents')),
      have.size ? el('a', { href: '#ask/' + encodeURIComponent(t.threadKey) }, el('button', { type: 'button' }, 'Ask an AI')) : null,
      have.size ? missingButton(t.threadKey) : null,
      el('a', { href: t.url, target: '_blank', rel: 'noopener' }, el('button', { type: 'button' }, 'Open on forum ↗')),
      el('button', {
        type: 'button',
        class: 'danger',
        onclick: async () => {
          if (!confirm(`Delete the saved pages, posts and files of “${t.title}”? Your bookmarks are kept.`)) return;
          await TKDB.deleteThread(t.threadKey);
          await loadMeta();
          await loadPosts(true);
          renderThreads();
        },
      }, 'Delete saved copy'),
    ));
    box.append(card);
  }
}

/* ---------- forum indexes ---------- */

let forumState = { indexes: [], key: null, pins: [] };

/** Older saved copies of forum list pages (saved before Thread Keeper read them): read their threads now. */
async function scanOldForumPages() {
  const todo = (await TKDB.getAll('pages')).filter((p) => !p.forumChecked !== 2 && !p.threadKey && p.hasSnapshot && /\/forums\//.test(p.url));
  let found = 0;
  for (const p of todo) {
    let forum = null;
    try {
      const snap = await TKDB.get('snapshots', p.url);
      if (snap) forum = TKDB.forumRecord(TKParse.parseForum(new DOMParser().parseFromString(snap.html, 'text/html'), p.url));
    } catch (e) { forum = null; }
    const rec = Object.assign({}, p, { forumChecked: 2 });
    if (forum) {
      Object.assign(rec, { forum, forumKey: forum.forumKey, title: forum.forumName + (forum.page > 1 ? ' · list page ' + forum.page : '') });
      found++;
    }
    await TKDB.put('pages', rec);
  }
  if (found) browser.runtime.sendMessage({ type: 'forumsChanged' }).catch(() => {});
  return found;
}

async function loadForums() {
  await scanOldForumPages();
  forumState.indexes = (await TKDB.forumIndexes()).sort((a, b) => b.threads.size - a.threads.size);
  forumState.pins = (await browser.storage.local.get('forumPins')).forumPins || [];
  if (!currentForum()) {
    forumState.key = (forumState.indexes[0] || {}).forumKey || null;
  }
}

async function renderForums(key) {
  await scanOldForumPages();
  forumState.indexes = (await TKDB.forumIndexes()).sort((a, b) => b.threads.size - a.threads.size);
  forumState.pins = (await browser.storage.local.get('forumPins')).forumPins || [];
  const pick = $('#forum-pick');
  pick.textContent = '';
  forumState.indexes.forEach((ix) => pick.append(el('option', { value: ix.forumKey }, `${ix.forumName} (${ix.threads.size})`)));
  $('#forum-pick-label').hidden = forumState.indexes.length < 2;
  forumState.key = forumState.indexes.some((ix) => ix.forumKey === key) ? key : (forumState.indexes[0] || {}).forumKey || null;
  pick.value = forumState.key || '';
  drawForum();
}

/** All threads of a forum index, pinned first, then sorted as chosen (default: most viewed). */
function forumSorted(ix, sortBy) {
  const pins = new Set(forumState.pins);
  const time = (iso) => (iso ? Date.parse(iso) || 0 : 0);
  const by = {
    views: (x, y) => (y.views || 0) - (x.views || 0) || (y.replies || 0) - (x.replies || 0),
    replies: (x, y) => (y.replies || 0) - (x.replies || 0),
    latest: (x, y) => time(y.lastPost) - time(x.lastPost),
    started: (x, y) => time(y.started) - time(x.started),
    title: (x, y) => x.title.localeCompare(y.title),
  }[sortBy || 'views'] || (() => 0);
  return Array.from(ix.threads.values()).sort((x, y) => (pins.has(y.threadKey) - pins.has(x.threadKey)) || by(x, y));
}

function currentForum() {
  return forumState.indexes.find((ix) => ix.forumKey === forumState.key) || null;
}

function drawForum() {
  const ix = currentForum();
  const body = $('#forum-body');
  body.textContent = '';
  if (!ix) {
    $('#forum-summary').textContent = '';
    body.append(el('tr', {}, el('td', { colspan: 7, class: 'empty' },
      'No forum index yet. With Thread Keeper on, open a subforum’s list of threads on diyAudio (for example Pass Labs, sorted by views) and page through it: every list page you open adds its threads here, one line each.')));
    return;
  }
  const all = forumSorted(ix, $('#forum-sort').value);
  const find = $('#forum-find').value.trim().toLowerCase();
  const rows = find ? all.filter((t) => (t.title + ' ' + (t.prefix || '') + ' ' + (t.starter || '')).toLowerCase().includes(find)) : all;
  const pins = new Set(forumState.pins);

  const lastList = Math.max(0, ...ix.listPages.map((l) => l.lastPage || 0));
  const seen = new Set(ix.listPages.map((l) => (l.order || '') + '|' + l.page)).size;
  $('#forum-summary').replaceChildren(
    ix.section ? ix.section + ' › ' + ix.forumName + ': ' : '',
    `${all.length.toLocaleString()} threads from ${seen} list page${seen === 1 ? '' : 's'} you've opened`,
    lastList ? ` (the forum's list has ${lastList.toLocaleString()} pages; open more to add their threads)` : '',
    find ? ` · showing ${rows.length.toLocaleString()}` : '',
    ' · ',
    el('a', { href: ix.forumUrl, target: '_blank', rel: 'noopener' }, 'Open the forum ↗'));

  // One line per thread.
  for (const t of rows.slice(0, 2000)) {
    const st = state.threads.get(t.threadKey);
    const have = st ? (st.pages || []).slice().sort((x, y) => x - y) : [];
    const pinned = pins.has(t.threadKey);
    const tip = [t.title, t.started ? 'started ' + fmtDate(t.started) : '', `${t.lastPage} page${t.lastPage === 1 ? '' : 's'}`, t.sticky ? 'sticky' : ''].filter(Boolean).join(' · ');
    body.append(el('tr', { class: pinned ? 'pinned' : '' },
      el('td', {}, el('button', {
        type: 'button', class: 'pin' + (pinned ? ' on' : ''), title: pinned ? 'Unpin' : 'Pin to the top',
        onclick: async () => {
          const set = new Set(forumState.pins);
          if (set.has(t.threadKey)) set.delete(t.threadKey); else set.add(t.threadKey);
          forumState.pins = Array.from(set);
          await browser.storage.local.set({ forumPins: forumState.pins });
          browser.runtime.sendMessage({ type: 'forumsChanged' }).catch(() => {});
          drawForum();
        },
      }, pinned ? '★' : '☆')),
      el('td', { class: 'title', title: tip },
        t.prefix ? el('span', { class: 'tag' }, t.prefix) : null, t.prefix ? ' ' : null,
        have.length
          ? el('a', { href: readerHash(t.threadKey, have[0]) }, t.title)
          : el('a', { href: t.url, target: '_blank', rel: 'noopener' }, t.title + ' ↗')),
      el('td', { class: 'who' }, t.starter || ''),
      el('td', { class: 'num' }, TKFormat.shortCount(t.replies)),
      el('td', { class: 'num' }, TKFormat.shortCount(t.views)),
      el('td', { class: 'date' }, t.lastPost ? fmtDate(t.lastPost) : ''),
      el('td', { class: 'date' }, have.length
        ? el('a', { href: readerHash(t.threadKey, have[0]), title: 'Read your saved copy' }, `${have.length} of ${Math.max(t.lastPage || 1, (st && st.lastPage) || 1)}`)
        : ''),
    ));
  }
  if (rows.length > 2000) body.append(el('tr', {}, el('td', { colspan: 7, class: 'muted' }, 'Showing the first 2,000. Use the find box to narrow down.')));
}

function downloadForum() {
  const ix = currentForum();
  if (!ix) return;
  const bm = new Map();
  state.bookmarks.forEach((b) => bm.set(b.threadKey, (bm.get(b.threadKey) || 0) + 1));
  download(safeName(ix.forumName + ' index') + '.html', TKFormat.forumIndexHtml(ix, state.threads, bm, forumState.pins, false), 'text/html');
}

/* ---------- about and updates ---------- */

const RELEASES_API = 'https://api.github.com/repos/AudioFanMan/thread-keeper/releases/latest';
const RELEASES_PAGE = 'https://github.com/AudioFanMan/thread-keeper/releases';

/** -1, 0 or 1: compares version numbers such as "0.2.5" and "0.2.10". */
function compareVersions(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

async function renderAbout() {
  const mine = browser.runtime.getManifest().version;
  $('#about-version').textContent = mine;
  const box = $('#about-update');
  box.className = 'about-box';
  box.replaceChildren(el('span', { class: 'muted' }, 'Checking for a newer version…'));
  let rel;
  try {
    const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error('GitHub answered ' + res.status);
    rel = await res.json();
  } catch (e) {
    box.classList.add('warn');
    box.replaceChildren(
      el('strong', {}, 'Couldn’t check for updates right now.'), ' ',
      el('span', { class: 'muted' }, 'GitHub can’t be reached (are you offline?). You can look on the '),
      el('a', { href: RELEASES_PAGE, target: '_blank', rel: 'noopener' }, 'releases page'), el('span', { class: 'muted' }, ' instead.'));
    return;
  }
  const latest = String(rel.tag_name || '').replace(/^v/, '');
  const xpi = (rel.assets || []).find((a) => /\.xpi$/i.test(a.name || ''));
  if (!latest || compareVersions(latest, mine) <= 0) {
    box.classList.add('ok');
    box.replaceChildren(el('strong', {}, '✓ You’re up to date.'), ' ', el('span', { class: 'muted' }, 'Checked just now.'));
    return;
  }
  const title = String(rel.name || '').replace(/^Thread Keeper\s*/i, '').replace(/^v?[\d.]+\s*:\s*/, '');
  const notes = rel.html_url || RELEASES_PAGE;
  box.classList.add('avail');
  box.replaceChildren(
    el('p', {}, el('strong', {}, `Version ${latest} is available.`)),
    el('p', { class: 'muted' }, title ? `What’s new: ${title} · ` : '', el('a', { href: notes, target: '_blank', rel: 'noopener' }, 'all the changes')),
    xpi
      ? el('button', { type: 'button', class: 'primary', onclick: () => browser.tabs.create({ url: xpi.browser_download_url }) }, `Install version ${latest}`)
      : el('a', { href: notes, target: '_blank', rel: 'noopener' }, el('button', { type: 'button', class: 'primary' }, `Get version ${latest}`)),
    el('p', { class: 'muted' }, 'Firefox asks you to confirm; click ', el('strong', {}, 'Add'), '. Your library stays as it is. If nothing happens, use the ',
      el('a', { href: notes, target: '_blank', rel: 'noopener' }, 'release page'), '.'));
}

/* ---------- offline reader ---------- */

function sanitizeInto(container, html, fileMap) {
  const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
  const root = doc.body.firstElementChild;
  root.querySelectorAll('script, style, iframe, object, embed, form, input, button, link, meta, base').forEach((n) => n.remove());
  for (const node of root.querySelectorAll('*')) {
    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'style' && /expression|url\(/i.test(attr.value)) node.removeAttribute(attr.name);
      else if ((name === 'href' || name === 'src') && /^\s*(javascript|data):/i.test(attr.value) && node.tagName !== 'IMG') node.removeAttribute(attr.name);
    }
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
      const f = fileMap.get(node.getAttribute('href'));
      if (f) node.setAttribute('href', f);
    }
    if (node.tagName === 'IMG') {
      const f = fileMap.get(node.getAttribute('src'));
      if (f) node.setAttribute('src', f);
      node.setAttribute('loading', 'lazy');
    }
  }
  container.replaceChildren(...Array.from(root.childNodes).map((n) => document.importNode(n, true)));
}

async function renderReader(threadKey, page, postId) {
  revokeObjectUrls();
  const head = $('#reader-head');
  const box = $('#reader-posts');
  const foot = $('#reader-foot');
  box.textContent = 'Loading…';
  const t = state.threads.get(threadKey);
  const posts = await TKDB.postsOnPage(threadKey, page);
  const pages = t ? t.pages || [] : [];
  const last = t ? Math.max(t.lastPage || 1, ...pages) : page;
  const idx = pages.indexOf(page);
  const prev = idx > 0 ? pages[idx - 1] : null;
  const next = idx !== -1 && idx < pages.length - 1 ? pages[idx + 1] : null;
  const onlineUrl = t ? t.url + (page > 1 ? 'page-' + page : '') : '#';

  const nav = () => {
    const select = el('select', { onchange: (e) => { location.hash = readerHash(threadKey, +e.target.value); } },
      pages.map((p) => el('option', { value: p, selected: p === page }, `Page ${p}`)));
    return el('div', { class: 'reader-nav' },
      el('button', { type: 'button', disabled: prev == null, onclick: () => { location.hash = readerHash(threadKey, prev); } }, '← Previous saved page'),
      select,
      el('span', { class: 'muted' }, `of ${last} (${pages.length} saved)`),
      el('button', { type: 'button', disabled: next == null, onclick: () => { location.hash = readerHash(threadKey, next); } }, 'Next saved page →'),
      el('a', { href: onlineUrl, target: '_blank', rel: 'noopener' }, 'This page on the forum ↗'),
      el('a', { href: '#contents/' + encodeURIComponent(threadKey) }, 'Contents'),
    );
  };
  head.replaceChildren(el('h2', {}, t ? t.title : threadKey), nav());
  foot.replaceChildren(nav());

  if (!posts.length) {
    box.replaceChildren(el('div', { class: 'empty' }, 'This page is not saved. ', el('a', { href: onlineUrl, target: '_blank', rel: 'noopener' }, 'Open it on the forum'), ' to save it.'));
    return;
  }

  // Saved images and attachments for this page
  const urls = [];
  posts.forEach((p) => {
    (p.images || []).forEach((u) => urls.push(u));
    (p.attachments || []).forEach((a) => { urls.push(a.url); if (a.thumb) urls.push(a.thumb); });
  });
  const files = await TKDB.getFiles(Array.from(new Set(urls)));
  const { fileFailures = {} } = await browser.storage.local.get('fileFailures');
  const fileMap = new Map();
  files.forEach((rec, url) => {
    const obj = URL.createObjectURL(rec.blob);
    state.objectUrls.push(obj);
    fileMap.set(url, obj);
  });

  const frag = document.createDocumentFragment();
  for (const p of posts) {
    const bm = state.bookmarks.get(p.key);
    const article = el('article', { class: 'post', id: 'post-' + p.postId });
    const rerenderNote = () => renderReader(threadKey, page, p.postId);
    article.append(el('div', { class: 'post-head' },
      el('span', { class: 'num' }, `#${p.postNumber || '?'}`),
      el('strong', {}, p.author),
      el('span', { class: 'muted' }, fmtDate(p.datetime, true)),
      bm ? (bm.tags || []).map((tg) => el('span', { class: 'tag' }, tg)) : null,
      el('span', { class: 'right' },
        p.reactions ? el('span', { class: 'muted', title: p.reactions }, '👍') : null,
        el('a', { href: p.url, target: '_blank', rel: 'noopener' }, 'on forum ↗'),
        starButton(p, rerenderNote)),
    ));
    if (bm && bm.note) article.append(el('div', { class: 'post-note' }, bm.note));
    const body = el('div', { class: 'post-body' });
    sanitizeInto(body, p.html || esc(p.text), fileMap);
    article.append(body);
    if (p.attachments && p.attachments.length) {
      const att = el('div', { class: 'attachments' });
      for (const a of p.attachments) {
        const local = fileMap.get(a.url);
        const thumb = (a.thumb && fileMap.get(a.thumb)) || (local && /\.(png|jpe?g|gif|webp)$/i.test(a.name) ? local : null);
        att.append(el('a', { href: local || a.url, target: '_blank', rel: 'noopener', download: local && !thumb ? a.name : null },
          thumb ? el('img', { src: thumb, alt: '' }) : el('span', {}, '📎'),
          el('span', {}, a.name),
          local ? el('span', { class: 'offline' }, 'saved')
            : fileFailures[a.url]
              ? el('span', { class: 'not-saved', title: 'Use “Get missing images & files” on the Threads page to try again' }, '⚠ not saved: ' + fileFailures[a.url].reason)
              : el('span', { class: 'muted' }, 'not saved yet: online only')));
      }
      article.append(att);
    }
    frag.append(article);
  }
  box.replaceChildren(frag);

  if (postId) {
    const target = document.getElementById('post-' + postId);
    if (target) {
      target.classList.add('highlight');
      target.scrollIntoView({ block: 'start' });
    }
  } else {
    window.scrollTo(0, 0);
  }
}

/* ---------- table of contents ---------- */

function tocData(threadKey) {
  const list = Array.from(state.bookmarks.values()).filter((b) => b.threadKey === threadKey);
  const groups = new Map();
  for (const b of list) {
    const tags = b.tags && b.tags.length ? b.tags : ['Untagged'];
    for (const t of tags) {
      if (!groups.has(t)) groups.set(t, []);
      groups.get(t).push(b);
    }
  }
  const ordered = Array.from(groups.entries()).sort((a, b) => {
    if (a[0] === 'Untagged') return 1;
    if (b[0] === 'Untagged') return -1;
    return a[0].localeCompare(b[0]);
  });
  ordered.forEach(([, items]) => items.sort((a, b) => (a.postNumber || 0) - (b.postNumber || 0)));
  return { list, groups: ordered };
}

function renderContents(threadKey) {
  const select = $('#toc-thread');
  fillThreadSelect(select);
  if (threadKey) select.value = threadKey;
  const key = select.value;
  const box = $('#toc');
  box.textContent = '';
  $('#toc-msg').textContent = '';
  if (!key) {
    box.append(el('div', { class: 'empty' }, 'No threads yet.'));
    return;
  }
  const { list, groups } = tocData(key);
  if (!list.length) {
    box.append(el('div', { class: 'empty' }, 'No bookmarks in this thread yet. Click ☆ on a post, on the forum or in the reader, to add one.'));
    return;
  }
  for (const [tag, items] of groups) {
    box.append(el('div', { class: 'toc-group' },
      el('h3', {}, `${tag} (${items.length})`),
      el('ol', {}, items.map((b) => el('li', {},
        el('a', { href: readerHash(b.threadKey, b.page, b.postId) }, `#${b.postNumber || '?'}`), ' ',
        el('strong', {}, b.author), ' ',
        el('span', { class: 'muted' }, fmtDate(b.datetime)), ' ',
        el('a', { href: b.url, target: '_blank', rel: 'noopener' }, '↗'), ' — ',
        b.note ? el('span', { class: 'toc-note' }, b.note) : el('span', { class: 'toc-excerpt' }, (b.excerpt || '').slice(0, 160) + ((b.excerpt || '').length > 160 ? '…' : '')),
      ))),
    ));
  }
}

function tocHtml(threadKey) {
  const { groups } = tocData(threadKey);
  const title = threadTitle(threadKey);
  const t = state.threads.get(threadKey);
  const sections = groups.map(([tag, items]) => `
  <h2>${esc(tag)}</h2>
  <ol>${items.map((b) => `
    <li><a href="${esc(b.url)}">#${esc(b.postNumber || '?')}</a> <strong>${esc(b.author)}</strong> <span class="d">${esc(fmtDate(b.datetime))}</span> — ${b.note ? esc(b.note) : '<span class="x">' + esc((b.excerpt || '').slice(0, 200)) + '</span>'}</li>`).join('')}
  </ol>`).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Index: ${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:860px;margin:30px auto;padding:0 20px;color:#1f2933}
h1{font-size:24px}h2{font-size:18px;border-bottom:1px solid #d9e0e6;padding-bottom:4px;margin-top:28px}
li{margin:5px 0}.d{color:#61707d;font-size:14px}.x{color:#61707d}a{color:#2f5d8a}</style></head>
<body><h1>Index: ${esc(title)}</h1>
<p>${t && t.url ? `<a href="${esc(t.url)}">Thread on the forum</a> · ` : ''}Made with Thread Keeper on ${esc(new Date().toLocaleDateString())}</p>
${sections}
</body></html>`;
}

function tocBBCode(threadKey) {
  const { groups } = tocData(threadKey);
  const lines = [`[B]Index: ${threadTitle(threadKey)}[/B]`, ''];
  for (const [tag, items] of groups) {
    lines.push(`[B]${tag}[/B]`, '[LIST]');
    for (const b of items) {
      const desc = b.note || (b.excerpt || '').replace(/\s+/g, ' ').slice(0, 120);
      lines.push(`[*][URL='${b.url}']#${b.postNumber || '?'}[/URL] ${b.author}${b.datetime ? ' (' + b.datetime.slice(0, 10) + ')' : ''} — ${desc}`);
    }
    lines.push('[/LIST]', '');
  }
  return lines.join('\n');
}

/* ---------- saved pages and snapshots ---------- */

let pagesCache = [];

async function renderPages() {
  pagesCache = (await TKDB.getAll('pages')).sort((a, b) => b.savedAt - a.savedAt);
  drawPages();
}

function drawPages() {
  const f = $('#pages-filter').value.trim().toLowerCase();
  const rows = pagesCache.filter((p) => !f || (p.title || '').toLowerCase().includes(f) || p.url.toLowerCase().includes(f));
  $('#pages-count').textContent = `${rows.length.toLocaleString()} pages`;
  const body = $('#pages-body');
  body.textContent = '';
  for (const p of rows.slice(0, 1000)) {
    body.append(el('tr', {},
      el('td', {},
        el('div', {}, (p.title || '(untitled)') + (p.page ? ` · page ${p.page}` : '')),
        el('div', { class: 'url' }, p.url)),
      el('td', {},
        fmtDate(new Date(p.savedAt).toISOString(), true),
        p.checkedAt && p.checkedAt - p.savedAt > 60000
          ? el('div', { class: 'muted', title: 'You visited again; nothing had changed, so it was not saved again.' }, 'unchanged when checked ' + fmtDate(new Date(p.checkedAt).toISOString()))
          : null),
      el('td', {}, p.postCount || ''),
      el('td', {}, fmtSize(p.size)),
      el('td', {},
        p.threadKey ? el('a', { href: readerHash(p.threadKey, p.page) }, 'Reader') : null, ' ',
        p.forumKey ? el('a', { href: '#forums/' + encodeURIComponent(p.forumKey) }, 'Forum index') : null, ' ',
        p.hasSnapshot ? el('a', { href: '#snapshot/' + encodeURIComponent(p.url) }, 'Full page') : null, ' ',
        el('a', { href: p.url, target: '_blank', rel: 'noopener' }, 'Online ↗')),
    ));
  }
  if (rows.length > 1000) body.append(el('tr', {}, el('td', { colspan: 5, class: 'muted' }, 'Showing the newest 1,000. Use the filter to narrow down.')));
}

async function renderSnapshot(url) {
  const rec = await TKDB.get('snapshots', url);
  const meta = await TKDB.get('pages', url);
  const frame = $('#snapshot-frame');
  $('#snapshot-head').replaceChildren(
    el('strong', {}, meta ? meta.title : url),
    el('span', { class: 'muted' }, meta ? 'saved ' + fmtDate(new Date(meta.savedAt).toISOString(), true) : ''),
    meta && meta.threadKey ? el('a', { href: readerHash(meta.threadKey, meta.page) }, 'Open in reader') : null,
    el('a', { href: url, target: '_blank', rel: 'noopener' }, 'Open the live page ↗'),
    el('span', { class: 'muted' }, 'The page’s own style and images load only when you are online; use the reader for offline images.'),
  );
  frame.srcdoc = rec ? rec.html : '<p style="font-family:sans-serif">No full-page copy was saved for this page.</p>';
}

/* ---------- settings ---------- */

async function renderSettings() {
  const s = await getSettings();
  $('#s-autoall').checked = s.autoAllTabs;
  $('#s-sites').value = s.sites.join('\n');
  $('#s-snapshots').checked = s.snapshots;
  $('#s-files').checked = s.saveFiles;
  $('#s-maxmb').value = s.maxFileMB;
  const counts = await TKDB.counts();
  let usage = '';
  if (navigator.storage && navigator.storage.estimate) {
    const est = await navigator.storage.estimate();
    usage = ` · about ${fmtSize(est.usage)} used`;
  }
  $('#storage-info').textContent = `${counts.threads} threads, ${counts.pages} pages, ${counts.posts.toLocaleString()} posts, ${counts.bookmarks} bookmarks, ${counts.files} images and attachments${usage}.`;
  $('#archive-estimate').textContent = usage ? `Roughly the size of your saved data (${usage.replace(/^ · about | used$/g, '')}).` : '';
  renderFolderSettings(s);
}

/* ---------- data folder ---------- */

function folderModeChosen() {
  const r = document.querySelector('input[name="folder-mode"]:checked');
  return r ? r.value : 'off';
}

function showFolderOptions() {
  const mode = folderModeChosen();
  $$('.folder-opts').forEach((d) => { d.hidden = d.dataset.for !== mode; });
  $('#f-rebuild').disabled = mode !== 'helper';
  if (mode === 'helper') checkHelper();
}

async function renderFolderSettings(s) {
  const mode = s.folderMode || 'off';
  const radio = document.querySelector(`input[name="folder-mode"][value="${mode}"]`);
  if (radio) radio.checked = true;
  $('#f-subfolder').value = s.downloadsSubfolder || 'ThreadKeeper';
  $('#f-helperfolder').value = s.helperFolder || '';
  showFolderOptions();
}

async function checkHelper() {
  const el = $('#helper-status');
  if (!(await browser.permissions.contains({ permissions: ['nativeMessaging'] }))) {
    el.className = 'muted';
    el.textContent = 'Firefox will ask for permission to talk to the helper when you choose a folder or save this setting.';
    return false;
  }
  try {
    const h = await browser.runtime.sendMessage({ type: 'helperHello' });
    el.className = 'helper-ok';
    el.textContent = `✓ Thread Keeper Helper ${h.version} is installed (${h.os}).`;
    if (!$('#f-helperfolder').value && h.defaultFolder) $('#f-helperfolder').placeholder = h.defaultFolder;
    return true;
  } catch (e) {
    el.className = 'helper-missing';
    el.textContent = 'The Thread Keeper Helper isn’t installed, or Firefox can’t find it. See “How to install the Thread Keeper Helper” below.';
    return false;
  }
}

async function saveSettingsPatch(patch) {
  const { settings } = await browser.storage.local.get('settings');
  await browser.storage.local.set({ settings: Object.assign({}, settings || {}, patch) });
}

let folderPoll = null;
function watchFolderProgress(label) {
  clearInterval(folderPoll);
  const el = $('#folder-progress');
  folderPoll = setInterval(async () => {
    const st = await browser.runtime.sendMessage({ type: 'folderStatus' });
    if (st.queued) el.textContent = `${label}: ${st.written.toLocaleString()} files written, ${st.queued.toLocaleString()} waiting…`;
    else {
      el.textContent = st.lastError ? 'Some files could not be written: ' + st.lastError : `Done: the folder is up to date (${st.written.toLocaleString()} files written this session).`;
      clearInterval(folderPoll);
    }
  }, 700);
}

/* ---------- routing ---------- */

async function route() {
  let hash = location.hash.slice(1);
  if (!hash) hash = (await TKDB.counts()).posts ? 'search' : 'welcome';
  const [view, ...rest] = hash.split('/');
  $$('.view').forEach((v) => v.classList.remove('active'));
  $$('.top nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view || (view === 'reader' && a.dataset.view === 'threads') || (view === 'snapshot' && a.dataset.view === 'pages')));
  const section = $('#view-' + view) || $('#view-search');
  section.classList.add('active');
  await loadMeta();

  switch (view) {
    case 'threads': await renderThreads(); break;
    case 'forums': await renderForums(rest[0] ? decodeURIComponent(rest[0]) : null); break;
    case 'reader': await renderReader(decodeURIComponent(rest[0] || ''), parseInt(rest[1] || '1', 10), rest[2]); break;
    case 'contents': renderContents(rest[0] ? decodeURIComponent(rest[0]) : null); break;
    case 'pages': await renderPages(); break;
    case 'snapshot': await renderSnapshot(decodeURIComponent(rest.join('/'))); break;
    case 'settings': await renderSettings(); break;
    case 'ask': await loadForums(); renderAsk(rest[0] ? decodeURIComponent(rest[0]) : null); break;
    case 'welcome': window.scrollTo(0, 0); break;
    case 'about': await renderAbout(); break;
    default:
      fillThreadSelect($('#f-thread'), { all: 'All threads' });
      if (state.pendingThread) { $('#f-thread').value = state.pendingThread; state.pendingThread = null; }
      await loadPosts();
      runSearch();
      $('#q').focus();
  }
}


/* ---------- ask an AI ---------- */

const AI_HELP = {
  claude: {
    words: 100000,
    link: ['Open Claude ↗', 'https://claude.ai/new'],
    tip: 'In a Claude chat, attach the file(s) with the + button, then ask your question. For a thread you ask about often, add the files to a Claude Project instead, so every chat in it can use them.',
  },
  chatgpt: {
    words: 60000,
    link: ['Open ChatGPT ↗', 'https://chatgpt.com/'],
    tip: 'In a ChatGPT chat, attach the file(s) with the + button, then ask. You can also add them to a ChatGPT Project.',
  },
  gemini: {
    words: 300000,
    link: ['Open Gemini ↗', 'https://gemini.google.com/app'],
    tip: 'In Gemini, attach the file(s) with the + button, then ask. Gemini accepts very long files, so the parts can be bigger.',
  },
  other: {
    words: 20000,
    link: null,
    tip: 'The file is plain Markdown text, which any AI can read. If yours can’t take files, use Copy and paste each part into the chat, one at a time.',
  },
};

function askScope() { return ($('input[name="ask-scope"]:checked') || {}).value || 'thread'; }
function askTarget() { return ($('input[name="ask-target"]:checked') || {}).value || 'claude'; }

function askShowScope() {
  const scope = askScope();
  $$('#ask-form .ask-sub').forEach((d) => { d.hidden = d.dataset.for !== scope; });
}

function askThreadInfo() {
  const t = state.threads.get($('#ask-thread').value);
  if (!t) { $('#ask-thread-info').textContent = 'No saved threads yet.'; return; }
  const pages = (t.pages || []).slice().sort((a, b) => a - b);
  const last = Math.max(t.lastPage || 1, ...pages);
  $('#ask-from').max = last;
  $('#ask-to').max = last;
  const from = parseInt($('#ask-from').value, 10) || 1;
  const to = parseInt($('#ask-to').value, 10) || last;
  const inRange = pages.filter((p) => p >= from && p <= to).length;
  $('#ask-thread-info').textContent = `${inRange} of ${to - from + 1} pages in this range are saved`;
}

function askSetThread(key) {
  const t = state.threads.get(key);
  if (!t) return;
  $('#ask-thread').value = key;
  const pages = t.pages || [];
  $('#ask-from').value = pages.length ? Math.min(...pages) : 1;
  $('#ask-to').value = Math.max(t.lastPage || 1, ...pages);
  askThreadInfo();
}

function askTargetChanged() {
  const h = AI_HELP[askTarget()];
  $('#ask-words').value = h.words;
  const tip = $('#ask-target-tip');
  tip.textContent = h.tip + ' ';
  if (h.link) tip.append(el('a', { href: h.link[1], target: '_blank', rel: 'noopener' }, h.link[0]));
}

/** The suggested request for a forum's list; adds a Nelson Pass list when he started any of the threads. */
function forumQuestion(ix) {
  if (!ix) return '';
  const np = Array.from(ix.threads.values()).some((t) => t.starter === 'Nelson Pass');
  return 'Make a table of contents for these threads, grouped by topic (for example by amplifier or project), with each thread’s link.'
    + (np ? ' Then add a separate list of all the threads started by Nelson Pass.' : '');
}

function askForumInfo() {
  const sel = $('#ask-forum');
  const keep = sel.value || forumState.key;
  sel.replaceChildren(...forumState.indexes.map((ix) => el('option', { value: ix.forumKey }, `${ix.forumName} (${ix.threads.size} threads)`)));
  if (!forumState.indexes.length) sel.append(el('option', { value: '' }, 'None yet: open a subforum’s list of threads on the forum first'));
  else sel.value = forumState.indexes.some((ix) => ix.forumKey === keep) ? keep : forumState.indexes[0].forumKey;
}

function askForum() {
  return forumState.indexes.find((ix) => ix.forumKey === $('#ask-forum').value) || null;
}

function renderAsk(threadKey) {
  fillThreadSelect($('#ask-thread'));
  // Only threads with saved pages can be exported whole
  $$('#ask-thread option').forEach((o) => { if (!state.threads.has(o.value)) o.remove(); });
  fillThreadSelect($('#ask-bm-thread'), { all: 'All threads' });
  const tags = new Set();
  state.bookmarks.forEach((b) => (b.tags || []).forEach((t) => tags.add(t)));
  $('#ask-tags').textContent = '';
  Array.from(tags).sort().forEach((t) => $('#ask-tags').append(el('option', { value: t })));
  if (threadKey && state.threads.has(threadKey)) {
    $('input[name="ask-scope"][value="thread"]').checked = true;
    askSetThread(threadKey);
  } else if (!state.askReady) askSetThread($('#ask-thread').value);
  state.askReady = true;
  const q = $('#q').value.trim();
  $('#ask-search-info').textContent = state.results.length
    ? `${state.results.length.toLocaleString()} posts${q ? ` found for “${q}”` : ''}. Change them on the Search page.`
    : 'Search first (on the Search page), then come back here.';
  askForumInfo();
  if (state.askForum) {
    state.askForum = false;
    $('input[name="ask-scope"][value="forum"]').checked = true;
    $('#ask-forum').value = forumState.key;
    $('#ask-question').value = forumQuestion(currentForum());
  }
  if (!$('#ask-target-tip').textContent) askTargetChanged();
  askShowScope();
  askThreadInfo();
}

const byThreadAndNumber = (a, b) => String(a.threadKey).localeCompare(String(b.threadKey))
  || (a.postNumber || 0) - (b.postNumber || 0) || (a.datetime || '').localeCompare(b.datetime || '');

/** Full posts (with formatted text) for the chosen scope, plus a title and a description for the AI. */
async function askCollect() {
  const scope = askScope();
  if (scope === 'thread') {
    const key = $('#ask-thread').value;
    const t = state.threads.get(key);
    if (!t) throw new Error('Choose a thread.');
    let from = parseInt($('#ask-from').value, 10) || 1;
    let to = parseInt($('#ask-to').value, 10) || from;
    if (from > to) [from, to] = [to, from];
    const pages = (t.pages || []).filter((p) => p >= from && p <= to).sort((a, b) => a - b);
    if (!pages.length) throw new Error('None of those pages are saved yet.');
    const posts = [];
    for (const page of pages) posts.push(...await TKDB.postsOnPage(key, page));
    const last = Math.max(t.lastPage || 1, ...(t.pages || []));
    const range = from === 1 && to >= last ? 'the forum thread' : `pages ${from} to ${to} of the forum thread`;
    const gaps = pages.length < to - from + 1 ? ` (${pages.length} of those ${to - from + 1} pages; the rest were not saved)` : '';
    return { title: t.title || key, scope: `${range} “${t.title}”${gaps}`, posts };
  }
  if (scope === 'bookmarks') {
    const key = $('#ask-bm-thread').value;
    const tag = $('#ask-bm-tag').value.trim().toLowerCase();
    const list = Array.from(state.bookmarks.values())
      .filter((b) => (!key || b.threadKey === key) && (!tag || (b.tags || []).some((t) => t.toLowerCase() === tag)));
    if (!list.length) throw new Error('No bookmarks match.');
    const posts = [];
    for (const b of list) {
      // A bookmark imported without its post still has its excerpt
      posts.push((await TKDB.get('posts', b.key)) || {
        key: b.key, threadKey: b.threadKey, threadTitle: b.threadTitle, postNumber: b.postNumber, author: b.author,
        datetime: b.datetime, url: b.url, text: b.excerpt || '',
      });
    }
    posts.sort(byThreadAndNumber);
    const title = key ? 'Bookmarks in ' + threadTitle(key) : 'My bookmarked posts';
    return { title, scope: `posts I bookmarked${tag ? ` with the tag “${tag}”` : ''}${key ? ` in the thread “${threadTitle(key)}”` : ''}`, posts };
  }
  if (scope === 'forum') {
    const ix = askForum();
    if (!ix) throw new Error('No forum list yet: open a subforum’s list of threads on the forum first.');
    return { title: ix.forumName, posts: [], index: { ix, rows: forumSorted(ix, 'views') } };
  }
  if (!state.results.length) throw new Error('Search first, on the Search page.');
  const posts = [];
  for (const r of state.results) {
    const full = await TKDB.get('posts', r.p.key);
    if (full) posts.push(full);
  }
  posts.sort(byThreadAndNumber);
  const q = $('#q').value.trim();
  return { title: 'Search ' + (q || 'results'), scope: `posts found by searching my saved threads${q ? ` for “${q}”` : ''}`, posts };
}

async function makeAskFiles() {
  const msg = $('#ask-msg');
  const out = $('#ask-out');
  out.textContent = '';
  msg.textContent = 'Collecting posts…';
  let picked;
  try {
    picked = await askCollect();
  } catch (e) {
    msg.textContent = e.message;
    return;
  }
  const target = askTarget();
  const parts = [];
  if (picked.index) {
    parts.push(TKFormat.forumAiIndex({ ix: picked.index.ix, rows: picked.index.rows, question: $('#ask-question').value }));
  }
  if (!picked.index || picked.posts.length) {
    parts.push(...TKFormat.aiExport({
      target,
      title: picked.title,
      scope: picked.scope,
      posts: picked.posts,
      bookmarks: state.bookmarks,
      question: $('#ask-question').value,
      wordsPerPart: Math.max(1000, parseInt($('#ask-words').value, 10) || AI_HELP[target].words),
    }));
  }
  const words = parts.reduce((n, p) => n + p.words, 0);
  const who = TKFormat.AI_TARGETS[target].label;
  msg.textContent = (picked.index ? `${picked.index.rows.length.toLocaleString()} thread${picked.index.rows.length === 1 ? '' : 's'}${picked.posts.length ? ' and ' : ''}` : '')
    + (picked.index && !picked.posts.length ? '' : `${picked.posts.length.toLocaleString()} posts`) + `, about ${words.toLocaleString()} words, in ${parts.length} file${parts.length > 1 ? 's' : ''} for ${who}.`;
  const list = el('ol', { class: 'ask-parts' });
  for (const part of parts) {
    const status = el('span', { class: 'muted' });
    list.append(el('li', {},
      el('span', { class: 'name' }, part.name),
      el('span', { class: 'muted' }, `${part.words.toLocaleString()} words`),
      el('button', { type: 'button', onclick: () => download(part.name, part.text, 'text/markdown') }, 'Download'),
      el('button', {
        type: 'button',
        onclick: async () => {
          await navigator.clipboard.writeText(part.text);
          status.textContent = 'Copied';
        },
      }, 'Copy'),
      status));
  }
  const all = parts.length > 1
    ? el('button', { type: 'button', class: 'primary', onclick: () => parts.forEach((p, i) => setTimeout(() => download(p.name, p.text, 'text/markdown'), i * 400)) }, `Download all ${parts.length} files`)
    : null;
  const steps = el('div', { class: 'ask-steps' },
    el('p', {}, parts.length > 1
      ? `Give ${who} all ${parts.length} files in the same chat (attach them together if you can), then ask.`
      : `Give ${who} this file, then ask.`),
    words > 150000 && target !== 'gemini'
      ? el('p', { class: 'muted' }, 'That’s a lot of text for one chat. If the AI says it’s too long, choose fewer pages, or use bookmarks or a search to pick the posts that matter.')
      : null);
  out.append(list, all || '', steps);
}

/* ---------- wiring ---------- */

function wire() {
  $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  let timer;
  $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 250); });
  ['#f-thread', '#f-sort', '#f-bm', '#f-att', '#f-img'].forEach((s) => $(s).addEventListener('change', runSearch));
  $('#more').addEventListener('click', showMoreResults);

  $('#forum-pick').addEventListener('change', (e) => { location.hash = '#forums/' + encodeURIComponent(e.target.value); });
  $('#forum-ask').addEventListener('click', () => { state.askForum = true; location.hash = '#ask'; });
  $('#ask-forum').addEventListener('change', () => { $('#ask-question').value = forumQuestion(askForum()); });
  $('#forum-find').addEventListener('input', drawForum);
  $('#forum-sort').addEventListener('change', drawForum);
  $('#forum-download').addEventListener('click', downloadForum);
  $('#toc-thread').addEventListener('change', (e) => { location.hash = '#contents/' + encodeURIComponent(e.target.value); });
  $('#toc-export-html').addEventListener('click', () => {
    const key = $('#toc-thread').value;
    if (key) download('index-' + safeName(threadTitle(key)) + '.html', tocHtml(key), 'text/html');
  });
  $('#toc-copy-bbcode').addEventListener('click', async () => {
    const key = $('#toc-thread').value;
    if (!key) return;
    await navigator.clipboard.writeText(tocBBCode(key));
    $('#toc-msg').textContent = 'Copied. Paste it into a forum post.';
  });

  $('#pages-filter').addEventListener('input', drawPages);

  $$('input[name="ask-scope"]').forEach((r) => r.addEventListener('change', askShowScope));
  $$('input[name="ask-target"]').forEach((r) => r.addEventListener('change', askTargetChanged));
  $('#ask-thread').addEventListener('change', (e) => askSetThread(e.target.value));
  ['#ask-from', '#ask-to'].forEach((s) => $(s).addEventListener('input', askThreadInfo));
  $('#ask-form').addEventListener('submit', (e) => { e.preventDefault(); makeAskFiles(); });

  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sites = $('#s-sites').value.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    await saveSettingsPatch({
      autoAllTabs: $('#s-autoall').checked,
      sites,
      snapshots: $('#s-snapshots').checked,
      saveFiles: $('#s-files').checked,
      maxFileMB: Math.max(1, parseInt($('#s-maxmb').value, 10) || 15),
    });
    $('#settings-msg').textContent = 'Saved. Reload open forum tabs for the change to apply there.';
  });

  $$('input[name="folder-mode"]').forEach((r) => r.addEventListener('change', showFolderOptions));

  // Firefox only shows its permission question if asked straight from the click, before any waiting.
  const askPermission = (mode) => (mode === 'downloads' || mode === 'helper'
    ? browser.permissions.request({ permissions: [mode === 'downloads' ? 'downloads' : 'nativeMessaging'] })
    : Promise.resolve(true));

  $('#folder-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = folderModeChosen();
    const granted = await askPermission(mode);
    const msg = $('#folder-msg');
    if (!granted) { msg.textContent = 'Firefox permission was not given, so the setting was not changed.'; return; }
    const folder = $('#f-helperfolder').value.trim();
    if (mode === 'helper' && !folder) { msg.textContent = 'Choose or type a folder first.'; return; }
    if (mode === 'helper' && !(await checkHelper())) { msg.textContent = 'Install the helper first (see below).'; return; }
    const before = await getSettings();
    await saveSettingsPatch({
      folderMode: mode,
      downloadsSubfolder: ($('#f-subfolder').value.trim() || 'ThreadKeeper').replace(/[\\/:*?"<>|]+/g, '-'),
      helperFolder: folder,
    });
    const changed = mode !== 'off' && (before.folderMode !== mode || (mode === 'helper' && before.helperFolder !== folder));
    msg.textContent = mode === 'off' ? 'Saved. No data folder is kept.' : 'Saved.';
    if (changed && confirm('Write your whole library to the new folder now? After this, only new and changed pages are written.')) {
      await browser.runtime.sendMessage({ type: 'folderWriteAll' });
      watchFolderProgress('Writing the library');
    }
  });

  $('#f-pick').addEventListener('click', async () => {
    const granted = await browser.permissions.request({ permissions: ['nativeMessaging'] });
    if (!granted) return;
    if (!(await checkHelper())) return;
    try {
      const r = await browser.runtime.sendMessage({ type: 'helperPickFolder', start: $('#f-helperfolder').value });
      if (r && r.path) $('#f-helperfolder').value = r.path;
    } catch (err) {
      $('#folder-msg').textContent = 'Could not open the folder chooser: ' + err.message + '. You can type the path instead.';
    }
  });

  $('#f-open').addEventListener('click', async () => {
    try { await browser.runtime.sendMessage({ type: 'helperOpenFolder' }); } catch (err) { $('#folder-msg').textContent = err.message; }
  });

  $('#f-writeall').addEventListener('click', async () => {
    const s = await getSettings();
    if (!s.folderMode || s.folderMode === 'off') { $('#folder-progress').textContent = 'Choose a data folder above first.'; return; }
    await browser.runtime.sendMessage({ type: 'folderWriteAll' });
    watchFolderProgress('Writing the library');
  });

  $('#f-rebuild').addEventListener('click', async () => {
    if (!confirm('Rebuild the library from the folder? Pages, posts, files and bookmarks found there are added to what Thread Keeper already has.')) return;
    $('#folder-progress').textContent = 'Reading the folder…';
    try {
      const r = await browser.runtime.sendMessage({ type: 'folderRebuild' });
      $('#folder-progress').textContent = `Rebuilt: ${r.threads} threads, ${r.pages} pages, ${r.posts.toLocaleString()} posts, ${r.files} files, ${r.bookmarks} bookmarks.`;
      await loadMeta();
      await loadPosts(true);
      await renderSettings();
    } catch (err) {
      $('#folder-progress').textContent = 'Could not rebuild: ' + err.message;
    }
  });

  $('#export-bookmarks').addEventListener('click', async () => {
    download('thread-keeper-bookmarks-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(await TKDB.exportData(false), null, 1), 'application/json');
  });
  $('#export-full').addEventListener('click', async () => {
    $('#backup-msg').textContent = 'Preparing…';
    download('thread-keeper-backup-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify(await TKDB.exportData(true)), 'application/json');
    $('#backup-msg').textContent = '';
  });
  $('#export-archive').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const msg = $('#backup-msg');
    msg.textContent = 'Preparing the backup…';
    try {
      const zip = await TKDB.exportArchive((n, total) => {
        msg.textContent = `Packing ${n.toLocaleString()} of ${total.toLocaleString()} items…`;
      });
      download('thread-keeper-full-backup-' + new Date().toISOString().slice(0, 10) + '.zip', zip);
      msg.textContent = `Backup ready (${fmtSize(zip.size)}). Firefox is saving it to your downloads.`;
    } catch (err) {
      msg.textContent = 'Could not make the backup: ' + err.message;
    }
    btn.disabled = false;
  });

  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const msg = $('#backup-msg');
    try {
      let r;
      if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
        msg.textContent = 'Reading the backup…';
        r = await TKDB.importArchive(file, (n, total) => {
          msg.textContent = `Restoring ${n.toLocaleString()} of ${total.toLocaleString()} pages and files…`;
        });
        msg.textContent = `Imported ${r.bookmarks} bookmarks, ${r.threads} threads, ${r.pages} pages, ${r.posts.toLocaleString()} posts and ${r.files} images and attachments.`;
      } else {
        msg.textContent = 'Importing…';
        r = await TKDB.importData(JSON.parse(await file.text()));
        msg.textContent = `Imported ${r.bookmarks} bookmarks, ${r.threads} threads, ${r.posts.toLocaleString()} posts.`;
      }
      await loadMeta();
      await loadPosts(true);
      await renderSettings();
    } catch (err) {
      msg.textContent = 'Could not import: ' + err.message;
    }
    e.target.value = '';
  });
  $('#clear-all').addEventListener('click', async () => {
    if (!confirm('Delete ALL saved pages, posts, files and bookmarks? This cannot be undone. Export your bookmarks first if you want to keep them.')) return;
    await TKDB.clearAll();
    state.posts = [];
    await route();
  });

  window.addEventListener('hashchange', route);
}

wire();
route();
