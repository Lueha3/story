(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  // order of the tabs and of the sections on the 전체 view
  const CATS = [['outer', '아우터'], ['top', '상의'], ['bottom', '하의'], ['shoes', '신발'], ['acc', 'ACC'], ['etc', '기타']];
  const CAT_LABEL = {};
  CATS.forEach((c) => { CAT_LABEL[c[0]] = c[1]; });
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  const KST = 9 * 3600 * 1000;
  const MIN = 60 * 1000;
  const DAY = 24 * 3600 * 1000;
  const CHEV_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // A picture that fails to load (a busy moment on the server) is asked for again a few times
  // instead of staying a broken box.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG') return;
    const n = Number(img.dataset.retry || 0);
    const src = img.dataset.src0 || img.getAttribute('src') || '';
    if (n >= 4 || src.indexOf('/api/image/') !== 0) return;
    img.dataset.retry = String(n + 1);
    img.dataset.src0 = src;
    setTimeout(() => { if (img.isConnected) img.src = src + '?r=' + (n + 1); }, 800 * (n + 1) * (n + 1));
  }, true);

  // ---- data ----
  let STORIES = [];
  let handle = '';
  let avatar = '';
  const byId = {};

  // Dates are shown in Korea time whatever the visitor's phone is set to.
  function decorate(s) {
    const t = Date.parse(s.takenAt);
    const k = new Date(t + KST);
    const y = k.getUTCFullYear();
    const mo = k.getUTCMonth() + 1;
    const da = k.getUTCDate();
    const h = k.getUTCHours();
    const mm = k.getUTCMinutes();
    const now = new Date(Date.now() + KST);
    const today0 = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const di = Math.round((today0 - Date.UTC(y, mo - 1, da)) / DAY);
    const hhmm = pad(h) + ':' + pad(mm);
    s.t = t;
    s.dayKey = '' + y + pad(mo) + pad(da);
    s.md = mo + '월 ' + da + '일';
    s.full = s.md + ' ' + WEEK[k.getUTCDay()] + '요일';
    s.clock = (h < 12 ? '오전 ' : '오후 ') + ((h % 12) || 12) + ':' + pad(mm);
    s.rel = di <= 0 ? '오늘 ' + hhmm : (di === 1 ? '어제 ' + hhmm : mo + '.' + da + ' ' + WEEK[k.getUTCDay()]);
    s.isNew = Date.now() - t <= 60 * MIN;
    return s;
  }
  // oldest first every time the site opens; the switch only changes it until the page is reloaded
  let oldestFirst = true;
  try { localStorage.removeItem('honey-order'); } catch (e) { /* storage blocked */ }
  const listOf = (cat) => {
    const l = STORIES.filter((s) => s.cat === cat);
    return oldestFirst ? l.reverse() : l;
  };

  // the 전체 view leads each category with the owner's 대표 picks, in the order they were picked
  const frontOf = (list) => {
    const up = list.filter((s) => s.pinnedAt).sort((a, b) => Date.parse(a.pinnedAt) - Date.parse(b.pinnedAt));
    return up.length ? up.concat(list.filter((s) => !s.pinnedAt)) : list;
  };

  async function load() {
    const res = await fetch('/api/stories', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    handle = data.instagram || '';
    avatar = data.avatar || '';
    // a story whose timer has run out is gone at once, even before the server list catches up
    STORIES = data.stories.filter((s) => !s.hideAt || Date.parse(s.hideAt) > Date.now()).map((s) => decorate({ ...s, cat: s.category }));
    STORIES.forEach((s) => { byId[s.id] = s; });
  }

  // ---- toast ----
  const toast = $('toast');
  let toastTimer = 0;
  function say(msg) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
  }

  // ---- visit counting (anonymous; see /api/track) ----
  function track(type, storyId) {
    const body = JSON.stringify({ type: type, storyId: storyId || null, referrer: document.referrer || '' });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon('/api/track', new Blob([body], { type: 'text/plain' }))) return;
    } catch (e) { /* fall through */ }
    fetch('/api/track', { method: 'POST', body: body, keepalive: true }).catch(() => {});
  }
  const viewed = new Set();

  // ---- tabs and feed ----
  const feed = $('feed');
  const tabsEl = document.querySelector('.tabs');
  const tabsList = $('tabsList');
  // the site always opens on 전체; an old link that ends in a category name opens there too
  let tab = 'all';
  if (/^#(top|bottom|outer|shoes|acc|etc)$/.test(location.hash)) {
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* not allowed in some frames */ }
  }
  const ORDER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4v16"/><path d="M3 16l4 4 4-4"/><path d="M17 20V4"/><path d="M13 8l4-4 4 4"/></svg>';

  function renderTabs() {
    let html = '<button type="button" class="pill chip" data-tab="all" aria-pressed="' + (tab === 'all') + '"><span>전체<small>' + STORIES.length + '</small></span></button>';
    CATS.forEach((c) => {
      html += '<button type="button" class="pill chip" data-tab="' + c[0] + '" aria-pressed="' + (tab === c[0]) + '"><span>' + c[1] + '<small>' + listOf(c[0]).length + '</small></span></button>';
    });
    tabsList.innerHTML = html;
  }
  // "오늘 자정 마감": which Korea-time midnight the timer points at
  function endLabel(iso) {
    const KSTMS = 9 * 3600 * 1000;
    const t = Date.parse(iso);
    if (!t || t <= Date.now()) return '';
    const day = (ms) => Math.floor((ms + KSTMS) / 86400000);
    const d = day(t - 1) - day(Date.now());
    if (d <= 0) return '오늘 자정';
    if (d === 1) return '내일 자정';
    if (d === 2) return '모레 자정';
    const k = new Date(t - 1 + KSTMS);
    return (k.getUTCMonth() + 1) + '/' + k.getUTCDate() + ' 자정';
  }
  // Stickers over a story picture: time sale at the top, sold out / expired as a stamp a little above the middle.
  function marksHTML(s) {
    let h = '';
    if (s.saleState === 'soldout' || s.saleState === 'expired') {
      const sold = s.saleState === 'soldout';
      h += '<div class="mk-over ' + (sold ? 'is-sold' : 'is-exp') + '"><div class="mk-stamp">' +
        '<b>' + (sold ? '품절' : '기간만료') + '</b></div></div>';
    }
    if (s.timeSale) h += '<div class="mk-sale"><b>타임세일</b></div>';
    const end = s.hideAt ? endLabel(s.hideAt) : '';
    if (end) h += '<div class="mk-end' + (s.timeSale ? ' is-2nd' : '') + '"><b>' + end + ' 마감</b></div>';
    return h;
  }
  const marksLabel = (s) => (s.timeSale ? ', 타임세일' : '') + (s.hideAt && endLabel(s.hideAt) ? ', ' + endLabel(s.hideAt) + ' 마감' : '') + (s.saleState === 'soldout' ? ', 품절' : s.saleState === 'expired' ? ', 기간만료' : '');

  function tileHTML(s) {
    const label = CAT_LABEL[s.cat] + (s.itemName ? ', ' + s.itemName : '') + marksLabel(s) + ', 스토리 열기';
    return '<button type="button" class="tile" data-id="' + esc(s.id) + '" aria-label="' + esc(label) + '">' +
      '<div class="card"><img src="' + esc(s.imageUrl) + '" alt="" loading="lazy" decoding="async">' + marksHTML(s) + '</div></button>';
  }
  function renderFeed() {
    let html = '';
    if (!STORIES.length) {
      feed.innerHTML = '<p class="empty gut">아직 올라온 스토리가 없어요.</p>';
      return;
    }
    if (tab === 'all') {
      CATS.forEach((c) => {
        const list = listOf(c[0]);
        if (!list.length) return;
        html += '<section><div class="sec-h gut"><div class="sec-t"><h2>' + c[1] + '</h2><span>' + list.length + '개</span></div>' +
          '<button type="button" class="pill more-btn" data-tab="' + c[0] + '" aria-label="' + c[1] + ' 전체 보기"><span>전체 보기' + CHEV_ICON + '</span></button></div>' +
          '<div class="grid">' + frontOf(list).slice(0, 9).map(tileHTML).join('') + '</div></section>';
      });
    } else {
      const list = listOf(tab);
      html = '<section><div class="sec-h gut"><div class="sec-t"><h2>' + CAT_LABEL[tab] + '</h2><span>' + list.length + '개</span></div><button type="button" class="pill order-pill" aria-label="정렬: ' + (oldestFirst ? '오래된순' : '최신순') + '. 눌러서 바꾸기"><span>' + ORDER_ICON + (oldestFirst ? '오래된순' : '최신순') + '</span></button></div>' +
        (list.length ? '<div class="grid">' + list.map(tileHTML).join('') + '</div>' : '<p class="empty gut">아직 이 카테고리에 올라온 스토리가 없어요.</p>') +
        '</section>';
    }
    feed.innerHTML = html;
  }
  function setTab(next, keepScroll) {
    tab = next;
    renderTabs();
    renderFeed();
    if (!keepScroll) {
      const y = $('tabsAnchor').getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(tabsEl).top) || 0);
      if (window.scrollY > y) window.scrollTo({ top: Math.max(0, y), behavior: 'auto' });
    }
    const chip = tabsList.querySelector('[aria-pressed="true"]');
    if (chip) tabsList.scrollTo({ left: Math.max(0, chip.offsetLeft - 16), behavior: reduce ? 'auto' : 'smooth' });
  }
  function updateHeader() {
    if (avatar) {
      document.querySelectorAll('.avatar, .v-ava').forEach((el) => {
        if (el.dataset.src !== avatar) { el.dataset.src = avatar; el.innerHTML = '<img src="' + esc(avatar) + '" alt="">'; }
      });
    }
    $('handle').textContent = handle ? '@' + handle : '';
    $('vHandle').textContent = handle ? '@' + handle : '';
    if (!STORIES.length) {
      $('statusText').textContent = '첫 스토리를 기다리는 중이에요';
      return;
    }
    const diff = Math.max(0, Math.round((Date.now() - STORIES[0].t) / MIN));
    const ago = diff < 1 ? '방금 전' : (diff < 60 ? diff + '분 전' : (diff < 1440 ? Math.floor(diff / 60) + '시간 전' : Math.floor(diff / 1440) + '일 전'));
    $('statusText').textContent = '여기 있는 건 마음에 드시면 그냥 사시면 됩니다.';
  }

  // On a computer the category bar scrolls sideways by dragging with the mouse (a phone already
  // swipes it), and the mouse wheel scrolls it sideways too. A drag does not count as a click.
  let barDrag = null;
  let barDragged = false;
  tabsList.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    barDrag = { x: e.clientX, left: tabsList.scrollLeft, moved: false };
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!barDrag) return;
    const dx = e.clientX - barDrag.x;
    if (!barDrag.moved && Math.abs(dx) > 4) { barDrag.moved = true; tabsList.classList.add('is-dragging'); }
    if (barDrag.moved) tabsList.scrollLeft = barDrag.left - dx;
  });
  window.addEventListener('mouseup', () => {
    if (!barDrag) return;
    barDragged = barDrag.moved;
    barDrag = null;
    tabsList.classList.remove('is-dragging');
    setTimeout(() => { barDragged = false; }, 0);
  });
  tabsList.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if (tabsList.scrollWidth <= tabsList.clientWidth) return;
    tabsList.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });

  tabsList.addEventListener('click', (e) => {
    if (barDragged) { e.preventDefault(); e.stopPropagation(); return; }
    const chip = e.target.closest('.chip');
    if (chip) setTab(chip.dataset.tab);
  });

  // ---- viewer: plays one category, newest first ----
  const viewer = $('viewer');
  const vCard = $('vCard');
  const vImg = $('vImg');
  const vSegs = $('vSegs');
  const vFlag = $('vFlag');
  const vClose = $('vClose');
  const vCta = $('vCta');
  const DUR = 5000;
  let seq = [];
  let pos = 0;
  let fill = null;
  let elapsed = 0;
  let last = 0;
  let raf = 0;
  let paused = false;
  let lastFocus = null;
  let hideTimer = 0;

  function runOf(i) {
    let a = i;
    let b = i;
    while (a > 0 && seq[a - 1].dayKey === seq[i].dayKey) a -= 1;
    while (b < seq.length - 1 && seq[b + 1].dayKey === seq[i].dayKey) b += 1;
    return [a, b];
  }
  function show(flag) {
    const s = seq[pos];
    $('vMarks').innerHTML = marksHTML(s);
    if (!viewed.has(s.id)) { viewed.add(s.id); track('view', s.id); }
    const run = runOf(pos);
    const at = pos - run[0];
    const len = run[1] - run[0] + 1;
    vImg.src = s.imageUrl;
    vImg.alt = s.itemName ? s.itemName + ' 스토리' : '스토리';
    let segs = '';
    for (let i = 0; i < len; i += 1) {
      segs += '<span class="v-seg"><i style="transform:scaleX(' + (i < at || (reduce && i === at) ? 1 : 0) + ')"></i></span>';
    }
    vSegs.innerHTML = segs;
    fill = vSegs.children[at] ? vSegs.children[at].firstChild : null;
    placeHot();
    placeCta();
    vCta.hidden = !s.link;
    // no link: nothing at all over the bottom of the story, not even the shading
    document.querySelector('.v-bottom').hidden = !s.link;
    viewer.classList.toggle('has-link', !!s.link);
    if (s.link) vCta.href = s.link;
    // load the next picture early so tapping on feels instant
    if (seq[pos + 1]) { const pre = new Image(); pre.src = seq[pos + 1].imageUrl; }
    elapsed = 0;
  }
  // Puts the button exactly over the link sticker. The picture covers the card (object-fit: cover),
  // so the sticker's place in the picture is converted to its place on screen.
  const vHot = $('vHot');
  function placeHot() {
    const s = seq[pos];
    const b = null; // the button lives in its own strip under the story; nothing is drawn over the picture
    if (!b || !vImg.naturalWidth) { vHot.hidden = true; return; }
    const W = vCard.clientWidth;
    const H = vCard.clientHeight;
    const scale = Math.max(W / vImg.naturalWidth, H / vImg.naturalHeight);
    const iw = vImg.naturalWidth * scale;
    const ih = vImg.naturalHeight * scale;
    const ox = (W - iw) / 2;
    const oy = (H - ih) / 2;
    // a little larger than the sticker, so it is fully covered even when the reading is slightly off
    const padX = b.w * iw * 0.06;
    const padY = b.h * ih * 0.14;
    const w = b.w * iw + padX * 2;
    const h = b.h * ih + padY * 2;
    vHot.style.left = (ox + b.x * iw - padX) + 'px';
    vHot.style.top = (oy + b.y * ih - padY) + 'px';
    vHot.style.width = w + 'px';
    vHot.style.height = h + 'px';
    vHot.style.borderRadius = (h * 0.36) + 'px';
    vHot.style.fontSize = Math.max(11, Math.min(h * 0.44, w / 5.6)) + 'px';
    vHot.href = s.link;
    vHot.hidden = false;
  }
  // The product button sits on the bottom of the picture itself (stories keep that part plain),
  // never floating in the black under it. The picture is shown whole, from the top of the screen.
  function placeCta() {
    if (!vImg.naturalWidth) { viewer.style.removeProperty('--cta-bottom'); viewer.style.removeProperty('--cta-w'); return; }
    const W = vCard.clientWidth;
    const H = vCard.clientHeight;
    const scale = Math.min(W / vImg.naturalWidth, H / vImg.naturalHeight);
    const iw = vImg.naturalWidth * scale;
    const ih = vImg.naturalHeight * scale;
    const gap = Math.max(14, Math.round(ih * 0.05));
    viewer.style.setProperty('--cta-bottom', Math.max(0, viewer.clientHeight - ih) + gap + 'px');
    viewer.style.setProperty('--cta-w', Math.max(200, Math.min(iw - 28, 440)) + 'px');
  }
  vImg.addEventListener('load', () => { placeHot(); placeCta(); });
  window.addEventListener('resize', () => { if (!viewer.hidden) { placeHot(); placeCta(); } });

  // ---- light / dark switch (remembered on this phone) ----
  const themeBtn = $('themeBtn');
  const isDark = () => {
    const t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
  };
  function drawTheme() {
    const d = isDark();
    themeBtn.classList.toggle('is-dark', d);
    themeBtn.setAttribute('aria-label', d ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기');
  }
  drawTheme();
  themeBtn.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('honey-theme', next); } catch (e) { /* storage blocked */ }
    drawTheme();
  });

  // ---- no zooming: pinch, double tap, ctrl + wheel ----
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((n) => document.addEventListener(n, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  document.addEventListener('dblclick', (e) => e.preventDefault());

  function frame(ts) {
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(ts - last, 100) : 0;
    last = ts;
    if (paused || document.hidden || reduce || !vImg.complete) return;
    elapsed += dt;
    const p = Math.min(1, elapsed / DUR);
    if (fill) fill.style.transform = 'scaleX(' + p + ')';
    if (p >= 1) step(1);
  }
  function startLoop() {
    cancelAnimationFrame(raf);
    last = 0;
    raf = requestAnimationFrame(frame);
  }
  function openViewer(list, index, opener) {
    if (!list.length) return;
    seq = list;
    pos = Math.max(0, index);
    paused = false;
    lastFocus = opener || document.activeElement;
    clearTimeout(hideTimer);
    toast.hidden = true;
    viewer.hidden = false;
    viewer.style.removeProperty('--va');
    vCard.style.transform = '';
    toast.classList.add('on-view');
    document.documentElement.style.overflow = 'hidden';
    show(false);
    requestAnimationFrame(() => { viewer.classList.add('is-in'); });
    viewer.focus({ preventScroll: true });
    startLoop();
  }
  function closeViewer() {
    cancelAnimationFrame(raf);
    toast.hidden = true;
    viewer.classList.remove('is-in');
    toast.classList.remove('on-view');
    document.documentElement.style.overflow = '';
    clearTimeout(hideTimer);
    if (reduce) viewer.hidden = true;
    else hideTimer = setTimeout(() => { viewer.hidden = true; viewer.style.removeProperty('--va'); vCard.style.transform = ''; }, 180);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  function step(dir) {
    const next = pos + dir;
    if (next < 0) return;
    if (next >= seq.length) { closeViewer(); return; }
    const flag = seq[next].dayKey !== seq[pos].dayKey;
    pos = next;
    show(flag);
  }
  function jump(dir) {
    const run = runOf(pos);
    if (dir > 0) {
      if (run[1] + 1 >= seq.length) { closeViewer(); return; }
      pos = run[1] + 1;
    } else {
      if (run[0] === 0) return;
      pos = runOf(run[0] - 1)[0];
    }
    show(true);
  }

  feed.addEventListener('click', (e) => {
    const tile = e.target.closest('.tile');
    if (tile) {
      const s = byId[tile.dataset.id];
      const list = listOf(s.cat);
      openViewer(list, list.indexOf(s), tile);
      return;
    }
    const more = e.target.closest('.more-btn');
    if (more) { setTab(more.dataset.tab); return; }
    if (e.target.closest('.order-pill')) {
      oldestFirst = !oldestFirst;
      renderFeed();
      // keep the place for keyboard users only: after a tap the phone would draw a focus box around it
      const b = e.detail === 0 ? feed.querySelector('.order-pill') : null;
      if (b) b.focus({ preventScroll: true });
    }
  });

  // Touch and mouse: tap left/right, hold to pause, swipe sideways for another day, drag down to close.
  let ptr = null;
  function onMove(e) {
    if (!ptr || e.pointerId !== ptr.id) return;
    const dx = e.clientX - ptr.x;
    const dy = e.clientY - ptr.y;
    if (!ptr.drag && dy > 12 && Math.abs(dy) > Math.abs(dx)) { ptr.drag = true; vCard.classList.add('is-drag'); }
    if (ptr.drag) {
      const d = Math.max(0, dy);
      vCard.style.transform = 'translateY(' + d + 'px) scale(' + (1 - Math.min(d, 400) / 2600) + ')';
      viewer.style.setProperty('--va', String(Math.max(0.35, 1 - d / 500)));
    }
  }
  function onEnd(e) {
    if (!ptr || e.pointerId !== ptr.id) return;
    const p = ptr;
    ptr = null;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    const dt = performance.now() - p.t;
    paused = false;
    vCard.classList.remove('is-drag');
    if (e.type === 'pointercancel') { vCard.style.transform = ''; viewer.style.removeProperty('--va'); return; }
    if (p.drag && dy > 90) { closeViewer(); return; }
    vCard.style.transform = '';
    viewer.style.removeProperty('--va');
    if (p.drag) return;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { jump(dx < 0 ? 1 : -1); return; }
    if (dt > 350 || Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const r = vCard.getBoundingClientRect();
    step((e.clientX - r.left) / r.width < 0.32 ? -1 : 1);
  }
  vCard.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || ptr || e.target.closest('[data-notap]')) return;
    ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), drag: false };
    paused = true;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  });
  $('vPrev').addEventListener('click', (e) => { if (e.detail === 0) step(-1); });
  $('vNext').addEventListener('click', (e) => { if (e.detail === 0) step(1); });
  vClose.addEventListener('click', closeViewer);
  // The product link opens in this same tab (no empty new tab is left behind). If the browser has to
  // load this page afresh on the way back, the story that was open is shown again.
  window.addEventListener('pageshow', (e) => { if (e.persisted) { try { sessionStorage.removeItem('honey-view'); } catch (err) { /* storage blocked */ } } });
  vCta.addEventListener('click', () => { try { if (seq[pos]) sessionStorage.setItem('honey-view', seq[pos].id); } catch (err) { /* storage blocked */ }
    track('click', seq[pos] && seq[pos].id); paused = true; setTimeout(() => { paused = false; }, 1500); });
  document.addEventListener('keydown', (e) => {
    if (viewer.hidden) return;
    if (e.key === 'Escape') closeViewer();
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
  });

  // ---- start, then refresh quietly every minute ----
  function openFromHash() {
    const m = location.hash.match(/^#s-([a-z0-9]+)$/);
    let back = null;
    try { back = sessionStorage.getItem('honey-view'); sessionStorage.removeItem('honey-view'); } catch (e) { /* storage blocked */ }
    const s = (m && byId[m[1]]) || (back && byId[back]);
    if (!s) return;
    const list = listOf(s.cat);
    openViewer(list, list.indexOf(s), null);
  }
  async function refresh(first) {
    try {
      await load();
    } catch (e) {
      if (first) feed.innerHTML = '<p class="empty gut">스토리를 불러오지 못했어요. 잠시 후 새로고침해 주세요.</p>';
      return;
    }
    updateHeader();
    if (viewer.hidden || first) {
      renderTabs();
      renderFeed();
    }
    if (first) openFromHash();
  }
  refresh(true);
  track('visit');
  setInterval(() => { if (!document.hidden) refresh(false); }, 60 * 1000);
})();
