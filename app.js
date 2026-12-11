import { db, uid } from './db.js';
import { FlipBook } from './flipbook.js';

const view = document.getElementById('view');
const isPhone = matchMedia('(max-width: 700px)').matches;
const MAX_DIM = isPhone ? 1600 : 2000; // longest side, in pixels, of a stored page

// ---------- small helpers ----------

let cleanups = [];
const onLeave = (fn) => cleanups.push(fn);
function leaveView() {
  cleanups.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  cleanups = [];
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

const progressEl = document.getElementById('progress');
function progress(text, frac) {
  progressEl.hidden = false;
  document.getElementById('progressText').textContent = text;
  document.getElementById('progressBar').style.width = `${Math.round((frac || 0) * 100)}%`;
}
const progressDone = () => { progressEl.hidden = true; };

function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.9) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image'))), type, quality));
}

// Object URLs for stored page images, freed when the view changes.
async function pageUrls(ids) {
  const pages = await Promise.all(ids.map((id) => db.getPage(id)));
  const out = pages.filter(Boolean).map((p) => ({ id: p.id, w: p.w, h: p.h, url: URL.createObjectURL(p.blob) }));
  onLeave(() => out.forEach((p) => URL.revokeObjectURL(p.url)));
  return out;
}

// ---------- importing files ----------

async function importImage(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error(`"${file.name}" is not an image this browser can open`);
  }
  const scale = Math.min(1, MAX_DIM / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const blob = await canvasToBlob(canvas);
  canvas.width = canvas.height = 0;
  return { id: uid(), blob, w, h };
}

let pdfjsPromise;
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('./vendor/pdf.min.mjs').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

// Renders each PDF page to an image. Calls onPage(page) as each one is ready.
async function importPdf(file, onPage, onProgress) {
  const pdfjs = await loadPdfJs();
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new Error(`"${file.name}" is password-protected`);
    throw new Error(`"${file.name}" could not be read as a PDF`);
  }
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onProgress(i, doc.numPages);
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(MAX_DIM / Math.max(base.width, base.height), 4);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
      await onPage({ id: uid(), blob, w: canvas.width, h: canvas.height });
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  } finally {
    doc.destroy();
  }
}

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImage = (f) => f.type.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(f.name);

async function addFiles(book, files) {
  files = [...files].filter((f) => isPdf(f) || isImage(f));
  if (!files.length) { toast('Choose PDF files or images'); return; }
  let added = 0;
  const errors = [];
  const addPage = async (page) => {
    await db.putPage(page);
    book.pageIds.push(page.id);
    added++;
  };
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const label = files.length > 1 ? `File ${i + 1} of ${files.length}: ` : '';
    try {
      if (isPdf(f)) {
        await importPdf(f, addPage, (p, total) =>
          progress(`${label}reading PDF page ${p} of ${total}…`, (i + (p - 1) / total) / files.length));
      } else {
        progress(`${label}adding image…`, i / files.length);
        await addPage(await importImage(f));
      }
    } catch (e) {
      console.error(e);
      errors.push(e.message || String(e));
    }
    book.updated = Date.now();
    await db.putBook(book);
  }
  progressDone();
  if (errors.length) toast(errors[0] + (errors.length > 1 ? ` (and ${errors.length - 1} more problems)` : ''));
  else toast(`Added ${added} page${added === 1 ? '' : 's'}`);
}

// ---------- views ----------

