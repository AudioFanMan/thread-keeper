/* Test-only: builds pages of a large made-up XenForo thread (20 posts a page), the same markup
   as fixture-thread.html, for load testing. Deterministic: page N is always the same. */
'use strict';

const WORDS = ('amplifier tweeter woofer crossover capacitor inductor resistor notch filter impedance ' +
  'baffle cabinet port tuning measurement response phase driver midrange enclosure damping ' +
  'the a of and to in is that it with for on was this as but be have not are at by from ' +
  'schematic revision layout board solder wire voltage current power supply ground loop hum ' +
  'listening test sounds better worse bass treble detail imaging soundstage veneer finish').split(' ');
const AUTHORS = Array.from({ length: 60 }, (_, i) => 'Member' + (i + 1));

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function sentence(r) {
  const n = 6 + Math.floor(r() * 14);
  const w = Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]);
  w[0] = w[0][0].toUpperCase() + w[0].slice(1);
  return w.join(' ') + '.';
}

function paragraph(r) {
  return Array.from({ length: 2 + Math.floor(r() * 4) }, () => sentence(r)).join(' ');
}

const THREAD = { id: 99999, slug: 'big-sample-thread', pages: 700, perPage: 20 };

function postId(page, i) { return 2000000 + (page - 1) * THREAD.perPage + i; }

function pageHtml(page) {
  const r = rng(page * 7919);
  const base = `/community/threads/${THREAD.slug}.${THREAD.id}/`;
  const posts = [];
  for (let i = 0; i < THREAD.perPage; i++) {
    const id = postId(page, i);
    const num = (page - 1) * THREAD.perPage + i + 1;
    const author = AUTHORS[Math.floor(r() * AUTHORS.length)];
    const ts = 1200000000 + num * 3600;
    let body = '';
    if (num > 1 && r() < 0.35) {
      const qid = postId(page, Math.max(0, i - 1));
      body += `<blockquote data-quote="${AUTHORS[Math.floor(r() * AUTHORS.length)]}" data-source="post: ${qid}" class="bbCodeBlock bbCodeBlock--expandable bbCodeBlock--quote"><div class="bbCodeBlock-title">said:</div><div class="bbCodeBlock-content"><div class="bbCodeBlock-expandContent">${sentence(r)}</div><div class="bbCodeBlock-expandLink"><a>Click to expand...</a></div></div></blockquote>`;
    }
    const paras = 1 + Math.floor(r() * 4);
    for (let k = 0; k < paras; k++) body += paragraph(r) + '<br><br>\n';
    if (r() < 0.1) body += `<img src="/community/data/attachments/${num}/${id}-photo.jpg" class="bbImage" alt="photo">`;
    let attach = '';
    if (r() < 0.03) {
      attach = `<section class="message-attachments"><ul class="attachmentList"><li class="file"><a class="file-preview" href="/community/attachments/schematic-${num}-pdf.${id}/"></a><span class="file-name" title="schematic-${num}.pdf">schematic-${num}.pdf</span></li></ul></section>`;
    }
    posts.push(`
  <article class="message message--post js-post" data-author="${author}" data-content="post-${id}" id="js-post-${id}">
    <div class="message-cell message-cell--main">
      <header class="message-attribution message-attribution--split">
        <ul class="message-attribution-main listInline"><li><a href="${base}post-${id}"><time class="u-dt" datetime="${new Date(ts * 1000).toISOString()}" data-timestamp="${ts}">date</time></a></li></ul>
        <ul class="message-attribution-opposite"><li><a href="${base}post-${id}">#${num}</a></li></ul>
      </header>
      <div class="message-content"><div class="message-userContent"><article class="message-body"><div class="bbWrapper">${body}</div></article>${attach}</div></div>
      <footer class="message-footer"><div class="reactionsBar"><a class="reactionsBar-link">${Math.floor(r() * 9)} likes</a></div></footer>
    </div>
  </article>`);
  }
  // Pad with the kind of page furniture a real forum page carries (menus, sidebars), ~150 KB.
  const furniture = '<div class="p-nav">' + Array.from({ length: 1100 }, (_, k) => `<a href="/community/forums/f.${k}/" class="p-navEl">Forum section ${k}</a>`).join('') + '</div>';
  const navPages = [1, page - 1, page, page + 1, THREAD.pages].filter((p, i, a) => p >= 1 && p <= THREAD.pages && a.indexOf(p) === i);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Big Sample Thread | Page ${page}</title></head><body>
${furniture}
<div class="p-title"><h1 class="p-title-value">Big Sample Thread</h1></div>
<ul class="pageNav-main">${navPages.map((p) => `<li class="pageNav-page${p === page ? ' pageNav-page--current' : ''}"><a href="${base}page-${p}">${p}</a></li>`).join('')}</ul>
<div class="block-body">${posts.join('')}</div>
${furniture.replace('p-nav', 'p-footer')}
</body></html>`;
}

module.exports = { THREAD, pageHtml };
