/* Thread Keeper: turns saved posts into files: folder paths, readable pages, Markdown and
   AI exports. Used by the background script (data folder) and the library (exports). */
(function (root) {
  'use strict';

  /* ---------- names and paths ---------- */

  function hash8(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
  }

  /** A file or folder name that is safe on Windows, macOS and Linux. */
  function safeName(s, max = 60) {
    const out = String(s || '')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/[^\w\-. ]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, max);
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(out) ? '_' + out : out || 'untitled';
  }

  function hostDir(host) {
    return safeName(String(host || 'site').replace(/^www\./, ''), 80);
  }

  function slugOf(threadUrl) {
    const m = String(threadUrl || '').match(/\/threads\/(?:([^/]+)\.)?\d+\//);
    return m && m[1] ? m[1] : '';
  }

  /** threads/diyaudio.com/97043-the-elsinore-project-thread */
  function threadDir(t) {
    const slug = slugOf(t.threadUrl || t.url) || safeName(t.threadTitle || t.title || '');
    return 'threads/' + hostDir(t.host) + '/' + safeName(t.threadId + (slug ? '-' + slug : ''), 90);
  }

  function pageName(page) {
    return 'page-' + String(page || 1).padStart(4, '0');
  }

  /** Where a downloaded image or attachment lives, relative to its thread folder. */
  function filePath(url, name) {
    let last = name || '';
    if (!last) {
      try { last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || ''); } catch (e) { last = ''; }
    }
    // XenForo attachment links end in "name-pdf.12345": turn that back into "name.pdf"
    last = last.replace(/-(pdf|png|jpe?g|gif|webp|zip|txt|xlsx?|docx?)\.\d+$/i, '.$1');
    return 'files/' + hash8(url) + '-' + safeName(last, 50);
  }

  function nonThreadPath(url) {
    let u;
    try { u = new URL(url); } catch (e) { return 'other/' + hash8(url) + '.html'; }
    const last = u.pathname.split('/').filter(Boolean).pop() || 'index';
    return 'other/' + hostDir(u.hostname) + '/' + safeName(last, 40) + '-' + hash8(url) + '.html';
  }

  /* ---------- small helpers ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function day(iso) {
    return iso ? String(iso).slice(0, 10) : '';
  }

  function when(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toISOString().slice(0, 16).replace('T', ' ');
  }

  /** Remove anything that could run code from a post body, and point images (and links to saved files) at local copies. */
  function cleanPostHtml(html, mapUrl, mapLink) {
    const doc = new DOMParser().parseFromString('<div>' + (html || '') + '</div>', 'text/html');
    const box = doc.body.firstElementChild;
    box.querySelectorAll('script, style, iframe, object, embed, form, input, button, link, meta, base').forEach((n) => n.remove());
    for (const node of box.querySelectorAll('*')) {
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'srcset' || name.startsWith('data-')) node.removeAttribute(attr.name);
        else if ((name === 'href' || name === 'src') && /^\s*(javascript|vbscript|data):/i.test(attr.value)) node.removeAttribute(attr.name);
      }
      if (node.tagName === 'IMG' && mapUrl) {
        const src = node.getAttribute('src');
        const local = src && mapUrl(src);
        if (local) {
          node.setAttribute('src', local);
          if (!node.getAttribute('alt')) node.setAttribute('alt', '[image]');
        }
      }
      if (node.tagName === 'A') {
        node.setAttribute('rel', 'noopener noreferrer');
        const local = mapLink && node.getAttribute('href') && mapLink(node.getAttribute('href'));
        if (local) node.setAttribute('href', local);
      }
    }
    return box.innerHTML;
  }

  const PAGE_CSS = `body{font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2933;background:#f6f8fa;margin:0}
main{max-width:900px;margin:0 auto;padding:16px 20px 60px}a{color:#2f5d8a}h1{font-size:22px;margin:10px 0 4px}
nav.pager{display:flex;gap:14px;flex-wrap:wrap;margin:10px 0;font-size:15px}.muted{color:#61707d;font-size:14px}
.post{background:#fff;border:1px solid #d9e0e6;border-radius:8px;margin:12px 0}
.post-head{display:flex;flex-wrap:wrap;gap:4px 12px;padding:8px 14px;border-bottom:1px solid #d9e0e6;background:#fafbfc;border-radius:8px 8px 0 0;font-size:14px}
.post-head .right{margin-left:auto}.post-body{padding:10px 14px;overflow-wrap:anywhere}.post-body img{max-width:100%;height:auto}
.post-body blockquote,.post-body .bbCodeBlock{border-left:3px solid #d9e0e6;margin:8px 0;padding:4px 10px;background:#f7f9fb;color:#444}
.tag{display:inline-block;font-size:12px;background:#e6eef6;color:#2f5d8a;border-radius:10px;padding:0 8px}
.note{margin:0 14px 10px;padding:6px 10px;background:#fff8e1;border-radius:6px;font-size:14px}
.warn{color:#a1301e;font-size:13px}.att{padding:0 14px 10px;display:flex;flex-wrap:wrap;gap:8px}.att a{border:1px solid #d9e0e6;border-radius:6px;padding:4px 8px;font-size:13px;text-decoration:none}
ol.pages{columns:6 70px;padding-left:20px}table{border-collapse:collapse;width:100%;background:#fff}td,th{border-bottom:1px solid #d9e0e6;padding:6px 8px;text-align:left;font-size:14px}`;

  function htmlDoc(title, body) {
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${PAGE_CSS}</style></head>
<body><main>
${body}
</main></body></html>
`;
  }

  /* ---------- files for one saved thread page ---------- */

  /**
   * Readable copy of one page: the posts, with images pointing at files/ in the thread folder.
   * thread: { threadTitle, threadUrl, page, lastPage, pages (saved page numbers) }
   * files (optional): { saved: Set of saved file addresses, failed: Map address → reason it couldn't be saved }.
   * Without it every image and attachment is assumed saved.
   */
  function pageHtml(thread, posts, bookmarks, files) {
    const isSaved = (url) => !files || files.saved.has(url);
    const pages = thread.pages || [];
    const idx = pages.indexOf(thread.page);
    const prev = idx > 0 ? pages[idx - 1] : null;
    const next = idx !== -1 && idx < pages.length - 1 ? pages[idx + 1] : null;
    const online = thread.threadUrl + (thread.page > 1 ? 'page-' + thread.page : '');
    const pager = `<nav class="pager">${prev ? `<a href="${pageName(prev)}.html">← Page ${prev}</a>` : ''}
<a href="../index.html">All saved pages</a>${next ? `<a href="${pageName(next)}.html">Page ${next} →</a>` : ''}
<a href="${esc(online)}">This page on the forum ↗</a></nav>`;
    const body = posts.map((p) => {
      const bm = bookmarks && bookmarks.get(p.key);
      const attachments = (p.attachments || []).map((a) => {
        if (isSaved(a.url)) return `<span><a href="../${esc(filePath(a.url, a.name))}">📎 ${esc(a.name)}</a> <a class="muted" href="${esc(a.url)}">(online)</a></span>`;
        const why = files && files.failed.get(a.url);
        return `<span><a href="${esc(a.url)}">📎 ${esc(a.name)}</a> <span class="${why ? 'warn' : 'muted'}">${why ? '⚠ not saved: ' + esc(why) : '(not saved yet: online only)'}</span></span>`;
      }).join(' ');
      return `<article class="post" id="post-${esc(p.postId)}">
<div class="post-head"><strong>#${esc(p.postNumber || '?')}</strong> <strong>${esc(p.author)}</strong> <span class="muted">${esc(when(p.datetime))}</span>
${bm ? (bm.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join(' ') : ''}
<span class="right"><a href="${esc(p.url)}">on forum ↗</a></span></div>
${bm && bm.note ? `<div class="note">★ ${esc(bm.note)}</div>` : ''}
<div class="post-body">${cleanPostHtml(p.html || esc(p.text), localImages(p, isSaved), localLinks(p, isSaved))}</div>
${attachments ? `<div class="att">${attachments}</div>` : ''}
</article>`;
    }).join('\n');
    return htmlDoc(`${thread.threadTitle} - page ${thread.page}`,
      `<h1>${esc(thread.threadTitle)}</h1>
<div class="muted">Page ${thread.page}${thread.lastPage > 1 ? ' of ' + thread.lastPage : ''} · saved by Thread Keeper</div>
${pager}
${body}
${pager}`);
  }

  /** Saved images in a post point at their local copy; others (smileys, not saved yet) stay online. */
  function localImages(p, isSaved) {
    const ours = new Set([...(p.images || []), ...(p.attachments || []).map((a) => a.thumb).filter(Boolean)]);
    return (url) => (ours.has(url) && (!isSaved || isSaved(url)) ? '../' + filePath(url) : null);
  }

  /** Links in a post to its saved attachments (e.g. a thumbnail opening the full picture) point at the local file. */
  function localLinks(p, isSaved) {
    const names = new Map((p.attachments || []).map((a) => [a.url, a.name]));
    return (url) => (names.has(url) && (!isSaved || isSaved(url)) ? '../' + filePath(url, names.get(url)) : null);
  }

  /** Plain Markdown for one page: readable as text, and good input for AI tools. */
  function pageMarkdown(thread, posts, bookmarks) {
    const lines = [
      `# ${thread.threadTitle}, page ${thread.page}${thread.lastPage > 1 ? ' of ' + thread.lastPage : ''}`,
      '',
      `Source: ${thread.threadUrl}${thread.page > 1 ? 'page-' + thread.page : ''}`,
      '',
    ];
    for (const p of posts) lines.push(postMarkdown(p, bookmarks && bookmarks.get(p.key)), '');
    return lines.join('\n');
  }

  function postMarkdown(p, bm) {
    const out = [`## #${p.postNumber || '?'} · ${p.author} · ${day(p.datetime)}`, p.url];
    if (bm) {
      if (bm.tags && bm.tags.length) out.push('My tags: ' + bm.tags.join(', '));
      if (bm.note) out.push('My note: ' + bm.note);
    }
    const quoted = (p.quotes || []).filter((q) => q.author).map((q) => q.author);
    if (quoted.length) out.push('Replying to: ' + Array.from(new Set(quoted)).join(', '));
    out.push('', p.text || '(no text)');
    if (p.attachments && p.attachments.length) out.push('', 'Attachments: ' + p.attachments.map((a) => a.name).join(', '));
    return out.join('\n');
  }

  /** The thread's own index.html in the folder: saved pages, plus bookmarks grouped by tag. */
  function threadIndexHtml(t, bookmarkList) {
    const pages = (t.pages || []).slice().sort((a, b) => a - b);
    const groups = new Map();
    for (const b of bookmarkList || []) {
      for (const tag of (b.tags && b.tags.length ? b.tags : ['Untagged'])) {
        if (!groups.has(tag)) groups.set(tag, []);
        groups.get(tag).push(b);
      }
    }
    const toc = Array.from(groups.entries()).sort((a, b) => (a[0] === 'Untagged') - (b[0] === 'Untagged') || a[0].localeCompare(b[0]))
      .map(([tag, items]) => `<h3>${esc(tag)}</h3><ol>${items.sort((a, b) => (a.postNumber || 0) - (b.postNumber || 0)).map((b) =>
        `<li><a href="pages/${pageName(b.page)}.html#post-${esc(b.postId)}">#${esc(b.postNumber || '?')}</a> ${esc(b.author)} <span class="muted">${esc(day(b.datetime))}</span> — ${esc(b.note || (b.excerpt || '').slice(0, 140))}</li>`).join('')}</ol>`).join('\n');
    return htmlDoc(t.title || t.threadTitle || 'Thread', `<p><a href="../../../index.html">← All threads</a></p>
<h1>${esc(t.title || t.threadTitle)}</h1>
<div class="muted">${pages.length} of ${t.lastPage || pages.length} pages saved · <a href="${esc(t.url || t.threadUrl)}">thread on the forum ↗</a></div>
${toc ? `<h2>Contents (your bookmarks)</h2>${toc}` : ''}
<h2>Saved pages</h2>
<ol class="pages">${pages.map((p) => `<li value="${p}"><a href="pages/${pageName(p)}.html">Page ${p}</a></li>`).join('')}</ol>
<p class="muted">Each page also has a plain-text copy in <code>text/</code> and, if kept, the page as the forum showed it in <code>originals/</code>.</p>`);
  }

  /** The top-level index.html in the folder. */
  function rootIndexHtml(threads, forums) {
    const forumList = (forums || []).length
      ? `<h2>Forum indexes</h2><ul>${forums.map((ix) => `<li><a href="${esc(forumDir(ix))}/index.html">${esc(ix.forumName)}</a> <span class="muted">${ix.threads.size} threads</span></li>`).join('')}</ul><h2>Saved threads</h2>`
      : '';
    const rows = threads.slice().sort((a, b) => (b.lastVisited || 0) - (a.lastVisited || 0)).map((t) =>
      `<tr><td><a href="${esc(threadDir(Object.assign({ threadTitle: t.title }, t)))}/index.html">${esc(t.title || t.threadKey)}</a></td><td>${(t.pages || []).length} of ${t.lastPage || '?'}</td><td>${esc(t.lastVisited ? new Date(t.lastVisited).toISOString().slice(0, 10) : '')}</td></tr>`).join('');
    return htmlDoc('Thread Keeper', `<h1>★ Thread Keeper</h1>
<p class="muted">Your saved forum threads. Each thread folder has readable pages (<code>pages/</code>), plain text for AI tools (<code>text/</code>), the original pages (<code>originals/</code>), images and attachments (<code>files/</code>), and data to rebuild the library (<code>data/</code>).</p>
${forumList}<table><thead><tr><th>Thread</th><th>Pages saved</th><th>Last visited</th></tr></thead><tbody>${rows}</tbody></table>`);
  }

  /* ---------- forum (subforum) index ---------- */

  /** forums/diyaudio.com/8-pass-labs */
  function forumDir(ix) {
    const m = String(ix.forumUrl || '').match(/\/forums\/(?:([^/]+)\.)?\d+\//);
    const slug = (m && m[1]) || safeName(ix.forumName || '');
    const id = String(ix.forumKey || '').split(':').pop();
    return 'forums/' + hostDir(ix.host) + '/' + safeName(id + (slug ? '-' + slug : ''), 90);
  }

  /** Threads of a forum index, pinned first, then most viewed. */
  function forumRows(ix, pins) {
    const pinned = new Set(pins || []);
    return Array.from(ix.threads.values()).sort((a, b) =>
      (pinned.has(b.threadKey) - pinned.has(a.threadKey)) || ((b.views || 0) - (a.views || 0)) || ((b.replies || 0) - (a.replies || 0)));
  }

  function shortCount(n) {
    if (n == null) return '';
    if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 ? 1 : 0).replace(/\.0$/, '') + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(n % 1e3 ? 1 : 0).replace(/\.0$/, '') + 'K';
    return String(n);
  }

  /**
   * One forum's index as a web page that works offline: one line per thread, with a find box.
   * saved: Map threadKey → saved thread record; bookmarkCounts: Map threadKey → count.
   * inFolder: links to the saved thread folders (the page lives at forumDir(ix)/index.html).
   */
  function forumIndexHtml(ix, saved, bookmarkCounts, pins, inFolder) {
    const pinned = new Set(pins || []);
    const rows = forumRows(ix, pins);
    const lastPage = Math.max(0, ...ix.listPages.map((l) => l.lastPage || 0));
    const seenPages = new Set(ix.listPages.map((l) => (l.order || '') + '|' + l.page)).size;
    const up = forumDir(ix).split('/').map(() => '..').join('/');
    const body = rows.map((t) => {
      const st = saved.get(t.threadKey);
      const have = st ? (st.pages || []).length : 0;
      const local = st && inFolder ? `${up}/${threadDir(Object.assign({ threadTitle: st.title }, st))}/index.html` : null;
      const bm = bookmarkCounts.get(t.threadKey) || 0;
      const day = (iso) => (iso ? esc(String(iso).slice(0, 10)) : '');
      return `<tr data-find="${esc((t.title + ' ' + (t.prefix || '') + ' ' + (t.starter || '')).toLowerCase())}">` +
        `<td>${pinned.has(t.threadKey) ? '★ ' : ''}${t.prefix ? `<span class="tag">${esc(t.prefix)}</span> ` : ''}<a href="${esc(local || t.url)}">${esc(t.title)}</a>` +
        `<div class="muted">${esc(t.starter || '')}${t.started ? ' · started ' + day(t.started) : ''}${t.sticky ? ' · sticky' : ''}${local ? ` · <a href="${esc(t.url)}">on the forum</a>` : ''}</div></td>` +
        `<td>${have ? `${have} of ${Math.max(t.lastPage || 1, st.lastPage || 1)}` : '<span class="muted">none</span>'}${bm ? ` · ${bm} bookmark${bm === 1 ? '' : 's'}` : ''}</td>` +
        `<td>${esc(shortCount(t.replies))}</td><td>${esc(shortCount(t.views))}</td>` +
        `<td>${day(t.lastPost)}${t.lastPoster ? `<div class="muted">${esc(t.lastPoster)}</div>` : ''}</td></tr>`;
    }).join('\n');
    return htmlDoc(ix.forumName + ' · Thread Keeper index', `<h1>${esc(ix.forumName)}</h1>
<p class="muted">${rows.length.toLocaleString('en')} threads, one line each, from ${seenPages} list page${seenPages === 1 ? '' : 's'} you visited${lastPage ? ` (the forum's list has ${lastPage.toLocaleString('en')} pages)` : ''}. Counts are as the forum showed them (rounded, e.g. 2K). <a href="${esc(ix.forumUrl)}">Open the forum ↗</a></p>
<p><input id="find" type="search" placeholder="Find a thread, e.g. M2X" style="width:100%;max-width:420px;padding:6px"></p>
<table><thead><tr><th>Thread</th><th>Pages saved</th><th>Replies</th><th>Views</th><th>Last post</th></tr></thead><tbody>
${body}
</tbody></table>
<script>
document.getElementById('find').addEventListener('input', function (e) {
  var q = e.target.value.toLowerCase().trim();
  document.querySelectorAll('tbody tr').forEach(function (tr) { tr.hidden = q && tr.getAttribute('data-find').indexOf(q) === -1; });
});
</script>`);
  }

  const README = `Thread Keeper data folder
=========================

This folder holds the forum threads you saved with the Thread Keeper Firefox add-on.
Open index.html in any web browser to browse them.

threads/<site>/<thread>/
  index.html        saved pages and your bookmarks, grouped by tag
  pages/            each page as a readable web page, with images from files/
  text/             each page as plain text (Markdown): easy to search, and to give to AI tools
  originals/        each page as the forum showed it (if "keep a copy of the whole page" is on)
  files/            images and attachments from the posts
  data/             everything Thread Keeper needs to rebuild its library from this folder
forums/<site>/<forum>/index.html
                    one line per thread for each subforum whose list pages you visited
bookmarks.json      all your bookmarks, tags and notes

Thread Keeper only writes pages here when they are new or have changed.
`;

  /* ---------- AI exports ---------- */

  const AI_TARGETS = {
    claude: { label: 'Claude', ext: 'md' },
    chatgpt: { label: 'ChatGPT', ext: 'md' },
    gemini: { label: 'Gemini', ext: 'md' },
    other: { label: 'another AI', ext: 'md' },
  };

  function aiIntro(target, scope) {
    return [
      `The material below is ${scope}, saved from an online forum.`,
      'Each post has its post number, author, date and a link.',
      'When you answer, cite the post numbers you rely on (for example "#1234"), say when posts disagree, and say so if the material does not cover the question.',
      '',
    ].join('\n');
  }

  /**
   * One or more export files for an AI. Claude gets posts in XML-style tags, which it reads
   * well; other AIs get Markdown, which they all read well. Splits into parts of about
   * `wordsPerPart` words. Returns [{ name, text }].
   */
  function aiExport({ target, title, scope, posts, bookmarks, question, wordsPerPart }) {
    const isClaude = target === 'claude';
    const intro = aiIntro(target, scope);
    const q = question ? question.trim() : '';
    const words = (s) => (s.match(/\S+/g) || []).length;
    // Posts from several threads (bookmarks, search results) say which thread they're from.
    const manyThreads = new Set(posts.map((p) => p.threadKey)).size > 1;
    const pieces = posts.map((p) => {
      const bm = bookmarks && bookmarks.get(p.key);
      if (!isClaude) return manyThreads ? postMarkdown(p, bm).replace('\n', `\nThread: ${p.threadTitle || p.threadKey}\n`) : postMarkdown(p, bm);
      const attrs = [`number="${p.postNumber || ''}"`, `author="${esc(p.author)}"`, `date="${day(p.datetime)}"`, `url="${esc(p.url)}"`];
      if (manyThreads) attrs.push(`thread="${esc(p.threadTitle || p.threadKey)}"`);
      if (bm && bm.tags && bm.tags.length) attrs.push(`my_tags="${esc(bm.tags.join(', '))}"`);
      const quoted = Array.from(new Set((p.quotes || []).map((q2) => q2.author).filter(Boolean)));
      if (quoted.length) attrs.push(`replying_to="${esc(quoted.join(', '))}"`);
      return `<post ${attrs.join(' ')}>\n${bm && bm.note ? '<my_note>' + bm.note + '</my_note>\n' : ''}${p.text || '(no text)'}${p.attachments && p.attachments.length ? '\nAttachments: ' + p.attachments.map((a) => a.name).join(', ') : ''}\n</post>`;
    });

    const parts = [];
    let cur = [];
    let count = 0;
    for (const piece of pieces) {
      const w = words(piece);
      if (cur.length && count + w > wordsPerPart) { parts.push(cur); cur = []; count = 0; }
      cur.push(piece);
      count += w;
    }
    if (cur.length || !parts.length) parts.push(cur);

    const base = safeName(title, 50) + '-for-' + target;
    return parts.map((items, i) => {
      const partNote = parts.length > 1 ? `This is part ${i + 1} of ${parts.length}.${i === 0 ? ' Wait for all parts before answering.' : ''}` : '';
      let text;
      if (isClaude) {
        text = [intro, partNote, manyThreads ? '<posts>' : `<thread title="${esc(title)}">`, items.join('\n\n'), manyThreads ? '</posts>' : '</thread>',
          q && i === parts.length - 1 ? `\n<question>\n${q}\n</question>` : ''].filter(Boolean).join('\n');
      } else {
        text = [intro, partNote, `# ${title}`, '', items.join('\n\n---\n\n'),
          q && i === parts.length - 1 ? `\n---\n\nQuestion: ${q}` : ''].filter(Boolean).join('\n');
      }
      return { name: base + (parts.length > 1 ? `-part${i + 1}of${parts.length}` : '') + '.md', text, words: words(text) };
    });
  }

  /**
   * A forum index for an AI: one entry per thread, so it can build a table of contents.
   * rows: the threads (already filtered); saved: Map threadKey → saved thread; filters: plain words.
   */
  function forumAiIndex({ target, ix, rows, saved, filters, question }) {
    const isClaude = target === 'claude';
    const where = (ix.section ? ix.section + ' › ' : '') + ix.forumName;
    const day = (iso) => (iso ? String(iso).slice(0, 10) : '');
    const intro = [
      `Below is a list of discussion threads from the “${where}” section of an online forum (${ix.forumUrl}).`,
      `There are ${rows.length} threads${filters ? ' (' + filters + ')' : ''}. Each has its title, who started it and when, how many replies and views it has (rounded by the forum, e.g. 2K), how many pages long it is, when it last had a post, and its link.`,
      'Use the titles and figures to organise the threads. Don\'t invent threads that are not in the list, and always give each thread\'s link.',
      '',
    ].join('\n');
    const line = (t) => {
      const st = saved.get(t.threadKey);
      const have = st ? (st.pages || []).length : 0;
      return { t, have };
    };
    let body;
    if (isClaude) {
      body = '<threads forum="' + esc(where) + '">\n' + rows.map((t) => {
        const { have } = line(t);
        const a = [`title="${esc(t.title)}"`, `started_by="${esc(t.starter || '')}"`, `started="${day(t.started)}"`,
          `replies="${t.replies == null ? '' : t.replies}"`, `views="${t.views == null ? '' : t.views}"`, `pages="${t.lastPage || 1}"`,
          `last_post="${day(t.lastPost)}"`, `url="${esc(t.url)}"`];
        if (t.prefix) a.push(`label="${esc(t.prefix)}"`);
        if (t.sticky) a.push('sticky="yes"');
        if (have) a.push(`pages_i_saved="${have}"`);
        return `<thread ${a.join(' ')}/>`;
      }).join('\n') + '\n</threads>';
    } else {
      body = `# ${where}: ${rows.length} threads\n\n| Thread | Started by | Started | Replies | Views | Pages | Last post |\n|---|---|---|---|---|---|---|\n` +
        rows.map((t) => `| [${String(t.title).replace(/\|/g, '/')}](${t.url})${t.prefix ? ' (' + t.prefix + ')' : ''}${t.sticky ? ' (sticky)' : ''} | ${t.starter || ''} | ${day(t.started)} | ${t.replies == null ? '' : t.replies} | ${t.views == null ? '' : t.views} | ${t.lastPage || 1} | ${day(t.lastPost)} |`).join('\n');
    }
    const q = question ? question.trim() : '';
    const text = [intro, body, q ? (isClaude ? `\n<question>\n${q}\n</question>` : `\n---\n\nQuestion: ${q}`) : ''].filter(Boolean).join('\n');
    return { name: safeName(ix.forumName + ' index', 50) + '-for-' + target + '.md', text, words: (text.match(/\S+/g) || []).length };
  }

  root.TKFormat = {
    hash8, safeName, threadDir, pageName, filePath, nonThreadPath, esc,
    pageHtml, pageMarkdown, postMarkdown, threadIndexHtml, rootIndexHtml, README, cleanPostHtml,
    forumDir, forumRows, forumIndexHtml, shortCount,
    AI_TARGETS, aiExport, forumAiIndex,
  };
})(typeof self !== 'undefined' ? self : this);
