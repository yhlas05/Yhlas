# Flipbook Studio

Make flip books from PDF files and images. It runs in the browser and can be installed
as an app on computers (Chrome / Edge) and on Android phones.

## Features (version 1)
- Library of books, saved on the device (IndexedDB). Nothing is uploaded to a server.
- Add PDF files (every page becomes a book page) and images (JPG, PNG, WebP, GIF…).
- Rename the book, reorder pages, delete pages. The first page is the cover.
- Reader with a 3D page-turn: two pages side by side on wide screens, one page on phones.
- Turn pages by swiping, tapping a side of the page, the arrow buttons, or the keyboard arrows.
- Full-screen reading. Works offline after the first visit.

## Run it on your computer
```bash
cd flipbook
python3 -m http.server 8000
```
Then open http://localhost:8000.

## Put it online with Netlify
1. Build the zip: `./make-netlify.sh` (creates `releases/flipbook-studio-netlify-<version>.zip`).
2. Unzip it.
3. **First time:** drag the unzipped folder onto https://app.netlify.com/drop and sign in to keep the site.
4. **Updates:** open the site in Netlify → **Deploys** → drag the new unzipped folder onto the drop area.
   The address stays the same.

## Install as an app
The app must be served over **https** (Netlify does this for you).
- **Computer:** open it in Chrome or Edge and click **Install app** (or the install icon in the address bar).
- **Android:** open it in Chrome, then tap **Install app**, or menu ⋮ → **Add to Home screen / Install app**.

## Files
- `index.html`, `styles.css`: page and styling
- `app.js`: screens (library, editor, reader) and file import
- `flipbook.js`: the page-turning book
- `db.js`: storage on the device
- `manifest.webmanifest`, `sw.js`, `icons/`: what makes it installable and work offline
- `vendor/`: PDF.js (Mozilla, Apache-2.0 licence) for reading PDF files

When you change any file, raise `VERSION` in `sw.js` so installed apps pick up the update.
