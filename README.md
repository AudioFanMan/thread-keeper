# Thread Keeper

A Firefox add-on for reading long forum threads such as diyAudio's mega-threads. It saves every thread page you read, so you can:

- **read offline**, including the images and attachments (schematics, PDFs) in posts
- **search** everything you've read, by words, exact phrases, author or tag
- **bookmark** any post with a **☆ Bookmark** button, adding tags and a note
- **build a table of contents** for a thread from your bookmarks, then download it as a web page or copy it as BBCode to post on the forum
- **see which pages you've read**: a map of the thread with one square per page
- **keep the library as ordinary files** in a folder: web pages you can open in any browser, plain-text (Markdown) copies, and the images and attachments
- **ask an AI about a thread**: turn a thread, your bookmarks or a search into a file for Claude, ChatGPT, Gemini or another AI

Nothing is sent anywhere unless you send it yourself, and the add-on only saves pages you open yourself; it never crawls the forum.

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
   - **Ask an AI**: pick a thread (or a range of its pages), your bookmarks (optionally one tag), or the posts your last search found; pick **Claude**, **ChatGPT**, **Gemini** or **another AI**; optionally type your question. **Make the file** gives one or more `.md` files to attach in that AI's chat (or to a Claude or ChatGPT Project), or to copy and paste. Claude gets each post as a tagged block with its number, author, date, link and your tags and notes; the others get the same in Markdown. Long threads are split into parts sized for each AI. Asking two AIs the same question is a good way to compare answers.
   - **Saved pages**: every saved page, including the full copy of each page.
   - **Settings**: which sites Thread Keeper works on (diyaudio.com by default; any XenForo forum works), whether to switch on automatically in every tab, whether to keep full-page copies and download files, and a size limit for files. Also export and import, in three sizes: **bookmarks** only (small, for sharing an index with others), **everything without images** (bookmarks plus all post text), and **everything with images** (one `.zip` with page copies, images and attachments too: a complete backup, or a way to move your library to another computer).

## Forum indexes

Open a subforum's list of threads (for example Pass Labs) with Thread Keeper on, and page through it in any sort order. Each list page you visit adds its threads to that subforum's index in the library's **Forums** tab: one line per thread, with its starter, replies, views, last post and how much of it you've saved. Find a thread by name, sort, and pin the ones you follow. **Ask an AI about these threads** makes a file with the forum's name and one line per thread (title, starter, replies, views, link) for an AI to turn into a table of contents. Thread pages are only saved when you open them; Thread Keeper never opens threads by itself.

## Data folder

Firefox keeps the library in its own storage. In **Settings → Data folder** you can also have Thread Keeper keep it as ordinary files that you can open, back up, sync (Dropbox, OneDrive…) or point an AI at:

- **In my Downloads folder** works straight away: files go to `Downloads/ThreadKeeper` (you can change the subfolder name). Firefox only lets add-ons write inside Downloads.
- **In any folder I choose** needs the small **Thread Keeper Helper** program, because Firefox doesn't let add-ons write anywhere else. Download the zip for your system from the release page (`thread-keeper-helper-windows.zip`, `-macos.zip` or `-linux.zip`), unzip it and run the installer inside (`install-windows.cmd`, `install-macos.command`, or `sh install-linux.sh`). No administrator rights are needed. Restart Firefox, then choose the folder in Settings. The helper only reads and writes inside that folder and never connects to the internet. It isn't signed with a paid certificate, so Windows may say "Windows protected your PC" (click **More info → Run anyway**) and on macOS you right-click the installer and choose **Open**. Firefox installed as a Snap or Flatpak on Linux may not be allowed to start it.

Only new or changed pages are written; an unchanged revisit writes nothing, and each image or attachment is written once. **Write the whole library now** fills a new folder with everything saved so far. With the helper, **Rebuild library from folder** reads a folder back in, for example on a new computer.

The folder looks like this:

```
ThreadKeeper/
  index.html            all your threads (open it in any browser)
  bookmarks.json
  threads/diyaudio.com/97043-the-elsinore-project-thread/
    index.html          saved pages and your bookmarks by tag
    pages/page-0012.html    readable page, with local images and attachments
    text/page-0012.md       the same posts as plain text, handy for AIs
    originals/page-0012.html  the full page as the forum showed it
    data/page-0012.json     for rebuilding the library
    files/…                 images and attachments
```

## Images and attachments

Thread Keeper downloads each page's images and attachments (PDFs, zips, any file type) in the background, two at a time, so you can move on to the next page straight away.

- The note on the page stays up while that page's files are saving ("2 files still saving…"), then says **✓ all files saved**, or which files couldn't be saved and why (too big for the size limit, not logged in to the forum, removed from the forum).
- The **★ Thread Keeper** toolbar menu shows a live count for everything still saving. Before you quit Firefox, wait until it says all saved; files still waiting when Firefox closes aren't saved.
- **Get missing images & files** (library → Threads, for one thread or all of them) downloads anything that's missing straight from your saved posts, without visiting the pages again. Use it after closing Firefox too early, or after logging in.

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
- `src/folder.js` writes the data folder (Downloads, or through the helper)
- `src/format.js` builds the folder's pages and the AI exports
- `src/zip.js` reads and writes `.zip` backups
- `helper/` is the Thread Keeper Helper (Go); `helper/build.sh` builds the three zips into `dist/`
- `library/` holds the search, reader and table-of-contents page
- `popup/` holds the toolbar menu

Tests run the real scripts in Chromium against a sample thread page, with no network:

```bash
node test/run-tests.js
```

The helper-mode tests build and run the real helper if Go is installed. The helper has its own tests (`cd helper && go test ./...`). A load test saves a made-up 700-page thread (14,000 posts) and times the library (`TK_HELPER=path/to/helper node test/load-test.js` also writes it to a folder).

Lint and build with Mozilla's tool:

```bash
npx web-ext lint --ignore-files "test/**"
npx web-ext build --ignore-files "test/**" "helper/**" "dist/**" "*.xpi"
```

Releases are published by GitHub Actions (`.github/workflows/release.yml`): raise the version in `manifest.json`, add a section for it at the top of `CHANGELOG.md` (its heading line becomes the release title), and push. The workflow tests and builds the helper, builds the `.xpi`, and attaches them to the new release.

## Licence

MIT. See `LICENSE`.
