# Thread Keeper

A Firefox add-on for reading long forum threads such as diyAudio's mega-threads. It saves every thread page you read, so you can:

- **read offline**, including the images and attachments (schematics, PDFs) in posts
- **search** everything you've read, by words, exact phrases, author or tag
- **bookmark** any post with a **☆ Bookmark** button, adding tags and a note
- **build a table of contents** for a thread from your bookmarks, then download it as a web page or copy it as BBCode to post on the forum
- **see which pages you've read**: a map of the thread with one square per page

Everything stays in your browser. Nothing is sent anywhere, and the add-on only saves pages you open yourself; it never crawls the forum.

## Install

### Try it (removed when Firefox restarts)
1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and choose `thread-keeper.xpi` (or `manifest.json` in this folder).

### Keep it installed
Release Firefox only keeps add-ons that Mozilla has signed. Signing is free, and the add-on doesn't have to be listed publicly:
1. Create an account at <https://addons.mozilla.org/developers/>.
2. Choose **Submit a New Add-on → On your own**, then upload `thread-keeper.xpi`.
3. Install the signed `.xpi` it gives back. You can share that file with other forum members.

Or use Firefox Developer Edition or Nightly: set `xpinstall.signatures.required` to `false` in `about:config`, then open the `.xpi` file.

## Use

When you first install it, Thread Keeper opens its library on a short welcome guide. You can get back to that guide any time from **Help** in the library.

1. Open a thread on diyAudio, click the **★ Thread Keeper** button in Firefox's toolbar, and switch on **On in this tab**. Thread Keeper works **per tab**: only that tab saves pages and shows Bookmark buttons, and the toolbar button shows **ON** (or the number of posts saved) there. Tabs you open from that tab, such as "open page 5 in a new tab", are switched on too. Each page you then read in the tab is saved, and a note at the bottom right says "Saved page 12 of 700 · 20 posts". (Settings has an option to switch on automatically in every tab instead.)
2. Click **☆ Bookmark** next to a post's number to bookmark it. Add tags such as `schematic, BOM, rev C` and a note.
3. Open the **library** with the **★ Thread Keeper library** button at the bottom right of any saved thread page, the **Open library** link in the save note, or the Thread Keeper icon in Firefox's toolbar. If the icon isn't there, it is in the puzzle-piece (Extensions) menu; right-click it there and choose **Pin to Toolbar**.

The library has these sections:
   - **Search**: try `notch filter`, `"port tuning"`, `author:name`, `tag:schematic` or `-offtopic`. You can also filter by thread, by bookmarked posts, or by posts with attachments or images.
   - **Threads**: one square per page. Blue squares are saved and open in the offline reader; grey squares open that page on the forum, where it is saved as you read it.
   - **Contents**: your bookmarks grouped by tag. **Download as web page** or **Copy as BBCode**.
   - **Saved pages**: every saved page, including the full copy of each page.
   - **Settings**: which sites Thread Keeper works on (diyaudio.com by default; any XenForo forum works), whether to switch on automatically in every tab, whether to keep full-page copies and download files, and a size limit for files. Also export and import, in three sizes: **bookmarks** only (small, for sharing an index with others), **everything without images** (bookmarks plus all post text), and **everything with images** (one `.zip` with page copies, images and attachments too: a complete backup, or a way to move your library to another computer).

## Notes

- Revisiting a page you've already saved doesn't save it again unless its posts have changed (an edit, a new post on the last page). The save note says "already saved, no changes since …". Likes and reaction counts don't count as changes. To force a fresh copy, use **Save just this page** in the toolbar menu.
- Disk use: a fully read 700-page thread with images can take a few hundred MB. Turn off full-page copies or file downloads in Settings to save space. Firefox keeps the data until you delete it in Settings or uninstall the add-on.
- Attachments that require you to be logged in are saved only when you are logged in.
- If the forum shows its "Validating browser…" check, the page isn't saved. It is saved once the real page loads.
- Bookmarks you import from someone else work straight away: links go to the posts on the forum even if you haven't saved those pages.

## For developers

- `src/parse.js` reads posts from XenForo 2 thread pages
- `src/content.js` saves the page and adds the ☆ buttons
- `src/background.js` stores pages and downloads files
- `src/db.js` handles storage (IndexedDB)
- `library/` holds the search, reader and table-of-contents page
- `popup/` holds the toolbar menu

Tests run the real scripts in Chromium against a sample thread page, with no network:

```bash
node test/run-tests.js
```

Lint and build with Mozilla's tool:

```bash
npx web-ext lint --ignore-files "test/**"
npx web-ext build --ignore-files "test/**" "*.xpi"
```
