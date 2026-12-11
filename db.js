// Local storage for books and pages, using IndexedDB.
// Everything stays on the device: nothing is uploaded to a server.

const DB_NAME = 'flipbook-studio';
const DB_VERSION = 1;

let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        // book: { id, title, pageIds: [], created, updated }
        db.createObjectStore('books', { keyPath: 'id' });
        // page: { id, blob, w, h }
        db.createObjectStore('pages', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(storeName, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    const req = fn(store);
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const db = {
  listBooks: () => run('books', 'readonly', (s) => s.getAll()),
  getBook: (id) => run('books', 'readonly', (s) => s.get(id)),
  putBook: (book) => run('books', 'readwrite', (s) => s.put(book)),
  getPage: (id) => run('pages', 'readonly', (s) => s.get(id)),
  putPage: (page) => run('pages', 'readwrite', (s) => s.put(page)),
  deletePages: (ids) => run('pages', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); }),
  async deleteBook(book) {
    await this.deletePages(book.pageIds);
    await run('books', 'readwrite', (s) => s.delete(book.id));
  },
};
