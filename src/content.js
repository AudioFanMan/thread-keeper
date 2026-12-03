/* Thread Keeper: content script. Saves the page you are reading and adds bookmark buttons to posts. */
(function () {
  'use strict';
  if (window.top !== window) return;
  if (window.__threadKeeperLoaded) return;
  window.__threadKeeperLoaded = true;

  const api = browser;
  let status = { saved: false, posts: 0, thread: null, page: null, reason: 'not on a saved site' };
  let parsedCache = null;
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
    clone.querySelectorAll('script, iframe, object, embed, link[rel="preload"], link[rel="modulepreload"], .tk-star, .tk-pop, .tk-toast')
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

  async function capture(settings) {
    if (isChallengePage()) {
      status = { saved: false, reason: 'the site is showing a browser check; reload once it passes' };
      return status;
    }
    const parsed = TKParse.parse(document, location.href);
    parsedCache = parsed;
    const result = await api.runtime.sendMessage({
      type: 'savePage',
      url: location.href,
      title: document.title,
      host: location.hostname,
      parsed,
      snapshot: settings.snapshots ? snapshot() : null,
    });
    status = {
      saved: true,
      posts: result.posts,
      thread: parsed ? parsed.threadTitle : null,
      page: parsed ? parsed.page : null,
      lastPage: parsed ? parsed.lastPage : null,
    };
    toast(parsed
      ? `Saved page ${parsed.page}${parsed.lastPage > 1 ? ' of ' + parsed.lastPage : ''} · ${result.posts} posts`
      : 'Page saved');
    if (parsed) await addStars(parsed);
    return status;
  }

  /* ---------- small on-page notice ---------- */

  function toast(text) {
    const el = document.createElement('div');
    el.className = 'tk-toast';
    el.textContent = '★ Thread Keeper: ' + text;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('tk-toast--hide'), 2500);
    setTimeout(() => el.remove(), 3200);
  }

  /* ---------- bookmark buttons ---------- */

  async function addStars(parsed) {
    const list = await api.runtime.sendMessage({ type: 'getBookmarks', threadKey: parsed.threadKey });
    bookmarks = new Map(list.map((b) => [b.key, b]));
    tagList = await api.runtime.sendMessage({ type: 'getTags' });

    for (const post of parsed.posts) {
      const el = document.querySelector(`[data-content="post-${post.postId}"]`) || document.getElementById('js-post-' + post.postId);
      if (!el || el.querySelector('.tk-star')) continue;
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
      const spot = el.querySelector('.message-attribution-opposite');
      if (spot) {
        const li = document.createElement('li');
        li.appendChild(btn);
        spot.prepend(li);
      } else {
        el.prepend(btn);
      }
    }
  }

  function paintStar(btn) {
    const b = bookmarks.get(btn.dataset.key);
    btn.textContent = b ? '★' : '☆';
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

  /* ---------- start ---------- */

  let settingsP = api.runtime.sendMessage({ type: 'getSettings' });

  api.runtime.onMessage.addListener(async (msg) => {
    if (msg.type === 'pageStatus') return status;
    if (msg.type === 'captureNow') return capture(await settingsP);
    return undefined;
  });

  settingsP.then(async (settings) => {
    if (!onSite(settings.sites)) return;
    if (!settings.capture) {
      status = { saved: false, reason: 'automatic saving is paused' };
      // Bookmark buttons still work while saving is paused.
      const parsed = TKParse.parse(document, location.href);
      if (parsed) { parsedCache = parsed; addStars(parsed); }
      return;
    }
    try {
      await capture(settings);
    } catch (e) {
      status = { saved: false, reason: 'error: ' + e.message };
      console.error('Thread Keeper', e);
    }
  });
})();
