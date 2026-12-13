/* Test-only: a made-up subforum list page shaped like a XenForo 2 "forum_view" page (the way
   diyAudio shows a subforum's threads). Names, numbers and threads are invented. */
const BASE = 'https://www.diyaudio.com/community';

function row(t) {
  const url = `${BASE}/threads/${t.slug}.${t.id}/`;
  const jump = t.pages > 1
    ? `<span class="structItem-pageJump"><a href="${url}page-2">2</a><a href="${url}page-${t.pages}">${t.pages}</a></span>` : '';
  return `
<div class="structItem structItem--thread${t.sticky ? ' is-sticky' : ''} js-inlineModContainer js-threadListItem-${t.id}" data-author="${t.by}">
  <div class="structItem-cell structItem-cell--main">
    <ul class="structItem-statuses">${t.sticky ? '<li><i class="structItem-status structItem-status--sticky" title="Sticky"></i></li>' : ''}</ul>
    <div class="structItem-title" uix-href="/community/threads/${t.slug}.${t.id}/unread">
      ${t.prefix ? `<a href="${BASE}/forums/amps.8/?prefix_id=3" class="labelLink"><span class="label label--blue">${t.prefix}</span></a>` : ''}
      <a href="${url}unread" class="" data-tp-primary="on" data-xf-init="preview-tooltip">${t.title}</a>
    </div>
    <div class="structItem-minor">
      <ul class="structItem-parts">
        <li><a href="${BASE}/members/x.1/" class="username" data-user-id="1">${t.by}</a></li>
        <li class="structItem-startDate"><a href="${url}" rel="nofollow"><time class="u-dt" datetime="${t.started}">date</time></a></li>
      </ul>
      ${jump}
    </div>
  </div>
  <div class="structItem-cell structItem-cell--meta" title="First message reaction score: 5">
    <dl class="pairs pairs--justified"><dt>Replies</dt><dd>${t.replies}</dd></dl>
    <dl class="pairs pairs--justified structItem-minor"><dt>Views</dt><dd>${t.views}</dd></dl>
  </div>
  <div class="structItem-cell structItem-cell--latest">
    <a href="${url}latest" rel="nofollow"><time class="structItem-latestDate u-dt" datetime="${t.latest}">date</time></a>
    <div class="structItem-minor"><a href="${BASE}/members/y.2/" class="username">${t.last}</a></div>
  </div>
</div>`;
}

const THREADS = {
  sticky: { id: '900001', slug: 'read-this-first', title: 'Read this first: amp camp rules', by: 'ModeratorX', started: '2012-06-30T02:55:02-0400', pages: 130, replies: '13K', views: '4M', latest: '2026-11-27T21:06:20-0500', last: 'Reader1', sticky: true },
  big: { id: '900002', slug: 'big-class-a-build', title: 'Big class A build', by: 'BuilderA', started: '2010-01-02T10:00:00-0500', pages: 900, replies: '18K', views: '6.2M', latest: '2026-12-10T08:00:00-0500', last: 'Reader2' },
  m2x: { id: '900003', slug: 'm2x-amplifier', title: 'M2X amplifier', by: 'BuilderB', started: '2016-03-04T12:00:00-0500', pages: 160, replies: '3.2K', views: '1.1M', latest: '2026-12-01T09:30:00-0500', last: 'Reader3', prefix: 'Amp' },
  sample: { id: '12345', slug: 'sample-speaker-build-thread', title: 'Sample Speaker Build Thread', by: 'SampleBuilder', started: '2019-05-05T05:05:05-0400', pages: 41, replies: '800', views: '95K', latest: '2026-10-10T10:10:10-0400', last: 'Reader4' },
  small: { id: '900005', slug: 'small-question', title: 'Small question about bias', by: 'BuilderB', started: '2025-02-02T02:02:02-0500', pages: 1, replies: '4', views: '312', latest: '2025-02-03T02:02:02-0500', last: 'Reader5' },
};

/** List page 1 has a sticky and three threads; page 2 repeats one (the list shifted) and adds one. */
function forumPage(page) {
  const list = page === 1 ? [THREADS.big, THREADS.m2x, THREADS.sample] : [THREADS.sample, THREADS.small];
  const sticky = page === 1 ? `<div class="structItemContainer-group structItemContainer-group--sticky">${row(THREADS.sticky)}</div>` : '';
  const pageUrl = `${BASE}/forums/amps.8/${page > 1 ? 'page-' + page : ''}`;
  return `<!DOCTYPE html>
<html data-template="forum_view"><head><meta charset="utf-8">
<title>Amps${page > 1 ? ' | Page ' + page : ''} | diyAudio</title>
<link rel="canonical" href="${pageUrl}">
<meta property="og:title" content="Amps">
</head>
<body data-template="forum_view">
<ul class="p-breadcrumbs" itemscope itemtype="https://schema.org/BreadcrumbList">
  <li itemprop="itemListElement"><a href="https://www.diyaudio.com/" itemprop="item"><span itemprop="name">Home</span></a></li>
  <li itemprop="itemListElement"><a href="${BASE}/forums/-/list#amplifiers.21" itemprop="item"><span itemprop="name">Amplifiers</span></a></li>
  <li itemprop="itemListElement"><span itemprop="name">Amps</span></li>
</ul>
<div class="p-title"><h1 class="p-title-value">Amps</h1></div>
<nav class="pageNavWrapper"><div class="pageNav"><ul class="pageNav-main">
  <li class="pageNav-page${page === 1 ? ' pageNav-page--current' : ''}"><a href="${BASE}/forums/amps.8/">1</a></li>
  <li class="pageNav-page${page === 2 ? ' pageNav-page--current' : ''}"><a href="${BASE}/forums/amps.8/page-2">2</a></li>
  <li class="pageNav-page"><a href="${BASE}/forums/amps.8/page-562">562</a></li>
</ul></div></nav>
<div class="structItemContainer">
${sticky}
<div class="structItemContainer-group js-threadList">${list.map(row).join('\n')}</div>
</div>
</body></html>`;
}

module.exports = { forumPage, THREADS };
