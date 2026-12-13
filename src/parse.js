/* Thread Keeper: reads posts out of a XenForo 2 thread page (diyAudio uses XenForo). */
(function (root) {
  'use strict';

  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'TR', 'H1', 'H2', 'H3', 'H4', 'PRE', 'UL', 'OL', 'TABLE']);

  /** Recognise /threads/some-title.12345/page-6 (and /threads/12345/ or /threads/x.12345/post-99). */
  function parseThreadUrl(url) {
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    const m = u.pathname.match(/\/threads\/(?:([^/]+)\.)?(\d+)(?:\/|$)(?:page-(\d+))?/);
    if (!m) return null;
    const prefix = u.pathname.slice(0, u.pathname.indexOf(m[0]));
    return {
      host: u.hostname,
      threadId: m[2],
      urlPage: m[3] ? parseInt(m[3], 10) : null,
      threadUrl: u.origin + prefix + '/threads/' + (m[1] ? m[1] + '.' : '') + m[2] + '/',
    };
  }

  function absolute(href, base) {
    try { return new URL(href, base).href; } catch (e) { return href; }
  }

  function toInt(s) {
    const n = parseInt(String(s || '').replace(/[^\d]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
  }

  /** Plain text of an element with line breaks kept, without quoted posts. */
  function plainText(el, dropQuotes) {
    const clone = el.cloneNode(true);
    if (dropQuotes) clone.querySelectorAll('blockquote, .bbCodeBlock--quote').forEach((n) => n.remove());
    clone.querySelectorAll('.bbCodeBlock-expandLink, .bbCodeBlock-shrinkLink, script, style').forEach((n) => n.remove());
    const doc = clone.ownerDocument;
    // Collapse the HTML source's own line breaks first; <br> and block ends then become the real ones.
    const walker = doc.createTreeWalker(clone, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement || !n.parentElement.closest('pre, code')) n.nodeValue = n.nodeValue.replace(/\s+/g, ' ');
    }
    clone.querySelectorAll('br').forEach((n) => n.replaceWith(doc.createTextNode('\n')));
    clone.querySelectorAll('*').forEach((n) => {
      if (BLOCK_TAGS.has(n.tagName)) n.append(doc.createTextNode('\n'));
    });
    return clone.textContent
      .replace(/[ \t ]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** Copy of the post body with absolute links and image addresses, ready to store. */
  function cleanBodyHtml(body, base) {
    const clone = body.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, .bbCodeBlock-expandLink, .bbCodeBlock-shrinkLink').forEach((n) => n.remove());
    clone.querySelectorAll('[href]').forEach((n) => n.setAttribute('href', absolute(n.getAttribute('href'), base)));
    clone.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('data-src') || img.getAttribute('data-url') || img.getAttribute('src');
      if (src) img.setAttribute('src', absolute(src, base));
      img.removeAttribute('data-src');
      img.removeAttribute('srcset');
    });
    return clone.innerHTML.trim();
  }

  function parsePost(el, base, threadUrl) {
    const contentId = el.getAttribute('data-content') || el.id || '';
    const idMatch = contentId.match(/post-(\d+)/);
    if (!idMatch) return null;
    const postId = idMatch[1];

    const nameEl = el.querySelector('.message-name, .username');
    const author = (el.getAttribute('data-author') || (nameEl && nameEl.textContent) || '').trim();

    const timeEl = el.querySelector('.message-attribution time, time.u-dt, time');
    let datetime = null;
    if (timeEl) {
      const ts = toInt(timeEl.getAttribute('data-timestamp')) || toInt(timeEl.getAttribute('data-time'));
      if (ts) datetime = new Date(ts * 1000).toISOString();
      else if (timeEl.getAttribute('datetime')) {
        const d = new Date(timeEl.getAttribute('datetime'));
        if (!isNaN(d)) datetime = d.toISOString();
      }
    }

    let postNumber = null;
    for (const a of el.querySelectorAll('.message-attribution-opposite a, .message-attribution a')) {
      const m = a.textContent.match(/#\s*([\d,.]+)/);
      if (m) { postNumber = toInt(m[1]); break; }
    }

    let url = threadUrl + 'post-' + postId;
    const link = el.querySelector('.message-attribution a[href*="post-' + postId + '"]');
    if (link) url = absolute(link.getAttribute('href'), base);

    const body = el.querySelector('.message-body .bbWrapper') || el.querySelector('.bbWrapper');
    const text = body ? plainText(body, true) : '';
    const html = body ? cleanBodyHtml(body, base) : '';

    const images = [];
    if (body) {
      for (const img of body.querySelectorAll('img')) {
        if (img.classList.contains('smilie') || /smilies|emoji/i.test(img.className)) continue;
        const src = img.getAttribute('data-src') || img.getAttribute('data-url') || img.getAttribute('src');
        if (!src || src.startsWith('data:')) continue;
        const abs = absolute(src, base);
        if (!images.includes(abs)) images.push(abs);
      }
    }

    const attachments = [];
    const seen = new Set();
    const attLinks = el.querySelectorAll('.message-attachments a[href*="/attachments/"], .bbWrapper a[href*="/attachments/"]');
    for (const a of attLinks) {
      const href = absolute(a.getAttribute('href'), base);
      if (seen.has(href)) continue;
      seen.add(href);
      const li = a.closest('li') || a;
      const nameNode = li.querySelector('.file-name');
      let name = (nameNode && (nameNode.getAttribute('title') || nameNode.textContent)) || a.getAttribute('title') || a.textContent;
      name = (name || '').trim() || decodeURIComponent(href.split('/attachments/')[1] || '').replace(/\.\d+\/?$/, '');
      const thumb = li.querySelector('img');
      attachments.push({
        name,
        url: href,
        thumb: thumb ? absolute(thumb.getAttribute('data-src') || thumb.getAttribute('src'), base) : null,
      });
    }

    const quotes = [];
    if (body) {
      for (const q of body.querySelectorAll('.bbCodeBlock--quote')) {
        const src = (q.getAttribute('data-source') || '').match(/post:\s*(\d+)/);
        quotes.push({ author: q.getAttribute('data-quote') || '', postId: src ? src[1] : null });
      }
    }

    const reactionsEl = el.querySelector('.reactionsBar-link, .reactionsBar');
    const reactions = reactionsEl ? reactionsEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 200) : '';

    return { postId, postNumber, author, datetime, url, text, html, images, attachments, quotes, reactions };
  }

  /**
   * Parse a XenForo thread page. Returns null when the page is not a thread page with posts.
   */
  function parse(doc, url) {
    const info = parseThreadUrl(url);
    if (!info) return null;
    const base = (doc.baseURI && doc.baseURI !== 'about:blank') ? doc.baseURI : url;

    const els = Array.from(new Set(doc.querySelectorAll('article.message--post, article.message[data-content^="post-"]')));
    const posts = [];
    for (const el of els) {
      const p = parsePost(el, base, info.threadUrl);
      if (p) posts.push(p);
    }
    if (!posts.length) return null;

    const titleEl = doc.querySelector('.p-title-value') || doc.querySelector('h1');
    const threadTitle = ((titleEl && titleEl.textContent) || doc.title || '').replace(/\s+/g, ' ').trim();

    const current = doc.querySelector('.pageNav-page--current');
    const page = toInt(current && current.textContent) || info.urlPage || 1;

    let lastPage = page;
    for (const a of doc.querySelectorAll('.pageNav-main a, .pageNav-page a')) {
      const n = toInt(a.textContent);
      if (n && n > lastPage) lastPage = n;
    }
    const simple = doc.querySelector('.pageNavSimple-el--current');
    if (simple) {
      const m = simple.textContent.match(/of\s*([\d,]+)/i);
      if (m) lastPage = Math.max(lastPage, toInt(m[1]));
    }

    return {
      kind: 'xenforo-thread',
      host: info.host,
      threadId: info.threadId,
      threadKey: info.host + ':' + info.threadId,
      threadUrl: info.threadUrl,
      threadTitle,
      page,
      lastPage,
      pageUrl: info.threadUrl + (page > 1 ? 'page-' + page : ''),
      posts,
    };
  }

  /** Every image and attachment address in some posts (what Thread Keeper downloads), with attachment names. */
  function fileUrls(posts) {
    const urls = [];
    const names = new Map();
    for (const p of posts) {
      for (const url of p.images || []) urls.push(url);
      for (const a of p.attachments || []) {
        urls.push(a.url);
        names.set(a.url, a.name);
        if (a.thumb) urls.push(a.thumb);
      }
    }
    return { urls: Array.from(new Set(urls)).filter((u) => /^https?:/.test(u)), names };
  }

  /** Which forum (subforum) a list-page address belongs to: /forums/<slug>.<id>/page-N */
  function parseForumUrl(url) {
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    const m = u.pathname.match(/\/forums\/(?:([^/]+)\.)?(\d+)(?:\/|$)(?:page-(\d+))?/);
    if (!m) return null;
    const prefix = u.pathname.slice(0, u.pathname.indexOf(m[0]));
    return {
      host: u.hostname,
      forumId: m[2],
      urlPage: m[3] ? parseInt(m[3], 10) : null,
      forumUrl: u.origin + prefix + '/forums/' + (m[1] ? m[1] + '.' : '') + m[2] + '/',
    };
  }

  /** "2K" → 2000, "1.2M" → 1200000, "12,345" → 12345. Forums shorten big counts. */
  function countOf(s) {
    const m = String(s || '').replace(/,/g, '').trim().match(/^([\d.]+)\s*([KkMm]?)/);
    if (!m) return null;
    const n = parseFloat(m[1]);
    if (!Number.isFinite(n)) return null;
    return Math.round(n * (/k/i.test(m[2]) ? 1e3 : /m/i.test(m[2]) ? 1e6 : 1));
  }

  function textOf(el) {
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  /**
   * A forum's list of threads (XenForo "forum_view" page). One entry per thread: the thread's
   * own pages are not part of it. Returns null for any other kind of page.
   */
  function parseForum(doc, url) {
    const info = parseForumUrl(url);
    if (!info) return null;
    const base = (doc.baseURI && doc.baseURI !== 'about:blank') ? doc.baseURI : url;
    const rows = Array.from(doc.querySelectorAll('.structItem--thread'));
    if (!rows.length) return null;

    const threads = [];
    const seen = new Set();
    for (const row of rows) {
      const link = row.querySelector('.structItem-title a[data-tp-primary], .structItem-title a[href*="/threads/"]');
      if (!link) continue;
      const t = parseThreadUrl(absolute(link.getAttribute('href'), base));
      if (!t || seen.has(t.threadId)) continue;
      seen.add(t.threadId);
      let lastPage = 1;
      row.querySelectorAll('.structItem-pageJump a').forEach((a) => {
        const n = toInt(a.textContent);
        if (n && n > lastPage) lastPage = n;
      });
      const pairs = {};
      row.querySelectorAll('.structItem-cell--meta dl').forEach((dl) => {
        pairs[textOf(dl.querySelector('dt')).toLowerCase()] = countOf(textOf(dl.querySelector('dd')));
      });
      const started = row.querySelector('.structItem-startDate time');
      const latest = row.querySelector('.structItem-cell--latest time');
      const labels = Array.from(row.querySelectorAll('.structItem-title .label'), textOf).filter(Boolean);
      threads.push({
        threadId: t.threadId,
        threadKey: t.host + ':' + t.threadId,
        url: t.threadUrl,
        title: textOf(link),
        prefix: labels.join(' '),
        starter: row.getAttribute('data-author') || textOf(row.querySelector('.structItem-parts .username')),
        started: started ? started.getAttribute('datetime') : null,
        lastPage,
        replies: pairs.replies != null ? pairs.replies : null,
        views: pairs.views != null ? pairs.views : null,
        lastPost: latest ? latest.getAttribute('datetime') : null,
        lastPoster: textOf(row.querySelector('.structItem-cell--latest .username')),
        sticky: !!(row.closest('.structItemContainer-group--sticky') || row.querySelector('.structItem-status--sticky')),
      });
    }
    if (!threads.length) return null;

    const titleEl = doc.querySelector('.p-title-value') || doc.querySelector('h1');
    const forumName = textOf(titleEl) || String(doc.title || '').split('|')[0].trim();
    const current = doc.querySelector('.pageNav-page--current');
    const page = toInt(current && current.textContent) || info.urlPage || 1;
    let lastPage = page;
    for (const a of doc.querySelectorAll('.pageNav-main a, .pageNav-page a')) {
      const n = toInt(a.textContent);
      if (n && n > lastPage) lastPage = n;
    }
    // Where the forum sits, from the breadcrumb (Home › Amplifiers › Pass Labs): "Amplifiers"
    const crumbs = Array.from(doc.querySelectorAll('.p-breadcrumbs:not(.p-breadcrumbs--bottom) [itemprop="name"]'), textOf)
      .filter((c) => c && !/^(home|forums)$/i.test(c) && c !== forumName);
    let order = '';
    try {
      const q = new URL(url).searchParams;
      order = q.get('order') ? q.get('order') + (q.get('direction') ? ' ' + q.get('direction') : '') : '';
    } catch (e) { /* plain address */ }

    return {
      kind: 'xenforo-forum',
      host: info.host,
      forumId: info.forumId,
      forumKey: info.host + ':forum:' + info.forumId,
      forumUrl: info.forumUrl,
      forumName,
      section: crumbs.join(' › '),
      page,
      lastPage,
      order,
      threads,
    };
  }

  root.TKParse = { parse, parseThreadUrl, parseForum, parseForumUrl, countOf, plainText, fileUrls };
})(typeof self !== 'undefined' ? self : this);
