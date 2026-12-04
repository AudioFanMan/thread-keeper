/* Test-only: answers like the content script on a diyAudio thread page would. */
let fakeOn = false;
browser.runtime.onMessage.addListener(async (msg) => {
  const saved = { saved: true, on: true, posts: 20, thread: 'Sample Speaker Build Thread', page: 12, lastPage: 700, stars: 20 };
  if (msg.type === 'pageStatus') return fakeOn ? saved : { saved: false, on: false };
  if (msg.type === 'tabSwitched') { fakeOn = msg.on; return fakeOn ? saved : { saved: false, on: false }; }
  return undefined;
});
