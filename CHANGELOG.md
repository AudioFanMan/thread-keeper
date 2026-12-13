# Changes

Each release's notes come from its section below. The text after the version number is the release title.

## 0.2.6: About tab with update check

- New **About** tab in the library, after Help. It shows the version you have and checks GitHub for a newer one.
- If there is a newer version, it says what's new and has an **Install** button: Firefox asks you to confirm, and your library stays as it is. Otherwise it says you're up to date.
- The check is one request to GitHub, made only when you open the About tab. Nothing about you or your library is sent.

## 0.2.5: give a forum's list of threads to an AI

- New button in the Forums tab: **Ask an AI about these threads**. It makes a file holding the forum's name and, for each thread, one line: title, who started it, replies, views and link. Nothing else goes in. Give it to Claude, ChatGPT or Gemini to make a table of contents.
- The request is filled in for you (a table of contents grouped by topic, plus a list of the threads Nelson Pass started, when there are any) and you can change it.
- The Forums list shows each thread on one line, with who started it in its own column.
- Thread Keeper still never opens threads by itself: the list comes only from the forum list pages you open.

## 0.2.4: forum indexes (one line per thread)

- New **Forums** tab in the library. Open a subforum's list of threads (for example Pass Labs, sorted by views) with Thread Keeper on, and every list page you visit adds its threads to that subforum's index: one line per thread, however many pages the thread has.
- Find a thread by name (e.g. M2X), sort by views, replies, latest post or newest thread, show only threads you've saved, and pin the ones you follow to the top.
- Saved threads open in the reader; others open on the forum. Each line shows how many of the thread's pages you've saved and your bookmarks in it.
- List pages you saved with an earlier version are read into the index when you open the Forums tab.
- With a data folder, each index is also written as a web page under forums/, and listed on the folder's front page. "Download as web page" saves one anywhere.

## 0.2.3: thumbnails open the saved picture; missing attachments say why

- In the web pages in your data folder, a thumbnail inside a post now opens the saved full-size picture or file, not the forum.
- An attachment that couldn't be saved is marked with the reason, both in the library's reader and in the data folder's pages ("⚠ not saved: you need to be logged in to the forum"). Thread Keeper remembers the reason after Firefox restarts.
- A page's copy in the data folder is updated once all its images and attachments are in, so its links point at the saved files.

## 0.2.2: signed by Mozilla

- The first version signed by Mozilla: it installs permanently in regular Firefox, with no more about:debugging.
- Thread Keeper now has its permanent ID, so a signed install is a new add-on: export your library from the test version first, then import it.
- If you use the Thread Keeper Helper, install the new helper (1.1.0) from the zip below so it recognises the signed add-on.
- MIT licence.

## 0.2.1: see when images and files are saved

- The note on each page stays up while that page's images and attachments save ("2 files still saving…"), then says **✓ all files saved**, or which files couldn't be saved and why (too big, not logged in to the forum, removed from the forum).
- The toolbar menu shows a live count in plain words, and reminds you to wait before quitting Firefox.
- **Get missing images & files** on the library's Threads page downloads missing images and attachments from your saved posts, without visiting the pages again.

The helper is unchanged from 0.2.0; its zips are attached again for convenience.

## 0.2.0: your library in a folder, and Ask an AI

- Keep the library as ordinary files in your Downloads folder, or in any folder with the Thread Keeper Helper. Only new or changed pages are written.
- Ask an AI: turn a thread, your bookmarks or a search into files for Claude, ChatGPT, Gemini or another AI.

## 0.1.0: first test version
