/* Thread Keeper: content script. Saves the page you are reading and adds bookmark buttons to posts. */
(function () {
  'use strict';
  if (window.top !== window) return;
  if (window.__threadKeeperLoaded) return;
  window.__threadKeeperLoaded = true;

  const api = browser;
  let status = { saved: false, on: false, reason: 'Thread Keeper is off in this tab' };
  let bookmarks = new Map();
  let tagList = [];

  function onSite(sites) {
    const host = location.hostname.toLowerCase();
    return sites.some((s) => {
      s = String(s).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
      return s && (host === s || host.endsWith('.' + s));
    });
  }

  function isChallengePage() {
    return /validating browser|just a moment|attention required|checking your browser/i.test(document.title);
  }

  function snapshot() {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('script, iframe, object, embed, link[rel="preload"], link[rel="modulepreload"], .tk-star, .tk-star-li, .tk-star-box, .tk-pop, .tk-toast, .tk-libbtn')
      .forEach((n) => n.remove());
    clone.querySelectorAll('img[data-src]').forEach((img) => img.setAttribute('src', img.getAttribute('data-src')));
    let head = clone.querySelector('head');
    if (!head) { head = document.createElement('head'); clone.prepend(head); }
    head.querySelectorAll('base').forEach((b) => b.remove());
    const base = document.createElement('base');
    base.href = location.href;
    head.prepend(base);
    return '<!DOCTYPE html>\n' + clone.outerHTML;
  }

  /** A short code that changes when the posts on the page change (text, edits, attachments). */
  async function fingerprintOf(parsed, forum) {
    const basis = parsed
      ? JSON.stringify(parsed.posts.map((p) => [p.postId, p.html, p.attachments.map((a) => a.url)]))
      : forum ? JSON.stringify(forum.threads)
      : (document.body ? document.body.textContent.replace(/\s+/g, ' ') : '');
    const bytes = new TextEncoder().encode(basis);
    if (window.crypto && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Plain-http pages have no crypto.subtle: two FNV-1a hashes instead.
    let a = 0x811c9dc5, b = 0x01000193 ^ bytes.length;
    for (const x of bytes) {
      a = Math.imul(a ^ x, 0x01000193) >>> 0;
      b = Math.imul(b ^ x, 0x01000193 + 2) >>> 0;
    }
    return 'f' + a.toString(16) + b.toString(16);
  }

  function fmtDay(ms) {
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /** Save the page, unless it's already saved and unchanged. `force` always saves a fresh copy. */
  async function capture(settings, force) {
    if (isChallengePage()) {
      status = { saved: false, reason: 'the site is showing a browser check; reload once it passes' };
      return status;
    }
    const parsed = TKParse.parse(document, location.href);
    // A subforum's list of threads: one line per thread goes into that forum's index.
    const forum = parsed ? null : TKParse.parseForum(document, location.href);
    const pageUrl = parsed ? parsed.pageUrl : location.href.split('#')[0];
    const fingerprint = await fingerprintOf(parsed, forum);
    const fileUrls = parsed && settings.saveFiles ? TKParse.fileUrls(parsed.posts).urls : [];
    const where = parsed ? `Page ${parsed.page}${parsed.lastPage > 1 ? ' of ' + parsed.lastPage : ''}`
      : forum ? `${forum.forumName} list page ${forum.page}` : 'This page';

    let check = { unchanged: false };
    if (!force) check = await api.runtime.sendMessage({ type: 'checkPage', pageUrl, fingerprint, parsed });

    if (check.unchanged) {
      status = { saved: true, unchanged: true, savedAt: check.savedAt };
      toast(`${where} already saved, no changes since ${fmtDay(check.savedAt)}`, parsed, fileUrls, forum);
    } else {
      const result = await api.runtime.sendMessage({
        type: 'savePage',
        url: location.href,
        title: document.title,
        host: location.hostname,
        parsed,
        forum,
        fingerprint,
        snapshot: settings.snapshots ? snapshot() : null,
      });
      status = { saved: true, unchanged: false, posts: result.posts };
      toast(parsed ? `Saved page ${parsed.page}${parsed.lastPage > 1 ? ' of ' + parsed.lastPage : ''} · ${result.posts} posts`
        : forum ? `Added ${forum.threads.length} threads to your ${forum.forumName} index (list page ${forum.page} of ${forum.lastPage})`
        : 'Page saved', parsed, fileUrls, forum);
    }
    if (forum) Object.assign(status, { forum: forum.forumName, page: forum.page, lastPage: forum.lastPage, threads: forum.threads.length });
    if (parsed) {
      Object.assign(status, { posts: parsed.posts.length, thread: parsed.threadTitle, page: parsed.page, lastPage: parsed.lastPage });
      addLibraryButton(parsed);
      try {
        status.stars = await addStars(parsed);
      } catch (e) {
        status.stars = 0;
        console.error('Thread Keeper: could not add bookmark buttons', e);
      }
    }
    return status;
  }

  /* ---------- small on-page notice ---------- */

  function openLibrary(hash) {
    api.runtime.sendMessage({ type: 'openLibrary', hash: hash || '' });
  }

  let toastTimer = null;
  let filesTimer = null;
  let filesBusy = null; // this page's file addresses while some are still saving

  function toast(text, parsed, fileUrls, forum) {
    // A later note (e.g. "Bookmark saved") keeps showing the file progress
    if (fileUrls === undefined && filesBusy) fileUrls = filesBusy;
    document.querySelectorAll('.tk-toast').forEach((n) => n.remove());
    clearTimeout(toastTimer);
    clearInterval(filesTimer);
    const el = document.createElement('div');
    el.className = 'tk-toast';
    el.append('★ Thread Keeper: ' + text + ' ');
    const files = document.createElement('span');
    files.className = 'tk-toast-files';
    el.append(files);
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'tk-toast-link';
    link.textContent = 'Open library';
    link.addEventListener('click', () => openLibrary(parsed ? 'threads' : forum ? 'forums/' + encodeURIComponent(forum.forumKey) : 'pages'));
    el.append(link);
    document.body.appendChild(el);

    // Stays while this page's images and attachments are saving, and while the pointer is over it.
    let hovering = false;
    let busy = false;
    const hideSoon = () => {
      clearTimeout(toastTimer);
      if (hovering || busy) return;
      toastTimer = setTimeout(() => {
        el.classList.add('tk-toast--hide');
        setTimeout(() => el.remove(), 700);
      }, 4000);
    };
    el.addEventListener('mouseenter', () => { hovering = true; clearTimeout(toastTimer); el.classList.remove('tk-toast--hide'); });
    el.addEventListener('mouseleave', () => { hovering = false; hideSoon(); });

    if (fileUrls && fileUrls.length) {
      const check = async () => {
        let p;
        try {
          p = await api.runtime.sendMessage({ type: 'filesProgress', urls: fileUrls });
        } catch (e) {
          return;
        }
        if (!p) return;
        if (p.pending) {
          busy = true;
          filesBusy = fileUrls;
          files.textContent = `· ${p.pending} file${p.pending > 1 ? 's' : ''} still saving… `;
          files.dataset.state = 'busy';
          return;
        }
        clearInterval(filesTimer);
        busy = false;
        filesBusy = null;
        if (p.failed) {
          files.textContent = `· ${p.failed} file${p.failed > 1 ? 's' : ''} couldn't be saved (${p.reasons.join('; ')}) `;
          files.dataset.state = 'failed';
        } else {
          files.textContent = '· ✓ all files saved ';
          files.dataset.state = 'done';
        }
        hideSoon();
      };
      busy = true;
      check();
      filesTimer = setInterval(check, 1000);
    } else {
      hideSoon();
    }
  }

  /* ---------- library button (always visible on saved thread pages) ---------- */

  function addLibraryButton(parsed) {
    if (document.querySelector('.tk-libbtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tk-libbtn';
    btn.textContent = '★ Thread Keeper library';
    btn.title = 'Search, bookmarks and the table of contents for this thread';
    btn.addEventListener('click', () => openLibrary('threads'));
    document.body.appendChild(btn);
  }

  /* ---------- bookmark buttons ---------- */

  function isShown(node) {
    if (!node || !node.isConnected) return false;
    const r = node.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const cs = getComputedStyle(node);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.2;
  }

  /** Put the button in the post's header, next to the post number; fall back to the top of the post. */
  function placeStar(postEl, btn) {
    const spots = [
      () => {
        const ul = postEl.querySelector('.message-attribution-opposite');
        if (!ul) return null;
        const li = document.createElement('li');
        li.className = 'tk-star-li';
        li.appendChild(btn);
        ul.prepend(li);
        return li;
      },
      () => {
        const head = postEl.querySelector('.message-attribution');
        if (!head) return null;
        head.appendChild(btn);
        return btn;
      },
      () => {
        const box = document.createElement('div');
        box.className = 'tk-star-box';
        box.appendChild(btn);
        const main = postEl.querySelector('.message-cell--main, .message-main, .message-content') || postEl;
        main.prepend(box);
        return box;
      },
    ];
    for (const spot of spots) {
      const added = spot();
      if (!added) continue;
      if (isShown(btn)) return true;
      added.remove();
    }
    // Last resort: keep it at the top of the post even if we could not confirm it is visible.
    const box = document.createElement('div');
    box.className = 'tk-star-box';
    box.appendChild(btn);
    postEl.prepend(box);
    return true;
  }

  async function addStars(parsed) {
    let list = [];
    try {
      list = await api.runtime.sendMessage({ type: 'getBookmarks', threadKey: parsed.threadKey }) || [];
      tagList = await api.runtime.sendMessage({ type: 'getTags' }) || [];
    } catch (e) {
      console.error('Thread Keeper: could not load bookmarks', e);
    }
    bookmarks = new Map(list.map((b) => [b.key, b]));
    let added = 0;

    for (const post of parsed.posts) {
      const el = document.querySelector(`[data-content="post-${post.postId}"]`) || document.getElementById('js-post-' + post.postId);
      if (!el) continue;
      if (el.querySelector('.tk-star')) { added++; continue; } // already has one
      const key = parsed.host + ':' + post.postId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tk-star';
      btn.dataset.key = key;
      paintStar(btn);
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openEditor(btn, parsed, post, key);
      });
      placeStar(el, btn);
      added++;
    }
    return added;
  }

  function paintStar(btn) {
    const b = bookmarks.get(btn.dataset.key);
    btn.textContent = b ? '★ Bookmarked' : '☆ Bookmark';
    btn.classList.toggle('tk-star--on', !!b);
    btn.title = b ? 'Bookmarked' + (b.tags && b.tags.length ? ': ' + b.tags.join(', ') : '') + ' (click to edit)' : 'Bookmark this post';
  }

  function closeEditor() {
    document.querySelectorAll('.tk-pop').forEach((n) => n.remove());
  }

  function openEditor(btn, parsed, post, key) {
    closeEditor();
    const existing = bookmarks.get(key);
    const pop = document.createElement('div');
    pop.className = 'tk-pop';
    pop.innerHTML = `
      <div class="tk-pop-title"></div>
      <label>Tags <small>(comma separated)</small><input class="tk-tags" list="tk-taglist" placeholder="e.g. schematic, BOM, crossover"></label>
      <datalist id="tk-taglist"></datalist>
      <div class="tk-suggest"></div>
      <label>Note<textarea class="tk-note" rows="3" placeholder="Why this post matters"></textarea></label>
      <div class="tk-actions">
        <button type="button" class="tk-save">Save</button>
        <button type="button" class="tk-remove">Remove</button>
        <button type="button" class="tk-cancel">Cancel</button>
      </div>`;
    pop.querySelector('.tk-pop-title').textContent = `#${post.postNumber || '?'} by ${post.author}`;
    const tagsInput = pop.querySelector('.tk-tags');
    const note = pop.querySelector('.tk-note');
    tagsInput.value = existing ? (existing.tags || []).join(', ') : '';
    note.value = existing ? existing.note || '' : '';
    const dl = pop.querySelector('datalist');
    const suggest = pop.querySelector('.tk-suggest');
    for (const t of tagList) {
      const o = document.createElement('option');
      o.value = t;
      dl.appendChild(o);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tk-chip';
      chip.textContent = t;
      chip.addEventListener('click', () => {
        const cur = splitTags(tagsInput.value);
        if (!cur.includes(t)) cur.push(t);
        tagsInput.value = cur.join(', ');
      });
      suggest.appendChild(chip);
    }
    pop.querySelector('.tk-remove').hidden = !existing;
    pop.querySelector('.tk-cancel').addEventListener('click', closeEditor);
    pop.querySelector('.tk-remove').addEventListener('click', async () => {
      await api.runtime.sendMessage({ type: 'removeBookmark', key });
      bookmarks.delete(key);
      paintStar(btn);
      closeEditor();
    });
    pop.querySelector('.tk-save').addEventListener('click', async () => {
      const tags = splitTags(tagsInput.value);
      const saved = await api.runtime.sendMessage({
        type: 'setBookmark',
        bookmark: {
          key,
          host: parsed.host,
          postId: post.postId,
          postNumber: post.postNumber,
          threadKey: parsed.threadKey,
          threadTitle: parsed.threadTitle,
          threadUrl: parsed.threadUrl,
          page: parsed.page,
          author: post.author,
          datetime: post.datetime,
          url: post.url,
          excerpt: post.text.slice(0, 400),
          tags,
          note: note.value.trim(),
        },
      });
      bookmarks.set(key, saved);
      tags.forEach((t) => { if (!tagList.includes(t)) tagList.push(t); });
      paintStar(btn);
      closeEditor();
      toast('Bookmark saved' + (tags.length ? ' (' + tags.join(', ') + ')' : ''));
    });

    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    const top = window.scrollY + r.bottom + 6;
    const left = Math.max(8, Math.min(window.scrollX + r.right - 320, window.scrollX + document.documentElement.clientWidth - 330));
    pop.style.top = top + 'px';
    pop.style.left = left + 'px';
    tagsInput.focus();
    pop.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeEditor();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) pop.querySelector('.tk-save').click();
    });
  }

  function splitTags(s) {
    return Array.from(new Set(s.split(',').map((t) => t.trim()).filter(Boolean)));
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.tk-pop') && !e.target.closest('.tk-star')) closeEditor();
  });

  /* ---------- on/off for this tab ---------- */

  function removeUi() {
    document.querySelectorAll('.tk-star-li, .tk-star-box, .tk-star, .tk-libbtn, .tk-pop, .tk-toast').forEach((n) => n.remove());
  }

  async function switchOn(settings) {
    if (!onSite(settings.sites)) {
      status = { saved: false, on: true, reason: 'this site is not in your list of sites (see Settings in the library)' };
      return status;
    }
    try {
      await capture(settings);
    } catch (e) {
      status = { saved: false, reason: 'error: ' + e.message };
      console.error('Thread Keeper', e);
    }
    status.on = true;
    return status;
  }

  function switchOff() {
    removeUi();
    status = { saved: false, on: false, reason: 'Thread Keeper is off in this tab' };
    return status;
  }

  /* ---------- start ---------- */

  api.runtime.onMessage.addListener(async (msg) => {
    if (msg.type === 'pageStatus') return status;
    if (msg.type === 'captureNow') {
      // A one-off save; it doesn't switch the tab on.
      const wasOn = !!status.on;
      const { settings } = await api.runtime.sendMessage({ type: 'tabState' });
      await capture(settings, true);
      status.on = wasOn;
      return status;
    }
    if (msg.type === 'tabSwitched') {
      if (!msg.on) return switchOff();
      const { settings } = await api.runtime.sendMessage({ type: 'tabState' });
      return switchOn(settings);
    }
    return undefined;
  });

  api.runtime.sendMessage({ type: 'tabState' }).then(({ on, settings }) => {
    if (on) switchOn(settings);
    else switchOff();
  });
})();
