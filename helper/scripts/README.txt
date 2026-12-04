Thread Keeper Helper
====================

A small program that lets the Thread Keeper Firefox add-on keep its library in any
folder you choose (for example Documents\ThreadKeeper, or a Dropbox/OneDrive folder).
Without it, the add-on can still keep a copy in your Downloads folder.

What it does: Firefox starts it when the add-on needs it. It only reads and writes
inside the folder you chose in the add-on's settings, and refuses anything outside it.
It does not connect to the internet.

Install
  Windows: double-click install-windows.cmd
           (if Windows says "Windows protected your PC", click "More info", then "Run anyway":
            the program isn't signed with a paid certificate)
  macOS:   right-click install-macos.command, choose Open, then Open again
  Linux:   sh install-linux.sh

Then restart Firefox and open Thread Keeper's library > Settings > Data folder >
"In any folder I choose".

Uninstall: run the matching uninstall script. Your library folder is not touched.