async function renderLibrary() {
  const books = (await db.listBooks()).sort((a, b) => b.updated - a.updated);
  view.innerHTML = `
    <section class="library">
      <div class="lib-head">
        <div>
          <h1>My books</h1>
          <p class="muted">Make a flip book from PDF files and pictures. Books are saved on this device.</p>
        </div>
        <button class="btn primary" id="newBook">+ New book</button>
      </div>
      <div class="grid" id="grid"></div>
    </section>`;
  document.getElementById('newBook').onclick = newBook;
  const grid = document.getElementById('grid');

  if (!books.length) {
    grid.outerHTML = `
      <div class="empty">
        <div class="empty-art" aria-hidden="true"><span></span><span></span></div>
        <h2>No books yet</h2>
        <p>Create your first book, then add a PDF or some photos. They become pages you can flip through.</p>
        <button class="btn primary" id="newBook2">+ Create a book</button>
      </div>`;
    document.getElementById('newBook2').onclick = newBook;
    return;
  }

  const covers = await pageUrls(books.map((b) => b.pageIds[0]).filter(Boolean));
  const coverById = new Map(covers.map((c) => [c.id, c.url]));
  for (const b of books) {
    const cover = coverById.get(b.pageIds[0]);
    const card = document.createElement('article');
    card.className = 'book-card';
    card.innerHTML = `
      <a class="cover" href="#/${b.pageIds.length ? 'read' : 'edit'}/${b.id}" aria-label="Open ${esc(b.title)}">
        ${cover ? `<img src="${cover}" alt="">` : '<span class="cover-empty">No pages yet</span>'}
      </a>
      <div class="meta">
        <h3 title="${esc(b.title)}">${esc(b.title)}</h3>
        <p class="muted">${b.pageIds.length} page${b.pageIds.length === 1 ? '' : 's'}</p>
        <div class="actions">
          ${b.pageIds.length ? `<a class="btn small" href="#/read/${b.id}">Read</a>` : ''}
          <a class="btn small ghost" href="#/edit/${b.id}">Edit</a>
          <button class="btn small ghost danger" data-del>Delete</button>
        </div>
      </div>`;
    card.querySelector('[data-del]').onclick = async () => {
      if (!confirm(`Delete "${b.title}"? This can't be undone.`)) return;
      await db.deleteBook(b);
      toast('Book deleted');
      route();
    };
    grid.appendChild(card);
  }
}

async function newBook() {
  const now = Date.now();
  const book = { id: uid(), title: 'Untitled book', pageIds: [], created: now, updated: now };
  await db.putBook(book);
  // Ask the browser not to clear saved books when space runs low.
  navigator.storage?.persist?.();
  location.hash = `#/edit/${book.id}`;
}

async function renderEditor(id) {
  const book = await db.getBook(id);
  if (!book) { toast('Book not found'); location.hash = '#/'; return; }

  view.innerHTML = `
    <section class="editor">
      <div class="ed-head">
        <a href="#/" class="btn ghost small">← Library</a>
        <input id="title" class="title-input" maxlength="80" aria-label="Book title" value="${esc(book.title)}">
        <a class="btn primary" id="readBtn" href="#/read/${book.id}">Read book</a>
      </div>
      <label class="dropzone" id="drop">
        <input type="file" id="fileInput" accept="application/pdf,.pdf,image/*" multiple>
        <span class="dz-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>
        </span>
        <strong>Add PDF files or images</strong>
        <span class="muted">Tap to choose files, or drop them here. Each PDF page becomes a book page.</span>
      </label>
      <div class="pages-head">
        <h2>Pages <span class="count" id="count"></span></h2>
        <p class="muted">The first page is the cover. Use the arrows to change the order.</p>
      </div>
      <div class="pages" id="pages"></div>
    </section>`;

  const title = document.getElementById('title');
  let saveTimer;
  const saveTitle = async () => {
    book.title = title.value.trim() || 'Untitled book';
    book.updated = Date.now();
    await db.putBook(book);
  };
  title.addEventListener('input', () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveTitle, 400); });
  title.addEventListener('focus', () => { if (book.title === 'Untitled book') title.select(); });
  onLeave(() => { clearTimeout(saveTimer); if (title.value.trim() && title.value.trim() !== book.title) saveTitle(); });

  const readBtn = document.getElementById('readBtn');
  const pagesEl = document.getElementById('pages');
  let urls = new Map();

  async function drawPages() {
    const missing = book.pageIds.filter((pid) => !urls.has(pid));
    (await pageUrls(missing)).forEach((p) => urls.set(p.id, p.url));
    document.getElementById('count').textContent = book.pageIds.length ? `(${book.pageIds.length})` : '';
    readBtn.classList.toggle('disabled', !book.pageIds.length);
    if (!book.pageIds.length) {
      pagesEl.innerHTML = '<p class="muted no-pages">No pages yet. Add a PDF or some images above.</p>';
      return;
    }
    const last = book.pageIds.length - 1;
    pagesEl.innerHTML = book.pageIds.map((pid, i) => `
      <figure class="page-card" data-i="${i}">
        <div class="thumb"><img src="${urls.get(pid) || ''}" alt="Page ${i + 1}" loading="lazy"></div>
        <figcaption>
          <span class="num">${i === 0 ? 'Cover' : i + 1}</span>
          <span class="pc-actions">
            <button class="icon-btn small" data-act="left" aria-label="Move page ${i + 1} earlier" ${i === 0 ? 'disabled' : ''}>‹</button>
            <button class="icon-btn small" data-act="right" aria-label="Move page ${i + 1} later" ${i === last ? 'disabled' : ''}>›</button>
            <button class="icon-btn small danger" data-act="del" aria-label="Delete page ${i + 1}">✕</button>
          </span>
        </figcaption>
      </figure>`).join('');
  }

  pagesEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const i = Number(btn.closest('.page-card').dataset.i);
    const ids = book.pageIds;
    if (btn.dataset.act === 'left' && i > 0) [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
    else if (btn.dataset.act === 'right' && i < ids.length - 1) [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
    else if (btn.dataset.act === 'del') {
      const [removed] = ids.splice(i, 1);
      await db.deletePages([removed]);
    } else return;
    book.updated = Date.now();
    await db.putBook(book);
    await drawPages();
  });

  readBtn.addEventListener('click', (e) => {
    if (!book.pageIds.length) { e.preventDefault(); toast('Add some pages first'); }
  });

  const input = document.getElementById('fileInput');
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    await addFiles(book, files);
    await drawPages();
  });

  const drop = document.getElementById('drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    await addFiles(book, e.dataTransfer.files);
    await drawPages();
  });

  await drawPages();
}

