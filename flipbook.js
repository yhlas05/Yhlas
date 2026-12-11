// FlipBook: shows a list of page images as a book with a 3D page-turn.
// Wide screens show two pages side by side; narrow screens (phones) show one.
// Controls: swipe, tap/click a side, arrow keys, or the next()/prev() methods.

const TURN_MS = 700;

export class FlipBook {
  constructor(stage, pages, { onChange } = {}) {
    this.stage = stage;
    this.pages = pages; // [{ url, w, h }]
    this.onChange = onChange;
    this.page = 0; // index of the first visible page
    this.aspect = pages[0].h / pages[0].w;
    this.animating = new Map(); // sheet index -> { order, timer }
    this.order = 0;

    this.root = document.createElement('div');
    this.root.className = 'fb';
    stage.appendChild(this.root);

    this.onKey = (e) => {
      if (e.target.closest && e.target.closest('input, textarea')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); this.next(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); this.prev(); }
      else if (e.key === 'Home') this.first();
      else if (e.key === 'End') this.last();
    };
    document.addEventListener('keydown', this.onKey);

    this.bindPointer();

    let raf = 0;
    this.ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => this.layout());
    });
    this.ro.observe(stage);
    this.layout();
  }

  bindPointer() {
    let start = null;
    this.stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY };
    });
    this.stage.addEventListener('pointerup', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        dx < 0 ? this.next() : this.prev();
      } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
        const r = this.root.getBoundingClientRect();
        const x = e.clientX - (r.left + r.width / 2);
        // In single-page mode, only the left third goes back.
        const back = this.mode === 'spread' ? x < 0 : e.clientX < r.left + r.width / 3;
        back ? this.prev() : this.next();
      }
    });
    this.stage.addEventListener('pointercancel', () => { start = null; });
  }

  layout() {
    const W = this.stage.clientWidth - 24;
    const H = this.stage.clientHeight - 24;
    if (W <= 0 || H <= 0) return;
    const a = this.aspect;
    const spreadW = Math.min(W / 2, H / a);
    const singleW = Math.min(W, H / a);
    const mode = this.pages.length > 1 && spreadW >= singleW * 0.75 ? 'spread' : 'single';
    this.mode = mode;
    this.pw = Math.floor(mode === 'spread' ? spreadW : singleW);
    this.ph = Math.floor(this.pw * a);
    this.build();
  }

  build() {
    const { pages, mode, pw, ph } = this;
    const n = pages.length;
    this.animating.forEach((a) => clearTimeout(a.timer));
    this.animating.clear();

    this.root.className = `fb ${mode} no-anim`;
    this.root.style.width = `${mode === 'spread' ? pw * 2 : pw}px`;
    this.root.style.height = `${ph}px`;
    this.root.textContent = '';

    if (mode === 'spread') {
      this.nSheets = Math.ceil(n / 2);
      // With an odd page count, stop with the last page on the right.
      this.maxCur = n % 2 === 0 ? this.nSheets : this.nSheets - 1;
      this.cur = Math.ceil(this.page / 2);
    } else {
      this.nSheets = n;
      this.maxCur = n - 1;
      this.cur = this.page;
    }
    this.cur = Math.max(0, Math.min(this.cur, this.maxCur));

    this.sheets = [];
    for (let k = 0; k < this.nSheets; k++) {
      const front = mode === 'spread' ? pages[2 * k] : pages[k];
      const back = mode === 'spread' ? pages[2 * k + 1] : null;
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      sheet.style.width = `${pw}px`;
      sheet.style.height = `${ph}px`;
      sheet.style.left = mode === 'spread' ? `${pw}px` : '0px';
      sheet.append(face('front', front), face('back', back));
      this.root.appendChild(sheet);
      this.sheets.push(sheet);
    }
    this.apply();
    // Re-enable animation after the first paint at the new size.
    this.root.getBoundingClientRect();
    requestAnimationFrame(() => this.root.classList.remove('no-anim'));
  }

  apply() {
    const { sheets, cur, nSheets, mode, pw } = this;
    sheets.forEach((s, k) => {
      const flipped = k < cur;
      s.classList.toggle('flipped', flipped);
      s.style.transform = flipped ? 'rotateY(-180deg)' : 'rotateY(0deg)';
      const anim = this.animating.get(k);
      s.style.zIndex = anim ? 1000 + anim.order : flipped ? k + 1 : nSheets - k + 1;
    });
    // Centre the book when it is closed (cover only, or back cover only).
    let shift = 0;
    if (mode === 'spread') {
      if (cur === 0) shift = -pw / 2;
      else if (cur === nSheets) shift = pw / 2;
    }
    this.root.style.transform = `translateX(${shift}px)`;

    this.page = mode === 'spread' ? (cur === 0 ? 0 : 2 * cur - 1) : cur;
    if (this.onChange) this.onChange(this.info());
  }

  info() {
    const n = this.pages.length;
    if (this.mode === 'single' || this.cur === 0) return { label: `${this.page + 1} / ${n}`, atStart: this.cur === 0, atEnd: this.cur >= this.maxCur };
    const left = 2 * this.cur - 1;
    const right = left + 1;
    const label = right < n ? `${left + 1}–${right + 1} / ${n}` : `${left + 1} / ${n}`;
    return { label, atStart: false, atEnd: this.cur >= this.maxCur };
  }

  animate(k) {
    const prev = this.animating.get(k);
    if (prev) clearTimeout(prev.timer);
    const entry = { order: ++this.order };
    entry.timer = setTimeout(() => {
      this.animating.delete(k);
      this.apply();
    }, TURN_MS + 50);
    this.animating.set(k, entry);
  }

  next() {
    if (this.cur >= this.maxCur) return;
    this.animate(this.cur);
    this.cur++;
    this.apply();
  }

  prev() {
    if (this.cur <= 0) return;
    this.cur--;
    this.animate(this.cur);
    this.apply();
  }

  goTo(cur) {
    cur = Math.max(0, Math.min(cur, this.maxCur));
    if (cur === this.cur) return;
    const [lo, hi] = cur > this.cur ? [this.cur, cur] : [cur, this.cur];
    for (let k = lo; k < hi; k++) this.animate(k);
    this.cur = cur;
    this.apply();
  }

  first() { this.goTo(0); }
  last() { this.goTo(this.maxCur); }

  destroy() {
    this.ro.disconnect();
    document.removeEventListener('keydown', this.onKey);
    this.animating.forEach((a) => clearTimeout(a.timer));
    this.root.remove();
  }
}

function face(side, page) {
  const el = document.createElement('div');
  el.className = `face ${side}`;
  if (page) {
    const img = document.createElement('img');
    img.src = page.url;
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    el.appendChild(img);
  } else {
    el.classList.add('blank');
  }
  return el;
}
