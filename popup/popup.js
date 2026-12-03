'use strict';

const $ = (id) => document.getElementById(id);

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function showStatus(st) {
  const el = $('status');
  if (!st) {
    el.textContent = 'Thread Keeper can’t work on this kind of page.';
    $('save-now').disabled = true;
    return;
  }
  el.classList.toggle('ok', !!st.saved);
  if (st.saved && st.thread) {
    el.textContent = `Saved page ${st.page}${st.lastPage > 1 ? ' of ' + st.lastPage : ''} of “${st.thread}” (${st.posts} posts).`
      + (st.stars != null ? ` Bookmark buttons added to ${st.stars} posts.` : '');
  } else if (st.saved) {
    el.textContent = 'This page is saved.';
  } else {
    el.textContent = 'Not saved: ' + (st.reason || 'unknown reason') + '.';
  }
}

async function refreshStats() {
  const s = await browser.runtime.sendMessage({ type: 'stats' });
  $('stats').textContent = `${s.threads} threads · ${s.pages} pages · ${s.posts} posts · ${s.bookmarks} bookmarks · ${s.files} files`
    + (s.downloading ? ` · downloading ${s.downloading}…` : '');
}

async function init() {
  const { settings } = await browser.storage.local.get('settings');
  const st = await browser.runtime.sendMessage({ type: 'getSettings' });
  $('capture').checked = st.capture;
  $('sites').textContent = st.sites.join(', ');
  $('capture').addEventListener('change', async () => {
    await browser.storage.local.set({ settings: Object.assign({}, settings || {}, { capture: $('capture').checked }) });
  });

  const tab = await activeTab();
  try {
    showStatus(await browser.tabs.sendMessage(tab.id, { type: 'pageStatus' }));
  } catch (e) {
    showStatus(null);
  }

  $('save-now').addEventListener('click', async () => {
    $('status').textContent = 'Saving…';
    try {
      showStatus(await browser.tabs.sendMessage(tab.id, { type: 'captureNow' }));
    } catch (e) {
      showStatus(null);
    }
    refreshStats();
  });

  $('open-library').addEventListener('click', async () => {
    await browser.runtime.sendMessage({ type: 'openLibrary', hash: '' });
    window.close();
  });

  refreshStats();
}

init();
