/* Load test: saves a made-up 700-page thread (14,000 posts) through the add-on's own code, then
   times the library. Runs in Chromium as a stand-in for Firefox; numbers are indicative.
   Usage: node test/load-test.js [pages]
   With TK_HELPER=/path/to/helper the library is also written to a real folder through the helper. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { THREAD, pageHtml } = require('./synthetic-thread');

const ROOT = path.resolve(__dirname, '..');
const ORIGIN = 'https://www.diyaudio.com';
const PAGES = parseInt(process.argv[2] || THREAD.pages, 10);
const THREAD_URL = `${ORIGIN}/community/threads/${THREAD.slug}.${THREAD.id}/`;
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
const JPEG = Buffer.alloc(60 * 1024, 7); // stand-in photo, 60 KB
const PDF = Buffer.alloc(300 * 1024, 3); // stand-in schematic, 300 KB

// Poll a condition in the page from here (several times in a row, so a brief lull doesn't count)
async function until(page, fn) {
  for (let ok = 0; ok < 3;) {
    ok = (await page.evaluate(fn)) ? ok + 1 : 0;
    await new Promise((r) => setTimeout(r, 500));
  }
}
const ms = (t) => (t < 1000 ? t.toFixed(0) + ' ms' : (t / 1000).toFixed(1) + ' s');
const mb = (b) => (b / 1024 / 1024).toFixed(1) + ' MB';

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await context.addInitScript({ path: path.join(__dirname, 'mock-browser.js') });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.fulfill({ status: 404, body: '' });
    if (url.pathname.startsWith('/__ext/')) {
      const file = path.join(ROOT, url.pathname.slice('/__ext/'.length));
      if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
    }
    const m = url.pathname.match(/\/threads\/[^/]+\.\d+\/(?:page-(\d+))?/);
    if (m) return route.fulfill({ status: 200, contentType: 'text/html', body: pageHtml(m[1] ? +m[1] : 1) });
    if (url.pathname.endsWith('.jpg')) return route.fulfill({ status: 200, contentType: 'image/jpeg', body: JPEG });
    if (url.pathname.includes('/attachments/')) return route.fulfill({ status: 200, contentType: 'application/pdf', body: PDF });
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  });

  // Optional: the real helper program writing to a real folder
  const HELPER = process.env.TK_HELPER;
  let folder = null, proc = null;
  if (HELPER) {
    const { spawn } = require('child_process');
    folder = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tk-load-'));
    proc = spawn(HELPER, [], { stdio: ['pipe', 'pipe', 'inherit'] });
    const waiting = new Map();
    let buf = Buffer.alloc(0);
    proc.stdout.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
        const n = buf.readUInt32LE(0);
        const msg = JSON.parse(buf.subarray(4, 4 + n).toString('utf8'));
        buf = buf.subarray(4 + n);
        const w = waiting.get(msg.id); waiting.delete(msg.id); if (w) w(msg);
      }
    });
    await context.exposeFunction('__tkNative', (msg) => new Promise((resolve) => {
      waiting.set(msg.id, resolve);
      const data = Buffer.from(JSON.stringify(msg), 'utf8');
      const len = Buffer.alloc(4); len.writeUInt32LE(data.length);
      proc.stdin.write(Buffer.concat([len, data]));
    }));
  }

  const results = {};
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('page error:', e.message));
  if (process.env.TK_DEBUG) page.on('console', (m) => console.log('console:', m.text().slice(0, 300)));

  /* 1. Saving pages the way the content script does it, on a real page load */
  await page.goto(THREAD_URL + 'page-1');
  for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js']) {
    if (fs.existsSync(path.join(ROOT, f))) await page.addScriptTag({ url: ORIGIN + '/__ext/' + f });
  }
  console.log(`Page size: ${mb(pageHtml(1).length)} of HTML, ${THREAD.perPage} posts`);
  if (folder) await page.evaluate((f) => browser.storage.local.set({ settings: { folderMode: 'helper', helperFolder: f } }), folder);

  /* 2. Save the whole thread (parse + page copy + store), as if each page had been read */
  const t0 = Date.now();
  const perPage = await page.evaluate(async ({ PAGES, THREAD_URL }) => {
    const times = [];
    for (let p = 1; p <= PAGES; p++) {
      const url = THREAD_URL + (p > 1 ? 'page-' + p : '');
      const html = await (await fetch(url)).text();
      const t = performance.now();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const parsed = TKParse.parse(doc, url);
      const msg = { type: 'savePage', url, title: doc.title, host: location.hostname, parsed, snapshot: html };
      await handle(msg, {});
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    return { median: times[Math.floor(times.length / 2)], worst: times[times.length - 1] };
  }, { PAGES, THREAD_URL });
  results.saveAll = Date.now() - t0;
  console.log(`Saved ${PAGES} pages in ${ms(results.saveAll)} (per page: median ${ms(perPage.median)}, worst ${ms(perPage.worst)})`);

  // Let the image and attachment downloads finish
  const t1 = Date.now();
  await until(page, () => handle({ type: 'stats' }, {}).then((st) => st.downloading === 0));
  const counts = await page.evaluate(() => TKDB.counts());
  console.log(`Images and attachments: ${counts.files} downloaded while saving (2 at a time, on purpose); last ones finished ${ms(Date.now() - t1)} after the final page`);
  const est = await page.evaluate(() => navigator.storage.estimate());
  if (folder) {
    await until(page, () => handle({ type: 'folderStatus' }, {}).then((f) => f.queued === 0));
    let files = 0, bytes = 0;
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f); else { files++; bytes += fs.statSync(f).size; }
    });
    walk(folder);
    const st = await page.evaluate(() => handle({ type: 'folderStatus' }, {}));
    console.log(`Data folder (helper): ${files.toLocaleString()} files, ${mb(bytes)}, all written ${ms(Date.now() - t1)} after the final page${st.lastError ? ', last error: ' + st.lastError : ''}`);
  }
  {
    const t2 = Date.now();
    const m = await page.evaluate(() => handle({ type: 'missingFiles', fetch: false }, {}));
    console.log(`Checking all ${PAGES} pages for missing images and files: ${ms(Date.now() - t2)} (${m.missing} missing)`);
  }
  console.log(`Library: ${counts.posts.toLocaleString()} posts, ${counts.pages} pages, ${counts.files} files, about ${mb(est.usage)} on disk`);

  /* 3. Revisiting an unchanged page (content script path, with the change check) */
  await page.goto(THREAD_URL + 'page-350');
  await page.addStyleTag({ url: ORIGIN + '/__ext/src/content.css' });
  for (const f of ['src/zip.js', 'src/db.js', 'src/format.js', 'src/folder.js', 'src/background.js', 'src/parse.js', 'src/content.js']) {
    if (fs.existsSync(path.join(ROOT, f))) await page.addScriptTag({ url: ORIGIN + '/__ext/' + f });
  }
  let t = Date.now();
  await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  await page.waitForSelector('.tk-toast');
  console.log(`Visiting a page, saving it with its page copy: ${ms(Date.now() - t)} ("${(await page.textContent('.tk-toast')).replace('Open library', '').trim()}")`);
  await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: false }));
  t = Date.now();
  await page.evaluate(() => browser.runtime.sendMessage({ type: 'setTabOn', tabId: 1, on: true }));
  await page.waitForSelector('.tk-toast');
  console.log(`Visiting the same page again, unchanged: ${ms(Date.now() - t)} ("${(await page.textContent('.tk-toast')).replace('Open library', '').trim()}")`);

  /* 4. Library */
  const lib = await context.newPage();
  lib.on('pageerror', (e) => console.log('library error:', e.message));
  t = Date.now();
  await lib.goto(ORIGIN + '/__ext/library/library.html#search');
  await lib.waitForFunction(() => /of [\d,]+ saved posts/.test(document.getElementById('search-summary').textContent), null, { timeout: 120000 });
  results.libOpen = Date.now() - t;
  const heap = await lib.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : 0));
  console.log(`Library opens with all posts searchable: ${ms(results.libOpen)}, memory ${mb(heap)}`);

  for (const q of ['notch filter', '"port tuning"', 'author:member7 crossover', 'zzznotfound']) {
    const r = await lib.evaluate((q) => {
      document.getElementById('q').value = q;
      const t = performance.now();
      runSearch();
      return { t: performance.now() - t, summary: document.getElementById('search-summary').textContent };
    }, q);
    console.log(`Search ${JSON.stringify(q)}: ${ms(r.t)} (${r.summary})`);
  }

  t = Date.now();
  await lib.goto(ORIGIN + '/__ext/library/library.html#reader/' + encodeURIComponent(`www.diyaudio.com:${THREAD.id}`) + '/350');
  await lib.waitForFunction(() => document.querySelectorAll('article.post').length === 20, null, { timeout: 60000 });
  console.log(`Reader shows page 350: ${ms(Date.now() - t)}`);

  t = Date.now();
  await lib.goto(ORIGIN + '/__ext/library/library.html#threads');
  await lib.waitForSelector('.coverage a');
  console.log(`Threads view with ${PAGES}-square page map: ${ms(Date.now() - t)}`);

  await lib.goto(ORIGIN + '/__ext/library/library.html#ask');
  await lib.waitForSelector('#view-ask.active');
  t = Date.now();
  await lib.click('#ask-form button[type=submit]');
  await lib.waitForSelector('.ask-parts li', { timeout: 10 * 60 * 1000 });
  console.log(`Ask an AI, whole thread for Claude: ${ms(Date.now() - t)} (${await lib.textContent('#ask-msg')})`);

  await lib.goto(ORIGIN + '/__ext/library/library.html#settings');
  t = Date.now();
  const size = await lib.evaluate(async () => (await TKDB.exportArchive()).size);
  console.log(`Export everything with images: ${ms(Date.now() - t)}, ${mb(size)}`);
  t = Date.now();
  const jsonSize = await lib.evaluate(async () => JSON.stringify(await TKDB.exportData(true)).length);
  console.log(`Export everything without images: ${ms(Date.now() - t)}, ${mb(jsonSize)}`);

  await browser.close();
  if (proc) proc.kill();
  if (folder && !process.env.TK_KEEP) fs.rmSync(folder, { recursive: true, force: true }); else if (folder) console.log('Folder kept: ' + folder);
})().catch((e) => { console.error(e); process.exit(1); });
