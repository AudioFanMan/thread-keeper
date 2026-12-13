'use strict';

const $ = (id) => document.getElementById(id);
let tab = null;

async function activeTab() {
  const [t] = await browser.tabs.query({ active: true, currentWindow: true });
  return t;
}

function paintSwitch(on) {
  $('tab-on').checked = on;
  $('switch-label').textContent = on ? 'On in this tab' : 'Off in this tab';
  document.querySelector('.switch-row').classList.toggle('on', on);
}

function showStatus(st) {
  const el = $('status');
  el.classList.remove('ok');
  if (!st) {
    el.textContent = 'Thread Keeper can’t work on this kind of page.';
    $('save-now').disabled = true;
    $('tab-on').disabled = true;
    return;
  }
  el.classList.toggle('ok', !!st.saved);
  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  if (st.saved && st.unchanged) {
    el.textContent = (st.thread ? `Page ${st.page}${st.lastPage > 1 ? ' of ' + st.lastPage : ''} of “${st.thread}”`
      : st.forum ? `List page ${st.page} of the ${st.forum} forum` : 'This page')
      + ` is already saved. Nothing has changed since ${day(st.savedAt)}, so it wasn't saved again.`
      + (st.stars != null ? ` Bookmark buttons on ${st.stars} posts.` : '');
  } else if (st.saved && st.thread) {
    el.textContent = `Saved page ${st.page}${st.lastPage > 1 ? ' of ' + st.lastPage : ''} of “${st.thread}” (${st.posts} posts).`
      + (st.stars != null ? ` Bookmark buttons added to ${st.stars} posts.` : '');
  } else if (st.saved && st.forum) {
    el.textContent = `Added ${st.threads} threads from list page ${st.page} of ${st.lastPage} to your ${st.forum} index (library → Forums).`;
  } else if (st.saved) {
    el.textContent = 'This page is saved.';
  } else if (st.on === false) {
    el.textContent = 'Switch on to save this thread as you read it in this tab.';
  } else {
    el.textContent = 'Not saved: ' + (st.reason || 'unknown reason') + '.';
  }
}

async function refreshStats() {
  const s = await browser.runtime.sendMessage({ type: 'stats' });
  $('stats').textContent = `Library: ${s.threads} threads · ${s.pages} pages · ${s.posts} posts · ${s.bookmarks} bookmarks · ${s.files} files`;
  const box = $('files');
  box.textContent = '';
  const line = (strong, small) => {
    box.append(document.createTextNode(strong));
    if (small) { const el = document.createElement('small'); el.textContent = small; box.append(el); }
  };
  if (s.downloading) {
    box.className = 'files busy';
    line(`⏳ ${s.downloading > 1 ? s.downloading + ' images and files' : '1 file'} still saving…`,
      'You can keep reading: they carry on in the background. Before you quit Firefox, wait until this says all saved.');
  } else if (s.failed) {
    box.className = 'files failed';
    line(`✓ Done, but ${s.failed} file${s.failed > 1 ? 's' : ''} couldn't be saved.`,
      'Library → Threads → “Get missing images & files” tries them again and says why.');
  } else if (s.files) {
    box.className = 'files done';
    line('✓ All images and files saved');
  }
  box.hidden = !box.textContent;
}

async function init() {
  const settings = await browser.runtime.sendMessage({ type: 'getSettings' });
  $('sites').textContent = settings.sites.join(', ');
  tab = await activeTab();

  paintSwitch(await browser.runtime.sendMessage({ type: 'getTabOn', tabId: tab.id }));
  try {
    showStatus(await browser.tabs.sendMessage(tab.id, { type: 'pageStatus' }));
  } catch (e) {
    showStatus(null);
  }

  $('tab-on').addEventListener('change', async () => {
    const on = $('tab-on').checked;
    paintSwitch(on);
    $('status').textContent = on ? 'Saving…' : 'Switched off.';
    const st = await browser.runtime.sendMessage({ type: 'setTabOn', tabId: tab.id, on });
    showStatus(st);
    refreshStats();
  });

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
  // Keep the count live while the menu is open
  setInterval(refreshStats, 1000);
}

init();