async function renderReader(id) {
  const book = await db.getBook(id);
  if (!book) { toast('Book not found'); location.hash = '#/'; return; }
  if (!book.pageIds.length) { toast('Add some pages first'); location.hash = `#/edit/${id}`; return; }

  document.body.classList.add('reading');
  onLeave(() => document.body.classList.remove('reading'));

  view.innerHTML = `
    <section class="reader">
      <div class="reader-bar">
        <a class="btn ghost small" href="#/edit/${book.id}">← Edit</a>
        <h1 class="reader-title">${esc(book.title)}</h1>
        <a class="btn ghost small" href="#/">Library</a>
        <button class="icon-btn" id="fsBtn" aria-label="Full screen" title="Full screen">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>
        </button>
      </div>
      <div class="stage" id="stage"></div>
      <div class="reader-nav">
        <button class="icon-btn" id="firstBtn" aria-label="First page">«</button>
        <button class="icon-btn big" id="prevBtn" aria-label="Previous page">‹</button>
        <span class="page-info" id="pageInfo"></span>
        <button class="icon-btn big" id="nextBtn" aria-label="Next page">›</button>
        <button class="icon-btn" id="lastBtn" aria-label="Last page">»</button>
      </div>
    </section>`;

  const pages = await pageUrls(book.pageIds);
  const info = document.getElementById('pageInfo');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const firstBtn = document.getElementById('firstBtn');
  const lastBtn = document.getElementById('lastBtn');
  const fb = new FlipBook(document.getElementById('stage'), pages, {
    onChange: ({ label, atStart, atEnd }) => {
      info.textContent = label;
      prevBtn.disabled = firstBtn.disabled = atStart;
      nextBtn.disabled = lastBtn.disabled = atEnd;
    },
  });
  onLeave(() => fb.destroy());
  prevBtn.onclick = () => fb.prev();
  nextBtn.onclick = () => fb.next();
  firstBtn.onclick = () => fb.first();
  lastBtn.onclick = () => fb.last();

  const fsBtn = document.getElementById('fsBtn');
  if (!document.fullscreenEnabled) fsBtn.hidden = true;
  fsBtn.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  };
  onLeave(() => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); });
}

// ---------- routing ----------

async function route() {
  leaveView();
  progressDone();
  document.getElementById('toast').classList.remove('show');
  const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    if (name === 'edit' && id) await renderEditor(id);
    else if (name === 'read' && id) await renderReader(id);
    else await renderLibrary();
  } catch (e) {
    console.error(e);
    view.innerHTML = `<section class="library"><h1>Something went wrong</h1><p class="muted">${esc(e.message || e)}</p><a class="btn" href="#/">Back to library</a></section>`;
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
route();

// ---------- install as an app ----------

let installEvent;
const installBtn = document.getElementById('installBtn');
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  installBtn.hidden = false;
});
installBtn.addEventListener('click', async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  installBtn.hidden = true;
});
window.addEventListener('appinstalled', () => { installBtn.hidden = true; toast('Flipbook Studio is installed'); });

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service worker not registered', e));
}
