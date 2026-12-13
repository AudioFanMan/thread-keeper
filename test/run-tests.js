/* End-to-end test: runs the extension's real scripts in Chromium against a sample XenForo thread page.
   The forum is simulated: no request leaves this machine. Usage: node test/run-tests.js [screenshot-dir] */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { forumPage } = require('./fixture-forum');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.argv[2] || null;
const ORIGIN = 'https://www.diyaudio.com';
const THREAD = ORIGIN + '/community/threads/sample-speaker-build-thread.12345/';
const LIB = ORIGIN + '/__ext/library/library.html';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let failures = 0;
function check(name, cond, detail) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : '  → ' + JSON.stringify(detail)));
  if (!cond) failures++;
}

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await context.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
  const requests = [];
  context._tkRoute = (route) => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    if (url.origin !== ORIGIN) return route.fulfill({ status: 404, body: '' });
    if (url.pathname.startsWith('/__ext/')) {
      const file = path.join(ROOT, url.pathname.slice('/__ext/'.length));
      if (!file.startsWith(ROOT) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
    }
    if (url.pathname.startsWith('/community/threads/')) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, 'fixture-thread.html')) });
    }
    if (url.pathname.startsWith('/community/forums/')) {
      const m = url.pathname.match(/page-(\d+)/);
      return route.fulfill({ status: 200, contentType: 'text/html', body: forumPage(m ? +m[1] : 1) });
    }
    if (url.pathname.endsWith('.png')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    if (url.pathname.startsWith('/community/attachments/')) {
      return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'content-disposition': 'attachment; filename="crossover-revC.pdf"' }, body: '%PDF-1.4 test' });
    }
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  };
  await context.route('**/*', context._tkRoute);

  /* ---- 1. URL parsing ---- */
  const page = await context.newPage();
  page.on('pageerror', (e) => check('no page errors', false, e.message));
  await page.goto(THREAD + 'page-3');
  for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js']) await page.addScriptTag({ url: ORIGIN + '/__ext/' + f });
  const urls = await page.evaluate(() => [
    TKParse.parseThreadUrl('https://www.diyaudio.com/community/threads/the-elsinore-project-thread.97043/'),
    TKParse.parseThreadUrl('https://www.diyaudio.com/community/threads/the-elsinore-project-thread.97043/page-712'),
    TKParse.parseThreadUrl('https://www.diyaudio.com/community/threads/the-elsinore-project-thread.97043/post-7654321'),
    TKParse.parseThreadUrl('https://www.diyaudio.com/community/forums/multi-way.7/'),
  ]);
  check('thread URL: id', urls[0].threadId === '97043', urls[0]);
  check('thread URL: base address', urls[0].threadUrl === 'https://www.diyaudio.com/community/threads/the-elsinore-project-thread.97043/', urls[0]);
  check('thread URL: page number', urls[1].urlPage === 712, urls[1]);
  check('thread URL: post link', urls[2].threadId === '97043' && urls[2].urlPage === null, urls[2]);
  check('forum list is not a thread', urls[3] === null);

  /* ---- 2. Parsing the sample page ---- */
  const parsed = await page.evaluate(() => TKParse.parse(document, location.href));
  check('finds 3 posts', parsed.posts.length === 3, parsed.posts.length);
  check('thread title', parsed.threadTitle === 'Design Sample Speaker Build Thread', parsed.threadTitle);
  check('page 3 of 41', parsed.page === 3 && parsed.lastPage === 41, [parsed.page, parsed.lastPage]);
  const [p1, p2, p3] = parsed.posts;
  check('post number, author, id', p1.postNumber === 41 && p1.author === 'SampleDesigner' && p1.postId === '1000041', p1);
  check('post date', p1.datetime === '2008-03-14T13:30:00.000Z', p1.datetime);
  check('permalink', p1.url === THREAD + 'post-1000041', p1.url);
  check('text keeps line breaks', /notch filter at 3\.2 kHz\.\nParts list/.test(p1.text), p1.text);
  check('image found, smiley skipped', p1.images.length === 1 && p1.images[0].endsWith('1001-crossover-revc.png'), p1.images);
  check('attachment found', p1.attachments.length === 1 && p1.attachments[0].name === 'crossover-revC.pdf', p1.attachments);
  check('reactions', /12 others/.test(p1.reactions), p1.reactions);
  check('quote left out of text', !p2.text.includes('revision C') && p2.text.startsWith('Thanks!'), p2.text);
  check('quote recorded', p2.quotes[0].author === 'SampleDesigner' && p2.quotes[0].postId === '1000041', p2.quotes);
  check('"Click to expand" removed', !p2.html.includes('Click to expand'), p2.html);
  check('stored links are absolute', p1.html.includes('src="https://www.diyaudio.com/community/data/attachments/1/1001-crossover-revc.png"'));
  check('post without data-author', p3.author === 'QuietReader' && p3.postNumber === 43, p3);

  /* ---- 3. Content script: saving and bookmark buttons ---- */
  await page.addStyleTag({ url: ORIGIN + '/__ext/src/content.css' });
  await page.addScriptTag({ url: ORIGIN + '/__ext/src/content.js' });

  /* ---- 3a. Per-tab switch ---- */
  await page.waitForTimeout(300);
  check('off by default: nothing saved', (await page.evaluate(() => TKDB.counts())).pages === 0);
  check('off by default: no buttons on the page', (await page.locator('.tk-star, .tk-libbtn, .tk-toast').count()) === 0);
  check('off by default: status says off', (await page.evaluate(() => browser.tabs.sendMessage(1, { type: 'pageStatus' }))).on === false);

  // What the toolbar switch does: switch this tab (tab 1) on.
  const switched = await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  check('switching on saves the page at once', switched.saved === true && switched.on === true && switched.posts === 3, switched);
  await page.waitForSelector('.tk-toast');
  check('saved notice', (await page.textContent('.tk-toast')).includes('Saved page 3 of 41 · 3 posts'));
  check('3 star buttons', (await page.locator('.tk-star').count()) === 3);
  check('toolbar badge shows post count for this tab only', (await page.evaluate(() => window.__tkBadges)).includes('1:3'));

  const tabs = await page.evaluate(async () => {
    const out = {};
    out.thisTab = (await handle({ type: 'tabState' }, { tab: { id: 1 } })).on;
    out.otherTab = (await handle({ type: 'tabState' }, { tab: { id: 2 } })).on;
    // A tab opened from tab 1 (e.g. "open page 5 in new tab") follows it; one opened from tab 2 doesn't.
    window.__tkTabEvents.created.forEach((fn) => fn({ id: 5, openerTabId: 1 }));
    window.__tkTabEvents.created.forEach((fn) => fn({ id: 6, openerTabId: 2 }));
    out.childOfOn = (await handle({ type: 'tabState' }, { tab: { id: 5 } })).on;
    out.childOfOff = (await handle({ type: 'tabState' }, { tab: { id: 6 } })).on;
    // Closing a tab forgets it
    window.__tkTabEvents.removed.forEach((fn) => fn(5));
    out.closedTab = (await handle({ type: 'tabState' }, { tab: { id: 5 } })).on;
    // The "every tab" setting switches unknown tabs on, but not ones switched off by hand
    await handle({ type: 'setTabOn', tabId: 7, on: false }, {});
    await browser.storage.local.set({ settings: { autoAllTabs: true } });
    out.autoNewTab = (await handle({ type: 'tabState' }, { tab: { id: 8 } })).on;
    out.autoManualOff = (await handle({ type: 'tabState' }, { tab: { id: 7 } })).on;
    await browser.storage.local.set({ settings: {} });
    return out;
  });
  check('this tab is on', tabs.thisTab === true, tabs);
  check('other tabs stay off', tabs.otherTab === false, tabs);
  check('tab opened from an on tab is on', tabs.childOfOn === true, tabs);
  check('tab opened from an off tab is off', tabs.childOfOff === false, tabs);
  check('closed tab is forgotten', tabs.closedTab === false, tabs);
  check('"every tab" setting switches new tabs on', tabs.autoNewTab === true, tabs);
  check('"every tab" setting respects a tab switched off', tabs.autoManualOff === false, tabs);

  // Switch off: buttons go away. Switch on again: they come back.
  const off = await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: false }));
  check('switching off reports off', off.on === false, off);
  check('switching off removes buttons from the page', (await page.locator('.tk-star, .tk-libbtn').count()) === 0);
  check('badge cleared when off', (await page.evaluate(() => window.__tkBadges.slice(-1)[0])) === '1:');
  await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  await page.waitForSelector('.tk-libbtn');
  check('switching on again brings buttons back once', (await page.locator('.tk-star').count()) === 3);
  check('saving again does not duplicate', (await page.evaluate(() => TKDB.counts())).posts === 3);

  /* ---- 3b. Only save again when the page changed ---- */
  const pageKey = 'https://www.diyaudio.com/community/threads/sample-speaker-build-thread.12345/page-3';
  const pageRec = () => page.evaluate((k) => TKDB.get('pages', k), pageKey);
  const toggle = async () => {
    await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: false }));
    return page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  };
  const first = await pageRec();
  check('page fingerprint stored', typeof first.fingerprint === 'string' && first.fingerprint.length >= 16, first.fingerprint);
  // The switch-on above already revisited the unchanged page:
  check('unchanged revisit says so', /already saved, no changes since/.test(await page.textContent('.tk-toast')), await page.textContent('.tk-toast'));
  await page.waitForTimeout(20);
  let st = await toggle();
  let rec = await pageRec();
  check('unchanged revisit is not saved again', st.unchanged === true && rec.savedAt === first.savedAt && rec.checkedAt > first.savedAt, [st, rec.savedAt, first.savedAt, rec.checkedAt]);
  check('unchanged revisit still shows buttons', st.stars === 3 && (await page.locator('.tk-star').count()) === 3, st.stars);

  await page.evaluate(() => { document.querySelector('[data-content="post-1000041"] .reactionsBar-link').textContent = 'Someone and 99 others'; });
  st = await toggle();
  check('a likes-only change is not a change', st.unchanged === true, st);

  await page.evaluate(() => { document.querySelector('[data-content="post-1000043"] .bbWrapper').append(' EDIT: found a veneer supplier.'); });
  await page.waitForTimeout(20);
  st = await toggle();
  rec = await pageRec();
  check('an edited post is saved again', st.unchanged === false && rec.savedAt > first.savedAt && rec.fingerprint !== first.fingerprint, [st, rec.savedAt, first.savedAt]);
  check('the edit is in the library', (await page.evaluate(() => TKDB.get('posts', 'www.diyaudio.com:1000043'))).text.includes('found a veneer supplier'));
  check('save notice after an edit', /^★ Thread Keeper: Saved page 3 of 41/.test(await page.textContent('.tk-toast')));

  const beforeForce = rec.savedAt;
  await page.waitForTimeout(20);
  st = await page.evaluate(() => browser.tabs.sendMessage(1, { type: 'captureNow' }));
  rec = await pageRec();
  check('"Save just this page" always saves a fresh copy', st.unchanged === false && rec.savedAt > beforeForce, [st, rec.savedAt, beforeForce]);
  check('page count still 1 and posts still 3', JSON.stringify([(await page.evaluate(() => TKDB.counts())).pages, (await page.evaluate(() => TKDB.counts())).posts]) === '[1,3]');

  async function bookmark(postId, tags, note) {
    await page.click(`[data-content="post-${postId}"] .tk-star`);
    await page.fill('.tk-pop .tk-tags', tags);
    await page.fill('.tk-pop .tk-note', note);
    if (SHOTS && postId === '1000041') await page.screenshot({ path: path.join(SHOTS, '1-forum-bookmark.png'), clip: { x: 0, y: 150, width: 1200, height: 520 } });
    await page.click('.tk-pop .tk-save');
    await page.waitForFunction((id) => document.querySelector(`[data-content="post-${id}"] .tk-star`).textContent === '★ Bookmarked', postId);
  }
  await bookmark('1000041', 'schematic, BOM', 'Rev C crossover + parts list');
  await bookmark('1000042', 'measurements', '');
  check('button shows Bookmarked', (await page.textContent('[data-content="post-1000041"] .tk-star')) === '★ Bookmarked');
  check('unbookmarked post shows Bookmark', (await page.textContent('[data-content="post-1000043"] .tk-star')) === '☆ Bookmark');
  check('bookmark button sits next to the post number', await page.evaluate(() => !!document.querySelector('[data-content="post-1000043"] .message-attribution-opposite .tk-star')));
  check('library button on page', await page.isVisible('.tk-libbtn'));
  check('save notice has Open library link', await page.isVisible('.tk-toast .tk-toast-link'));

  // Wait for the image and PDF downloads
  let counts;
  for (let i = 0; i < 40; i++) {
    counts = await page.evaluate(() => TKDB.counts());
    if (counts.files >= 2) break;
    await page.waitForTimeout(100);
  }
  check('image and attachment saved', counts.files === 2, counts);
  check('page, thread, posts, bookmarks stored', counts.pages === 1 && counts.threads === 1 && counts.posts === 3 && counts.bookmarks === 2, counts);
  const snap = await page.evaluate(async () => (await TKDB.getAll('snapshots'))[0]);
  check('snapshot has no scripts or extension buttons', !/<script/i.test(snap.html) && !snap.html.includes('tk-star'));
  check('snapshot keeps the page address', snap.html.includes('<base href="https://www.diyaudio.com/community/threads/sample-speaker-build-thread.12345/page-3">'));
  const pdf = await page.evaluate(async () => {
    const f = (await TKDB.getAll('files')).find((x) => x.type === 'application/pdf');
    return f && { name: f.name, size: f.size };
  });
  check('attachment file name kept', pdf && pdf.name === 'crossover-revC.pdf', pdf);

  // Visiting again must not duplicate anything. This time the forum hides the post-number area,
  // to check the bookmark button still finds a visible place.
  await page.reload();
  await page.addStyleTag({ content: '.message-attribution-opposite { display: none !important; }' });
  await page.addStyleTag({ url: ORIGIN + '/__ext/src/content.css' });
  for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js', 'src/content.js']) await page.addScriptTag({ url: ORIGIN + '/__ext/' + f });
  await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  await page.waitForSelector('.tk-toast');
  counts = await page.evaluate(() => TKDB.counts());
  check('revisit does not duplicate', counts.posts === 3 && counts.pages === 1, counts);
  check('bookmarks show after revisit', (await page.textContent('[data-content="post-1000041"] .tk-star')) === '★ Bookmarked');
  const visible = await page.$$eval('.tk-star', (bs) => bs.filter((b) => b.getBoundingClientRect().width > 10).length);
  check('buttons stay visible when the forum hides the post-number area', visible === 3, visible);
  check('snapshot leaves out the add-on buttons', await page.evaluate(async () => {
    const s = (await TKDB.getAll('snapshots'))[0].html;
    return !s.includes('tk-libbtn') && !s.includes('tk-star');
  }));

  /* ---- 4. Library ---- */
  const lib = await context.newPage();
  lib.on('pageerror', (e) => check('no library errors', false, e.message));
  await lib.goto(LIB + '#welcome');
  await lib.waitForSelector('#view-welcome.active');
  check('welcome page shows', (await lib.textContent('#view-welcome h1')) === 'Welcome to Thread Keeper');
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '0-library-welcome.png'), fullPage: true });
  await lib.goto(LIB + '#search');
  await lib.waitForSelector('.result');
  check('search lists all posts', (await lib.textContent('#search-summary')).startsWith('3 of 3'));
  await lib.fill('#q', 'notch');
  await lib.waitForFunction(() => document.querySelectorAll('.result').length === 1);
  check('search finds "notch"', (await lib.innerHTML('.result-snippet')).includes('<mark>notch</mark>'));
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '2-library-search.png') });
  await lib.fill('#q', '"port tuning" author:samplebuilder');
  await lib.waitForFunction(() => document.querySelectorAll('.result').length === 1 && document.querySelector('.result').textContent.includes('SampleBuilder'));
  check('phrase + author search', true);
  await lib.fill('#q', 'tag:schematic');
  await lib.waitForFunction(() => document.querySelectorAll('.result').length === 1 && document.querySelector('.result').textContent.includes('#41'));
  check('tag search', true);
  await lib.fill('#q', 'veneer -source');
  await lib.waitForFunction(() => document.querySelector('#search-summary').textContent.startsWith('0 of'));
  check('exclude word', true);
  await lib.fill('#q', '');
  await lib.check('#f-att');
  await lib.waitForFunction(() => document.querySelectorAll('.result').length === 1 && document.querySelector('.result').textContent.includes('#41'));
  check('"with attachments" filter', true);

  await lib.goto(LIB + '#threads');
  await lib.waitForSelector('.thread-card');
  check('thread map has 41 pages, 1 saved', (await lib.locator('.coverage a').count()) === 41 && (await lib.locator('.coverage a.have').count()) === 1);
  check('unsaved page links to forum', (await lib.getAttribute('.coverage a:nth-child(2)', 'href')) === THREAD + 'page-2');
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '3-library-threads.png') });

  /* ---- 4b. Forum indexes: a subforum's list pages become one index, one line per thread ---- */
  const FORUM = ORIGIN + '/community/forums/amps.8/';
  const fp = await context.newPage();
  fp.on('pageerror', (e) => check('no forum page errors', false, e.message));
  const parsedForum = await (async () => {
    await fp.goto(FORUM + '?order=view_count&direction=desc');
    for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/parse.js', 'src/background.js']) await fp.addScriptTag({ url: ORIGIN + '/__ext/' + f });
    return fp.evaluate(() => TKParse.parseForum(document, location.href));
  })();
  check('forum list: recognised', parsedForum && parsedForum.forumKey === 'www.diyaudio.com:forum:8' && parsedForum.forumName === 'Amps', parsedForum && parsedForum.forumKey);
  check('forum list: page 1 of 562, sorted by views', parsedForum.page === 1 && parsedForum.lastPage === 562 && parsedForum.order === 'view_count desc', [parsedForum.page, parsedForum.lastPage, parsedForum.order]);
  const m2x = parsedForum.threads.find((t) => t.title === 'M2X amplifier');
  check('forum list: one line per thread, thread pages not listed', parsedForum.threads.length === 4 && parsedForum.threads.every((t) => /\/threads\/[^/]+\.\d+\/$/.test(t.url)), parsedForum.threads.map((t) => t.url));
  check('forum list: thread details', m2x && m2x.threadKey === 'www.diyaudio.com:900003' && m2x.lastPage === 160 && m2x.replies === 3200 && m2x.views === 1100000
    && m2x.starter === 'BuilderB' && m2x.prefix === 'Amp' && m2x.started.startsWith('2016-03-04') && m2x.lastPoster === 'Reader3', m2x);
  check('forum list: where it sits (breadcrumb)', parsedForum.section === 'Amplifiers', parsedForum.section);
  check('forum list: sticky marked', parsedForum.threads[0].sticky === true && parsedForum.threads[1].sticky === false);
  check('forum list: rounded counts read', (await fp.evaluate(() => [TKParse.countOf('2K'), TKParse.countOf('6.2M'), TKParse.countOf('1,234'), TKParse.countOf('')])).join() === '2000,6200000,1234,', null);
  check('thread page is not a forum list', (await fp.evaluate(() => TKParse.parseForumUrl('https://www.diyaudio.com/community/threads/x.5/'))) === null);

  // Visiting list pages with Thread Keeper on adds them to the index
  await fp.addStyleTag({ url: ORIGIN + '/__ext/src/content.css' });
  await fp.addScriptTag({ url: ORIGIN + '/__ext/src/content.js' });
  const fSaved = await fp.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  check('forum list page: saved as part of the forum', fSaved.saved && fSaved.forum === 'Amps' && fSaved.threads === 4, fSaved);
  await fp.waitForSelector('.tk-toast');
  check('forum list page: notice says threads were added', (await fp.textContent('.tk-toast')).includes('Added 4 threads to your Amps index (list page 1 of 562)'));
  check('forum list page: no bookmark buttons', (await fp.locator('.tk-star').count()) === 0);
  // Page 2 (in this test, through the same background as a second visit)
  const fl2 = await fp.evaluate(async (html) => {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const forum = TKParse.parseForum(doc, 'https://www.diyaudio.com/community/forums/amps.8/page-2?order=view_count&direction=desc');
    await browser.runtime.sendMessage({ type: 'savePage', url: 'https://www.diyaudio.com/community/forums/amps.8/page-2?order=view_count&direction=desc', title: 'Amps | Page 2', host: 'www.diyaudio.com', parsed: null, forum, snapshot: html, fingerprint: 'p2' });
    const ix = (await TKDB.forumIndexes())[0];
    return { n: ix.threads.size, pages: ix.listPages.length, name: ix.forumName };
  }, forumPage(2));
  check('forum index: two list pages combine into one index', fl2.pages === 2 && fl2.name === 'Amps', fl2);
  check('forum index: a thread on both pages is still one line', fl2.n === 5, fl2);
  const listRec = await fp.evaluate(() => TKDB.get('pages', location.href.split('#')[0]));
  check('forum list page: kept in Saved pages too', listRec && listRec.forumKey === 'www.diyaudio.com:forum:8' && listRec.title === 'Amps' && listRec.hasSnapshot, listRec && listRec.title);

  // An older saved copy of a list page (saved before this version) is read when the library opens
  await fp.evaluate(async (html) => {
    const url = 'https://www.diyaudio.com/community/forums/other-amps.9/?order=view_count&direction=desc';
    await TKDB.put('pages', { url, host: 'www.diyaudio.com', title: 'Other | diyAudio', threadKey: null, page: null, postCount: 0, size: html.length, hasSnapshot: true, savedAt: Date.now() - 1000, checkedAt: Date.now() });
    await TKDB.put('snapshots', { url, html: html.replace(/Amps/g, 'Other amps') });
  }, forumPage(1));

  await lib.goto(LIB + '#forums');
  await lib.waitForSelector('#forum-body tr');
  await lib.waitForFunction(() => document.querySelectorAll('#forum-pick option').length === 2);
  check('library: older saved list page read into its own index', (await lib.$$eval('#forum-pick option', (o) => o.map((x) => x.textContent))).join('|') === 'Amps (5)|Other amps (4)');
  check('library: forum index lists each thread once', (await lib.locator('#forum-body tr').count()) === 5);
  check('library: most viewed first, sticky included', (await lib.textContent('#forum-body tr:first-child td:nth-child(2) a')).startsWith('Big class A build'));
  check('library: index says how much of the list was visited', (await lib.textContent('#forum-summary')).includes('5 threads from 2 list pages') && (await lib.textContent('#forum-summary')).includes('562 pages'));
  const sampleRow = lib.locator('#forum-body tr', { hasText: 'Sample Speaker Build Thread' });
  check('library: saved thread opens in the reader', (await sampleRow.locator('td:nth-child(2) a').first().getAttribute('href')) === '#reader/' + encodeURIComponent('www.diyaudio.com:12345') + '/3');
  check('library: saved thread shows pages saved', (await sampleRow.locator('td:nth-child(7)').textContent()) === '1 of 41');
  check('library: unsaved thread opens on the forum', (await lib.locator('#forum-body tr', { hasText: 'M2X amplifier' }).locator('td:nth-child(2) a').first().getAttribute('href')) === ORIGIN + '/community/threads/m2x-amplifier.900003/');
  await lib.fill('#forum-find', 'm2x');
  await lib.waitForFunction(() => document.querySelectorAll('#forum-body tr').length === 1);
  check('library: find a thread by name', (await lib.textContent('#forum-body tr')).includes('M2X amplifier'));
  await lib.click('#forum-body tr .pin');
  await lib.fill('#forum-find', '');
  await lib.waitForFunction(() => document.querySelectorAll('#forum-body tr').length === 5);
  check('library: pinned thread goes to the top', (await lib.textContent('#forum-body tr:first-child')).includes('M2X amplifier') && (await lib.getAttribute('#forum-body tr:first-child', 'class')) === 'pinned');
  await lib.selectOption('#forum-sort', 'latest');
  check('library: sort by latest post keeps the pin first', (await lib.textContent('#forum-body tr:nth-child(2)')).includes('Big class A build'));
  await lib.selectOption('#forum-sort', 'views');
  const fhtml = await lib.evaluate(() => {
    const ix = forumState.indexes[0];
    return TKFormat.forumIndexHtml(ix, state.threads, new Map(), forumState.pins, true);
  });
  check('index web page: one row per thread, pinned first', (fhtml.match(/<tr data-find/g) || []).length === 5 && fhtml.indexOf('M2X amplifier') < fhtml.indexOf('Big class A build'));
  check('index web page: links a saved thread to its folder', fhtml.includes('href="../../../threads/diyaudio.com/12345-sample-speaker-build-thread/index.html"'));
  check('index web page: folder path', (await lib.evaluate(() => TKFormat.forumDir(forumState.indexes[0]))) === 'forums/diyaudio.com/8-amps');
  check('library: one line per thread, with who started it', (await lib.locator('#forum-body tr', { hasText: 'M2X amplifier' }).locator('td').count()) === 7
    && (await lib.locator('#forum-body tr', { hasText: 'M2X amplifier' }).locator('td:nth-child(3)').textContent()) === 'BuilderB'
    && (await lib.locator('#forum-body tr', { hasText: 'M2X amplifier' }).locator('td:nth-child(2) div').count()) === 0);
  const rowHeights = await lib.$$eval('#forum-body tr', (trs) => trs.map((tr) => tr.getBoundingClientRect().height));
  check('library: every row is a single line high', Math.max(...rowHeights) < 40, rowHeights);
  check('library: no replies/views filters', (await lib.locator('#forum-min-replies, #forum-min-views, #forum-starter, #forum-saved').count()) === 0);
  check('library: summary shows where the forum sits', (await lib.textContent('#forum-summary')).startsWith('Amplifiers › Amps:'));

  // Ask an AI about the forum's list
  await lib.click('#forum-ask');
  await lib.waitForSelector('#view-ask.active');
  check('ask: forum list chosen', await lib.isChecked('input[name="ask-scope"][value="forum"]'));
  check('ask: forum picked, with its thread count', (await lib.$eval('#ask-forum', (sel) => sel.selectedOptions[0].textContent)) === 'Amps (5 threads)');
  check('ask: suggests a table of contents request', (await lib.inputValue('#ask-question')) === 'Make a table of contents for these threads, grouped by topic (for example by amplifier or project), with each thread’s link.');
  check('ask: Nelson Pass list added when he started threads', (await lib.evaluate(() => forumQuestion({ threads: new Map([['1', { starter: 'Nelson Pass' }]]) }))).endsWith('Then add a separate list of all the threads started by Nelson Pass.'));
  await lib.selectOption('#ask-forum', 'www.diyaudio.com:forum:9');
  check('ask: changing forum', (await lib.$eval('#ask-forum', (sel) => sel.selectedOptions[0].textContent)) === 'Other amps (4 threads)');
  await lib.selectOption('#ask-forum', 'www.diyaudio.com:forum:8');
  await lib.fill('#ask-question', 'TOC please');
  await lib.click('#ask-form button[type="submit"]');
  await lib.waitForSelector('.ask-parts li');
  check('ask: one file', (await lib.locator('.ask-parts li').count()) === 1 && (await lib.textContent('.ask-parts .name')) === 'Amps-threads.md', await lib.textContent('.ask-parts .name'));
  const aiFile = await lib.evaluate(() => TKFormat.forumAiIndex({ ix: askForum(), rows: forumSorted(askForum(), 'views'), question: 'TOC please' }).text);
  const aiLines = aiFile.trim().split('\n');
  check('ask file: forum name only, then the threads', aiLines[0] === 'Forum: Amps' && aiLines[2] === '5 threads:' && aiLines[4] === '| Thread | Started by | Replies | Views | Link |', aiLines.slice(0, 6));
  check('ask file: one line per thread: title, starter, replies, views, link',
    aiLines.includes('| M2X amplifier | BuilderB | 3.2K | 1.1M | https://www.diyaudio.com/community/threads/m2x-amplifier.900003/ |'), aiFile);
  check('ask file: 5 thread lines, request at the end', aiLines.filter((l) => /^\| .* \| https:/.test(l)).length === 5 && aiLines[aiLines.length - 1] === 'TOC please');
  check('ask file: nothing else (no dates, pages, section or posts)', !/2016|Amplifiers|pages|sticky|Reader3|<post/.test(aiFile), aiFile);
  await lib.fill('#ask-question', '');
  await lib.goto(LIB + '#forums');
  await lib.waitForSelector('#forum-body tr');
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '3b-library-forums.png') });
  await lib.goto(LIB + '#pages');
  await lib.waitForSelector('#pages-body tr');
  check('saved pages: list page links to its forum index', (await lib.locator('#pages-body a', { hasText: 'Forum index' }).count()) >= 2);

  /* ---- 4c. About: version and update check ---- */
  const myVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).version;
  let gh = { status: 200, body: { tag_name: 'v9.9.9', name: 'Thread Keeper 9.9.9: a test release', html_url: 'https://github.com/AudioFanMan/thread-keeper/releases/tag/v9.9.9',
    assets: [{ name: 'thread-keeper-helper-windows.zip', browser_download_url: 'https://github.com/x/helper.zip' }, { name: 'thread-keeper-9.9.9.xpi', browser_download_url: 'https://github.com/AudioFanMan/thread-keeper/releases/download/v9.9.9/thread-keeper-9.9.9.xpi' }] } };
  const ghAsked = [];
  await lib.route('https://api.github.com/**', (route) => {
    ghAsked.push({ url: route.request().url(), cookie: route.request().headers().cookie || '' });
    route.fulfill({ status: gh.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(gh.body) });
  });
  await lib.goto(LIB + '#about');
  await lib.waitForSelector('#about-update.avail');
  check('about: About is the last tab', (await lib.$$eval('.top nav a', (a) => a.map((x) => x.textContent))).pop() === 'About');
  check('about: shows the installed version', (await lib.textContent('#about-version')) === myVersion);
  check('about: newer version offered', (await lib.textContent('#about-update')).includes('Version 9.9.9 is available.') && (await lib.textContent('#about-update')).includes('What’s new: a test release'));
  await lib.click('#about-update button');
  check('about: install button opens the add-on file', (await lib.evaluate(() => window.__tkTabsCreated || [])).pop() === 'https://github.com/AudioFanMan/thread-keeper/releases/download/v9.9.9/thread-keeper-9.9.9.xpi');
  check('about: asks GitHub only for the latest release, with nothing about the user', ghAsked.length === 1 && ghAsked[0].url === 'https://api.github.com/repos/AudioFanMan/thread-keeper/releases/latest' && !ghAsked[0].cookie, ghAsked);
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '3c-library-about.png') });
  gh = { status: 200, body: Object.assign({}, gh.body, { tag_name: 'v' + myVersion }) };
  await lib.reload();
  await lib.waitForSelector('#about-update.ok');
  check('about: up to date', (await lib.textContent('#about-update')).includes('You’re up to date'));
  gh = { status: 200, body: Object.assign({}, gh.body, { tag_name: 'v0.0.1' }) };
  await lib.reload();
  await lib.waitForSelector('#about-update.ok');
  check('about: an older release on GitHub is not offered', !(await lib.textContent('#about-update')).includes('available'));
  gh = { status: 503, body: {} };
  await lib.reload();
  await lib.waitForSelector('#about-update.warn');
  check('about: GitHub unreachable says so and links the releases page', (await lib.textContent('#about-update')).includes('Couldn’t check') && (await lib.getAttribute('#about-update a', 'href')) === 'https://github.com/AudioFanMan/thread-keeper/releases');
  check('about: version numbers compare as numbers', (await lib.evaluate(() => [compareVersions('0.2.10', '0.2.9'), compareVersions('v0.2.5', '0.2.5'), compareVersions('0.3', '0.2.99'), compareVersions('0.2.4', '0.2.5')])).join() === '1,0,1,-1');
  await lib.unroute('https://api.github.com/**');
  await fp.close();

  await lib.goto(LIB + '#reader/' + encodeURIComponent('www.diyaudio.com:12345') + '/3/1000042');
  await lib.waitForSelector('article.post');
  check('reader shows 3 posts', (await lib.locator('article.post').count()) === 3);
  check('reader uses saved image', (await lib.getAttribute('#post-1000041 .post-body img', 'src')).startsWith('blob:'));
  check('reader links saved PDF', (await lib.getAttribute('#post-1000041 .attachments a', 'href')).startsWith('blob:'));
  check('reader removes unsafe link code', (await lib.getAttribute('#post-1000043 .post-body a', 'href')) === null && (await lib.getAttribute('#post-1000043 .post-body a', 'onclick')) === null);
  check('reader highlights linked post', await lib.evaluate(() => document.getElementById('post-1000042').classList.contains('highlight')));
  check('reader shows bookmark note', (await lib.textContent('#post-1000041 .post-note')) === 'Rev C crossover + parts list');
  if (SHOTS) {
    await lib.evaluate(() => window.scrollTo(0, 0));
    await lib.screenshot({ path: path.join(SHOTS, '4-library-reader.png') });
  }

  await lib.goto(LIB + '#contents/' + encodeURIComponent('www.diyaudio.com:12345'));
  await lib.waitForSelector('.toc-group');
  const groups = await lib.$$eval('.toc-group h3', (hs) => hs.map((h) => h.textContent));
  check('contents grouped by tag', JSON.stringify(groups) === JSON.stringify(['BOM (1)', 'measurements (1)', 'schematic (1)']), groups);
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '5-library-contents.png') });
  const bb = await lib.evaluate(() => tocBBCode('www.diyaudio.com:12345'));
  check('BBCode index', bb.includes("[*][URL='" + THREAD + "post-1000041']#41[/URL] SampleDesigner (2008-03-14) — Rev C crossover + parts list"), bb);
  const html = await lib.evaluate(() => tocHtml('www.diyaudio.com:12345'));
  check('web page index', html.includes('<h2>schematic</h2>') && html.includes(THREAD + 'post-1000041'));

  // Ask an AI
  await lib.goto(LIB + '#threads');
  await lib.waitForSelector('.thread-card');
  await lib.click('.thread-card >> text=Ask an AI');
  await lib.waitForSelector('#view-ask.active');
  check('ask: thread preselected with its saved pages', (await lib.inputValue('#ask-thread')) === 'www.diyaudio.com:12345' && (await lib.inputValue('#ask-from')) === '3' && (await lib.inputValue('#ask-to')) === '41');
  check('ask: says how many pages are saved', (await lib.textContent('#ask-thread-info')) === '1 of 39 pages in this range are saved');
  check('ask: Claude tip and link', (await lib.textContent('#ask-target-tip')).includes('Claude Project') && (await lib.getAttribute('#ask-target-tip a', 'href')) === 'https://claude.ai/new');
  await lib.fill('#ask-question', 'Which crossover revision is final?');
  await lib.click('#ask-form button[type=submit]');
  await lib.waitForSelector('.ask-parts li');
  check('ask: one file for 3 posts', (await lib.locator('.ask-parts li').count()) === 1 && /^3 posts/.test(await lib.textContent('#ask-msg')), await lib.textContent('#ask-msg'));
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '5b-library-ask.png'), fullPage: true });
  let [adl] = await Promise.all([lib.waitForEvent('download'), lib.click('.ask-parts li >> text=Download')]);
  let txt = fs.readFileSync(await adl.path(), 'utf8');
  check('ask: Claude file name', adl.suggestedFilename() === 'Design-Sample-Speaker-Build-Thread-for-claude.md', adl.suggestedFilename());
  check('ask: Claude file has tagged posts, my tags and the question',
    txt.includes('<thread title="Design Sample Speaker Build Thread">') && /<post number="41" author="SampleDesigner" date="2008-03-14" url="[^"]+" my_tags="schematic, BOM">/.test(txt)
    && txt.includes('<my_note>Rev C crossover + parts list</my_note>') && txt.includes('replying_to="SampleDesigner"')
    && txt.trim().endsWith('<question>\nWhich crossover revision is final?\n</question>')
    && txt.includes('cite the post numbers'), txt);
  // Another AI: Markdown, smaller parts
  await lib.check('input[name="ask-target"][value="chatgpt"]');
  check('ask: ChatGPT suggests its own size', (await lib.inputValue('#ask-words')) === '60000');
  await lib.fill('#ask-words', '1000');
  await lib.click('#ask-form button[type=submit]');
  await lib.waitForFunction(() => /for ChatGPT/.test(document.getElementById('ask-msg').textContent));
  [adl] = await Promise.all([lib.waitForEvent('download'), lib.click('.ask-parts li >> text=Download')]);
  txt = fs.readFileSync(await adl.path(), 'utf8');
  check('ask: ChatGPT gets Markdown', /-for-chatgpt\.md$/.test(adl.suggestedFilename()) && txt.includes('# Design Sample Speaker Build Thread') && txt.includes('## #41 · SampleDesigner · 2008-03-14') && !txt.includes('<post'), txt.slice(0, 300));
  // Bookmarks with a tag
  await lib.check('input[name="ask-scope"][value="bookmarks"]');
  check('ask: bookmark options appear', await lib.isVisible('#ask-bm-tag') && !(await lib.isVisible('#ask-thread')));
  await lib.fill('#ask-bm-tag', 'measurements');
  await lib.click('#ask-form button[type=submit]');
  await lib.waitForFunction(() => /^1 post/.test(document.getElementById('ask-msg').textContent));
  check('ask: only the tagged bookmark', true);
  // Search results
  await lib.evaluate(() => { location.hash = '#search'; });
  await lib.waitForSelector('#view-search.active');
  await lib.fill('#q', 'notch');
  await lib.waitForFunction(() => document.querySelectorAll('.result').length === 1);
  await lib.evaluate(() => { location.hash = '#ask'; });
  await lib.waitForSelector('#view-ask.active');
  await lib.check('input[name="ask-scope"][value="search"]');
  check('ask: knows the last search', /1 posts found for “notch”/.test(await lib.textContent('#ask-search-info')), await lib.textContent('#ask-search-info'));
  await lib.click('#ask-form button[type=submit]');
  await lib.waitForFunction(() => /^1 post/.test(document.getElementById('ask-msg').textContent));
  check('ask: search results exported', true);
  // Several threads: each post says which thread it is from
  const multi = await lib.evaluate(() => TKFormat.aiExport({ target: 'claude', title: 't', scope: 's', posts: [
    { key: 'a', threadKey: 'h:1', threadTitle: 'One', postNumber: 1, author: 'x', text: 'a' },
    { key: 'b', threadKey: 'h:2', threadTitle: 'Two', postNumber: 2, author: 'y', text: 'b' }], wordsPerPart: 100000 })[0].text);
  check('ask: posts from several threads are labelled', multi.includes('<posts>') && multi.includes('thread="One"') && multi.includes('thread="Two"'), multi);

  await lib.goto(LIB + '#pages');
  await lib.waitForSelector('#pages-body tr');
  check('saved pages list (1 thread page, 3 forum list pages)', (await lib.locator('#pages-body tr').count()) === 4);
  await lib.click('text=Full page');
  await lib.waitForFunction(() => document.getElementById('snapshot-frame').srcdoc.length > 1000);
  check('full-page copy opens', true);

  await lib.goto(LIB + '#settings');
  await lib.waitForFunction(() => document.getElementById('s-sites').value === 'diyaudio.com');
  check('settings show defaults', true);

  /* ---- 5a. Full backup with images ---- */
  await lib.goto(LIB + '#settings');
  await lib.waitForSelector('#export-archive');
  check('settings offer three exports', (await lib.locator('.export-option button').count()) === 3);
  if (SHOTS) await lib.screenshot({ path: path.join(SHOTS, '6-library-settings.png'), fullPage: true });
  const [dl] = await Promise.all([lib.waitForEvent('download'), lib.click('#export-archive')]);
  const zipPath = path.join(require('os').tmpdir(), 'tk-test-backup.zip');
  await dl.saveAs(zipPath);
  check('backup file name', /^thread-keeper-full-backup-\d{4}-\d{2}-\d{2}\.zip$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  const { execFileSync } = require('child_process');
  let unzipOut = '';
  try { unzipOut = execFileSync('unzip', ['-t', zipPath]).toString(); } catch (e) { unzipOut = String(e.stdout || e.message); }
  check('backup is a valid ZIP (unzip -t)', /No errors detected/.test(unzipOut), unzipOut);
  const listing = execFileSync('unzip', ['-l', zipPath]).toString();
  check('backup holds index, page copy, image and PDF', /thread-keeper\.json/.test(listing) && /pages\/1\.html/.test(listing) && /files\/\d\.png/.test(listing) && /files\/\d\.pdf/.test(listing), listing);
  check('backup message shows size', /Backup ready \(/.test(await lib.textContent('#backup-msg')));

  const before = await lib.evaluate(async () => {
    const files = await TKDB.getAll('files');
    const bytes = {};
    for (const f of files) bytes[f.url] = Array.from(new Uint8Array(await f.blob.arrayBuffer())).join(',');
    return { counts: await TKDB.counts(), bytes, snap: (await TKDB.getAll('snapshots'))[0].html, threads: await TKDB.getAll('threads') };
  });
  await lib.evaluate(() => TKDB.clearAll());
  await lib.setInputFiles('#import-file', zipPath);
  await lib.waitForFunction(() => /^Imported/.test(document.getElementById('backup-msg').textContent));
  check('restore keeps forum indexes', (await lib.evaluate(async () => (await TKDB.forumIndexes()).length)) === 2);
  check('restore message', /2 bookmarks, 1 threads, 4 pages, 3 posts and 2 images and attachments/.test(await lib.textContent('#backup-msg')), await lib.textContent('#backup-msg'));
  const after = await lib.evaluate(async () => {
    const files = await TKDB.getAll('files');
    const bytes = {};
    for (const f of files) bytes[f.url] = Array.from(new Uint8Array(await f.blob.arrayBuffer())).join(',');
    return { counts: await TKDB.counts(), bytes, snap: (await TKDB.getAll('snapshots'))[0].html, threads: await TKDB.getAll('threads'), types: files.map((f) => f.blob.type).sort() };
  });
  check('restore brings back everything', JSON.stringify(before.counts) === JSON.stringify(after.counts), [before.counts, after.counts]);
  check('images and attachments identical after restore', JSON.stringify(before.bytes) === JSON.stringify(after.bytes));
  check('file types kept', JSON.stringify(after.types) === JSON.stringify(['application/pdf', 'image/png']), after.types);
  check('page copy identical after restore', before.snap === after.snap);
  check('thread page map restored', JSON.stringify(before.threads[0].pages) === JSON.stringify(after.threads[0].pages));
  await lib.goto(LIB + '#reader/' + encodeURIComponent('www.diyaudio.com:12345') + '/3');
  await lib.waitForSelector('article.post');
  check('restored reader shows saved image', (await lib.getAttribute('#post-1000041 .post-body img', 'src')).startsWith('blob:'));
  // Importing the same backup again must not duplicate anything
  await lib.goto(LIB + '#settings');
  await lib.waitForSelector('#import-file', { state: 'attached' });
  await lib.setInputFiles('#import-file', zipPath);
  await lib.waitForFunction(() => /^Imported/.test(document.getElementById('backup-msg').textContent));
  check('importing twice does not duplicate', JSON.stringify(await lib.evaluate(() => TKDB.counts())) === JSON.stringify(before.counts));
  check('zip writer CRC matches the standard', await lib.evaluate(() => TKZip.crc32(new TextEncoder().encode('123456789')) === 0xcbf43926));

  /* ---- 5. Export, import, delete ---- */
  const r = await lib.evaluate(async () => {
    const data = await TKDB.exportData(false);
    await TKDB.deleteThread('www.diyaudio.com:12345');
    const afterDelete = await TKDB.counts();
    await TKDB.clearAll();
    const result = await TKDB.importData(JSON.parse(JSON.stringify(data)));
    const afterImport = await TKDB.counts();
    return { afterDelete, result, afterImport };
  });
  check('delete thread keeps bookmarks', r.afterDelete.posts === 0 && r.afterDelete.files === 0 && r.afterDelete.pages === 3 && r.afterDelete.snapshots === 3 && r.afterDelete.bookmarks === 2, r.afterDelete);
  check('deleting a thread keeps the forum indexes', r.afterDelete.pages === 3);
  check('import restores bookmarks', r.afterImport.bookmarks === 2 && r.afterImport.threads === 1, r.afterImport);
  await lib.goto(LIB + '#contents/' + encodeURIComponent('www.diyaudio.com:12345'));
  await lib.waitForSelector('.toc-group');
  check('contents work from imported bookmarks alone', (await lib.locator('.toc-group').count()) === 3);

  /* ---- 6. Toolbar popup ---- */
  const pop = await context.newPage();
  await pop.setViewportSize({ width: 310, height: 340 });
  pop.on('pageerror', (e) => check('no popup errors', false, e.message));
  await pop.goto(ORIGIN + '/__ext/test/popup-harness.html');
  await pop.waitForFunction(() => /Switch on/.test(document.getElementById('status').textContent));
  check('popup starts off', (await pop.textContent('#switch-label')) === 'Off in this tab' && !(await pop.isChecked('#tab-on')));
  if (SHOTS) await pop.screenshot({ path: path.join(SHOTS, '7-popup-off.png') });
  await pop.click('.switch-row');
  await pop.waitForFunction(() => /Saved page 12 of 700/.test(document.getElementById('status').textContent));
  check('popup switch turns on', (await pop.textContent('#switch-label')) === 'On in this tab' && (await pop.isChecked('#tab-on')));
  await pop.waitForTimeout(400);
  if (SHOTS) await pop.screenshot({ path: path.join(SHOTS, '8-popup-on.png') });

  /* ---- 6a. File progress, failures, and getting missing files without revisiting ---- */
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    await ctx.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
    let loggedIn = false;
    let slow = 0;
    await ctx.route('**/*', async (route) => {
      const u = route.request().url();
      if (u.includes('/community/attachments/') && !loggedIn) {
        // What the forum does for a logged-out visitor: a login page instead of the file
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<html>Log in</html>' });
      }
      if (slow && /\.png$/.test(new URL(u).pathname)) await new Promise((r) => setTimeout(r, slow));
      return context._tkRoute(route);
    });
    const fp = await ctx.newPage();
    fp.on('pageerror', (e) => check('no file-progress errors', false, e.message));
    await fp.goto(THREAD + 'page-3');
    for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js', 'src/content.js']) await fp.addScriptTag({ url: ORIGIN + '/__ext/' + f });
    await fp.addStyleTag({ url: ORIGIN + '/__ext/src/content.css' });
    slow = 2500;
    await fp.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
    await fp.waitForSelector('.tk-toast-files[data-state="busy"]');
    check('page note: says files are still saving', /file(s)? still saving/.test(await fp.textContent('.tk-toast-files')), await fp.textContent('.tk-toast-files'));
    if (SHOTS) await fp.screenshot({ path: path.join(SHOTS, '1b-page-files-saving.png'), clip: { x: 600, y: 760, width: 600, height: 140 } });
    await fp.waitForTimeout(5000);
    check('page note: stays up while files save', await fp.isVisible('.tk-toast'));
    await fp.waitForSelector('.tk-toast-files[data-state="failed"]', { timeout: 20000 });
    const failedText = await fp.textContent('.tk-toast-files');
    check('page note: says which files failed and why', /1 file couldn't be saved \(you need to be logged in to the forum\)/.test(failedText), failedText);
    if (SHOTS) await fp.screenshot({ path: path.join(SHOTS, '1c-page-files-failed.png'), clip: { x: 600, y: 740, width: 600, height: 160 } });
    const st = await fp.evaluate(() => handle({ type: 'stats' }, {}));
    check('stats: counts the failure', st.failed === 1 && st.downloading === 0, st);

    // The reader says why the attachment is missing (the reason is remembered)
    await fp.waitForTimeout(800);
    const rp = await ctx.newPage();
    await rp.goto(LIB + '#reader/' + encodeURIComponent('www.diyaudio.com:12345') + '/3');
    await rp.waitForSelector('article.post');
    check('reader: says why an attachment is missing', (await rp.textContent('#post-1000041 .attachments')).includes('⚠ not saved: you need to be logged in to the forum'), await rp.textContent('#post-1000041 .attachments'));
    if (SHOTS) await rp.screenshot({ path: path.join(SHOTS, '4b-reader-not-saved.png'), clip: { x: 0, y: 150, width: 1200, height: 420 } });
    await rp.close();

    // Library: get the missing file without visiting the page again (now logged in)
    slow = 0;
    loggedIn = true;
    // The library's messages go to the background running in the forum page, as in Firefox
    await ctx.exposeFunction('__tkBg', (m) => fp.evaluate((msg) => handle(msg, {}), m));
    const lp = await ctx.newPage();
    lp.on('pageerror', (e) => check('no library errors (missing files)', false, e.message));
    await lp.goto(LIB + '#threads');
    await lp.evaluate(() => browser.runtime.onMessage.addListener((m) => window.__tkBg(m)));
    const before = await fp.evaluate(() => handle({ type: 'missingFiles', threadKey: 'www.diyaudio.com:12345', fetch: false }, {}));
    check('missing files: finds the one that failed', before.missing === 1, before);
    await lp.waitForSelector('.thread-card .missing-btn');
    await lp.click('.thread-card .missing-btn');
    await lp.waitForFunction(() => /Done: the missing file was saved/.test(document.querySelector('.thread-card .missing-msg').textContent), null, { timeout: 20000 });
    check('missing files: fetched from the library, no revisit', true);
    if (SHOTS) await lp.screenshot({ path: path.join(SHOTS, '3b-library-missing.png'), clip: { x: 0, y: 180, width: 1200, height: 260 } });
    await lp.click('.thread-card .missing-btn');
    await lp.waitForFunction(() => /Nothing missing/.test(document.querySelector('.thread-card .missing-msg').textContent));
    check('missing files: nothing left', true);
    const reason = await fp.evaluate(async () => { await new Promise((r) => setTimeout(r, 800)); return ((await browser.storage.local.get('fileFailures')).fileFailures || {}); });
    check('missing files: the reason is forgotten once saved', !Object.keys(reason).some((u) => u.includes('/attachments/')), reason);

    // Toolbar menu: live, plain wording
    const pp = await ctx.newPage();
    await pp.setViewportSize({ width: 310, height: 420 });
    await pp.goto(ORIGIN + '/__ext/test/popup-harness.html');
    await pp.waitForFunction(() => /All images and files saved/.test(document.getElementById('files').textContent));
    check('popup: says all files are saved', true);
    await pp.evaluate(() => { queue.push({ url: 'https://www.diyaudio.com/x.png', threadKey: 'k', nameHint: '', maxBytes: 1 }); queued.add('https://www.diyaudio.com/x.png'); });
    await pp.waitForFunction(() => /1 file still saving/.test(document.getElementById('files').textContent));
    check('popup: count updates while open', true);
    if (SHOTS) await pp.screenshot({ path: path.join(SHOTS, '8b-popup-files.png') });
    await ctx.close();
  }

  /* ---- 6b. Data folder, Downloads mode (fresh profile) ---- */
  {
    const ctx3 = await browser.newContext();
    await ctx3.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
    await ctx3.route('**/*', (route) => context._tkRoute(route));
    const fp = await ctx3.newPage();
    fp.on('pageerror', (e) => check('no folder-test errors', false, e.message));
    await fp.goto(THREAD + 'page-3');
    for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js', 'src/content.js']) await fp.addScriptTag({ url: ORIGIN + '/__ext/' + f });
    await fp.evaluate(() => browser.storage.local.set({ settings: { folderMode: 'downloads' } }));
    const settle = () => fp.waitForFunction(async () => {
      const st = await handle({ type: 'stats' }, {});
      const f = await handle({ type: 'folderStatus' }, {});
      return st.downloading === 0 && f.queued === 0;
    }, null, { polling: 200, timeout: 20000 }).then(() => fp.waitForTimeout(300));
    const toggle = async () => {
      await fp.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: false }));
      await fp.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
    };
    await fp.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
    await settle();
    const files = await fp.evaluate(() => window.__tkDownloads);
    const D = 'ThreadKeeper/threads/diyaudio.com/12345-sample-speaker-build-thread/';
    const names = Object.keys(files);
    const want = ['pages/page-0003.html', 'text/page-0003.md', 'data/page-0003.json', 'originals/page-0003.html', 'index.html', 'thread.json'];
    check('folder: page files written', want.every((w) => names.includes(D + w)), names);
    check('folder: top-level index and readme', names.includes('ThreadKeeper/index.html') && names.includes('ThreadKeeper/README.txt'), names);
    check('folder: attachment saved with its real name', names.some((n) => /files\/[0-9a-f]{8}-crossover-revC\.pdf$/.test(n)), names);
    check('folder: image saved', names.some((n) => /files\/[0-9a-f]{8}-1001-crossover-revc\.png$/.test(n)), names);
    check('folder: written without asking where, replacing old copies', Object.values(files).every((f) => f.saveAs === false && f.conflictAction === 'overwrite'));
    const writes = (await fp.evaluate(() => window.__tkDownloadLog)).length;
    check('folder: removed from the downloads list', (await fp.evaluate(() => window.__tkErased)) === writes, [await fp.evaluate(() => window.__tkErased), writes]);
    check('folder: page copy rewritten once when its files are in', (await fp.evaluate(() => window.__tkDownloadLog)).filter((n) => n.endsWith('/pages/page-0003.html')).length === 2);
    // Inline thumbnails and attachment marks, with a made-up post
    const pg = await fp.evaluate(() => {
      const A = 'https://www.diyaudio.com/community/attachments/';
      const post = {
        key: 'k', postId: '9', postNumber: 9, author: 'x', url: 'u',
        html: `<a href="${A}driver-jpg.11/"><img src="https://www.diyaudio.com/community/data/attachments/0/11-driver-thumb.jpg" class="bbImage"></a> <a href="${A}big-zip.12/">big</a>`,
        images: ['https://www.diyaudio.com/community/data/attachments/0/11-driver-thumb.jpg'],
        attachments: [
          { name: 'driver.jpg', url: A + 'driver-jpg.11/', thumb: 'https://www.diyaudio.com/community/data/attachments/0/11-driver-thumb.jpg' },
          { name: 'big.zip', url: A + 'big-zip.12/', thumb: null },
          { name: 'later.pdf', url: A + 'later-pdf.13/', thumb: null },
        ],
      };
      const t = { threadTitle: 'T', threadUrl: 'https://www.diyaudio.com/community/threads/t.1/', page: 1, lastPage: 1, pages: [1] };
      const files = { saved: new Set([A + 'driver-jpg.11/', post.images[0]]), failed: new Map([[A + 'big-zip.12/', 'it is larger than the size limit in Settings']]) };
      return TKFormat.pageHtml(t, [post], new Map(), files);
    });
    check('folder page: inline thumbnail opens the saved full-size picture', /<a href="\.\.\/files\/[0-9a-f]{8}-driver\.jpg"[^>]*><img src="\.\.\/files\//.test(pg), pg);
    check('folder page: link to an unsaved file stays online', pg.includes('href="https://www.diyaudio.com/community/attachments/big-zip.12/"'));
    check('folder page: says why an attachment is missing', pg.includes('⚠ not saved: it is larger than the size limit in Settings'));
    check('folder page: attachment not saved yet is marked', pg.includes('(not saved yet: online only)'));
    const pageFile = files[D + 'pages/page-0003.html'].text;
    const imgName = names.find((n) => /\.png$/.test(n)).split('/').pop();
    check('folder page: images point at the local copy', pageFile.includes(`src="../files/${imgName}"`), pageFile.slice(0, 300));
    check('folder page: smileys stay online', pageFile.includes('src="https://www.diyaudio.com/community/styles/default/xenforo/smilies/smile.png"'));
    check('folder page: no scripts or javascript links', !/<script/i.test(pageFile) && !/javascript:/i.test(pageFile) && !/onclick/i.test(pageFile));
    check('folder page: attachment links to local file', /href="\.\.\/files\/[0-9a-f]{8}-crossover-revC\.pdf"/.test(pageFile));
    const md = files[D + 'text/page-0003.md'].text;
    check('folder text: readable Markdown', md.startsWith('# Design Sample Speaker Build Thread, page 3 of 41') && md.includes('## #41 · SampleDesigner · 2008-03-14') && md.includes('Replying to: SampleDesigner'), md.slice(0, 400));
    const data = JSON.parse(files[D + 'data/page-0003.json'].text);
    check('folder data: posts for rebuilding', data.posts.length === 3 && data.thread.threadKey === 'www.diyaudio.com:12345');
    if (SHOTS) {
      const view = await ctx3.newPage();
      await view.setViewportSize({ width: 900, height: 700 });
      await view.setContent(pageFile);
      await view.screenshot({ path: path.join(SHOTS, '9-folder-page.png') });
      await view.close();
    }

    // Revisiting the unchanged page writes nothing
    await fp.evaluate(() => { window.__tkDownloadLog = []; });
    await toggle();
    await settle();
    check('folder: unchanged revisit writes nothing', (await fp.evaluate(() => window.__tkDownloadLog)).length === 0, await fp.evaluate(() => window.__tkDownloadLog));

    // A bookmark updates bookmarks.json and the thread's contents
    await fp.evaluate(() => browser.runtime.sendMessage({ type: 'setBookmark', bookmark: { key: 'www.diyaudio.com:1000041', threadKey: 'www.diyaudio.com:12345', postId: '1000041', postNumber: 41, page: 3, author: 'SampleDesigner', tags: ['schematic'], note: 'Rev C', url: 'u', excerpt: 'x' } }));
    await settle();
    let log = await fp.evaluate(() => window.__tkDownloadLog);
    check('folder: bookmark writes bookmarks.json and thread contents', log.includes('ThreadKeeper/bookmarks.json') && log.includes(D + 'index.html') && !log.some((n) => n.includes('/pages/')), log);
    const tIndex = (await fp.evaluate((k) => window.__tkDownloads[k].text, D + 'index.html'));
    check('folder: thread contents list the bookmark', tIndex.includes('<h3>schematic</h3>') && tIndex.includes('href="pages/page-0003.html#post-1000041"'));

    // An edited post rewrites that page only
    await fp.evaluate(() => { window.__tkDownloadLog = []; document.querySelector('[data-content="post-1000043"] .bbWrapper').append(' EDIT'); });
    await toggle();
    await settle();
    log = await fp.evaluate(() => window.__tkDownloadLog);
    check('folder: changed page is rewritten', log.includes(D + 'pages/page-0003.html') && log.includes(D + 'text/page-0003.md'), log);
    check('folder: images are not written again', !log.some((n) => n.includes('/files/')), log);

    // "Write the whole library now"
    await fp.evaluate(() => { window.__tkDownloadLog = []; });
    await fp.evaluate(() => handle({ type: 'folderWriteAll' }, {}));
    await settle();
    log = await fp.evaluate(() => window.__tkDownloadLog);
    check('folder: write-all writes pages and files', log.includes(D + 'pages/page-0003.html') && log.filter((n) => n.includes('/files/')).length === 2, log);
    await ctx3.close();
  }

  /* ---- 6c. Data folder, helper mode: the real helper program, a real folder ---- */
  {
    const os = require('os');
    const { spawn, execFileSync } = require('child_process');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-helper-'));
    let exe = process.env.TK_HELPER;
    if (!exe) {
      try {
        exe = path.join(work, 'tk-helper');
        execFileSync('go', ['build', '-o', exe, '.'], { cwd: path.join(ROOT, 'helper'), stdio: 'pipe' });
      } catch (e) { exe = null; }
    }
    if (!exe) {
      console.log('SKIP helper mode (Go is not installed; set TK_HELPER to a built helper)');
    } else {
      const folder = path.join(work, 'My Library');
      // One helper process per browser context, as Firefox starts one per connection
      const bridge = async (ctx) => {
        const proc = spawn(exe, ['manifest.json', 'thread-keeper@audiofanman'], { stdio: ['pipe', 'pipe', 'inherit'] });
        const waiting = new Map();
        let buf = Buffer.alloc(0);
        proc.stdout.on('data', (d) => {
          buf = Buffer.concat([buf, d]);
          while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
            const n = buf.readUInt32LE(0);
            const msg = JSON.parse(buf.subarray(4, 4 + n).toString('utf8'));
            buf = buf.subarray(4 + n);
            if (n >= 1024 * 1024) check('helper: reply is under Firefox\'s 1 MB limit', false, n);
            const w = waiting.get(msg.id); waiting.delete(msg.id); if (w) w(msg);
          }
        });
        await ctx.exposeFunction('__tkNative', (msg) => new Promise((resolve) => {
          waiting.set(msg.id, resolve);
          const data = Buffer.from(JSON.stringify(msg), 'utf8');
          const len = Buffer.alloc(4); len.writeUInt32LE(data.length);
          proc.stdin.write(Buffer.concat([len, data]));
        }));
        return proc;
      };
      const open = async () => {
        const ctx = await browser.newContext();
        await ctx.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
        await ctx.route('**/*', (route) => context._tkRoute(route));
        const proc = await bridge(ctx);
        const pg = await ctx.newPage();
        pg.on('pageerror', (e) => check('no helper-test errors', false, e.message));
        await pg.goto(THREAD + 'page-3');
        for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js', 'src/content.js']) await pg.addScriptTag({ url: ORIGIN + '/__ext/' + f });
        await pg.evaluate((f) => browser.storage.local.set({ settings: { folderMode: 'helper', helperFolder: f } }), folder);
        return { ctx, proc, pg };
      };
      const settle = (pg) => pg.waitForFunction(async () => {
        const st = await handle({ type: 'stats' }, {});
        const f = await handle({ type: 'folderStatus' }, {});
        return st.downloading === 0 && f.queued === 0;
      }, null, { polling: 200, timeout: 20000 }).then(() => pg.waitForTimeout(300));

      const a = await open();
      const hello = await a.pg.evaluate(() => handle({ type: 'helperHello' }, {}));
      check('helper: answers hello', hello.ok && /^1\./.test(hello.version), hello);
      await a.pg.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
      await settle(a.pg);
      await a.pg.evaluate(() => browser.runtime.sendMessage({ type: 'setBookmark', bookmark: { key: 'www.diyaudio.com:1000042', threadKey: 'www.diyaudio.com:12345', postId: '1000042', postNumber: 42, page: 3, author: 'x', tags: ['woofer'], note: '', url: 'u', excerpt: 'x' } }));
      await settle(a.pg);
      const D = path.join(folder, 'threads', 'diyaudio.com', '12345-sample-speaker-build-thread');
      const exists = (p) => fs.existsSync(path.join(D, p));
      check('helper: page files on disk', ['pages/page-0003.html', 'text/page-0003.md', 'data/page-0003.json', 'originals/page-0003.html', 'index.html', 'thread.json'].every(exists));
      check('helper: library index and bookmarks on disk', fs.existsSync(path.join(folder, 'index.html')) && JSON.parse(fs.readFileSync(path.join(folder, 'bookmarks.json'), 'utf8')).bookmarks.length === 1);
      const fileNames = fs.readdirSync(path.join(D, 'files'));
      const png = fileNames.find((n) => /\.png$/.test(n));
      check('helper: image saved byte for byte', png && fs.readFileSync(path.join(D, 'files', png)).equals(PNG), fileNames);
      check('helper: attachment saved', fileNames.some((n) => /crossover-revC\.pdf$/.test(n)), fileNames);
      check('helper: no temporary files left', !fs.readdirSync(path.join(D, 'pages')).some((n) => n.startsWith('.tk-')));
      const md = fs.readFileSync(path.join(D, 'text', 'page-0003.md'), 'utf8');
      check('helper: text file is readable', md.includes('## #42'), md.slice(0, 200));

      // Unchanged revisit: nothing is rewritten
      const before = fs.statSync(path.join(D, 'pages', 'page-0003.html')).mtimeMs;
      await a.pg.waitForTimeout(50);
      await a.pg.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: false }));
      await a.pg.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
      await settle(a.pg);
      check('helper: unchanged revisit rewrites nothing', fs.statSync(path.join(D, 'pages', 'page-0003.html')).mtimeMs === before);

      // The helper keeps everything inside the chosen folder
      const escape = await a.pg.evaluate((f) => TKFolder.helper('write', { root: f, path: '../escaped.txt', text: 'x' }).then(() => 'written', (e) => e.message), folder);
      check('helper: refuses paths outside the folder', escape !== 'written' && !fs.existsSync(path.join(work, 'escaped.txt')), escape);
      a.proc.kill(); await a.ctx.close();

      // A new computer / empty Firefox profile: rebuild the library from the folder
      const b = await open();
      const res = await b.pg.evaluate(() => handle({ type: 'folderRebuild' }, {}));
      check('helper: rebuild reads pages, posts, files and bookmarks back', res.pages === 1 && res.posts === 3 && res.files === 2 && res.bookmarks === 1, res);
      const counts = await b.pg.evaluate(() => TKDB.counts());
      check('helper: rebuilt library is searchable', counts.posts === 3 && counts.search === 3 && counts.bookmarks === 1, counts);
      b.proc.kill(); await b.ctx.close();

      // The add-on says so clearly when the helper isn't installed
      const c = await browser.newContext();
      await c.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
      await c.route('**/*', (route) => context._tkRoute(route));
      const cp = await c.newPage();
      await cp.goto(THREAD + 'page-3');
      for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js']) await cp.addScriptTag({ url: ORIGIN + '/__ext/' + f });
      const missing = await cp.evaluate(() => handle({ type: 'helperHello' }, {}).then(() => 'ok', (e) => e.message));
      check('helper: missing helper gives a clear error', /No such native application/.test(missing), missing);
      await c.close();
    }
    fs.rmSync(work, { recursive: true, force: true });
  }

  /* ---- 7. Upgrading a library saved by version 0.1.x ---- */
  const ctx2 = await browser.newContext();
  await ctx2.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
  await ctx2.route('**/*', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><title>x</title>' }));
  const up = await ctx2.newPage();
  await up.route('**/__ext/**', (route) => {
    const file = path.join(ROOT, new URL(route.request().url()).pathname.slice('/__ext/'.length));
    route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(file) });
  });
  await up.goto(ORIGIN + '/blank');
  await up.evaluate(() => new Promise((resolve, reject) => {
    // The old (version 1) layout, with two posts in it
    const req = indexedDB.open('thread-keeper', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      const posts = db.createObjectStore('posts', { keyPath: 'key' });
      posts.createIndex('threadKey', 'threadKey');
      db.createObjectStore('pages', { keyPath: 'url' }).createIndex('threadKey', 'threadKey');
      db.createObjectStore('snapshots', { keyPath: 'url' });
      db.createObjectStore('threads', { keyPath: 'threadKey' });
      db.createObjectStore('bookmarks', { keyPath: 'key' }).createIndex('threadKey', 'threadKey');
      db.createObjectStore('files', { keyPath: 'url' }).createIndex('threadKey', 'threadKey');
      posts.put({ key: 'h:1', postId: '1', threadKey: 'h:9', page: 2, postNumber: 21, text: 'old post one', html: '<b>old</b>', images: ['x'], attachments: [] });
      posts.put({ key: 'h:2', postId: '2', threadKey: 'h:9', page: 3, postNumber: 41, text: 'old post two', html: '', images: [], attachments: [{ name: 'a.pdf', url: 'u' }] });
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  }));
  await up.addScriptTag({ url: ORIGIN + '/__ext/src/db.js' });
  const upgraded = await up.evaluate(async () => ({
    search: (await TKDB.getAll('search')).map((r) => [r.key, r.text, r.imgCount, r.attCount, r.attNames, 'html' in r]),
    page3: (await TKDB.postsOnPage('h:9', 3)).map((p) => p.key),
  }));
  check('old library: search index built on upgrade', JSON.stringify(upgraded.search) === JSON.stringify([['h:1', 'old post one', 1, 0, '', false], ['h:2', 'old post two', 0, 1, 'a.pdf', false]]), upgraded.search);
  check('old library: posts found by page after upgrade', JSON.stringify(upgraded.page3) === '["h:2"]', upgraded.page3);
  await ctx2.close();

  const outside = requests.filter((u) => !u.startsWith(ORIGIN));
  check('no requests outside the simulated forum', outside.length === 0, outside);

  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
