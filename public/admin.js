(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const CATS = [['top', '상의'], ['bottom', '하의'], ['outer', '아우터'], ['shoes', '신발'], ['acc', 'ACC'], ['etc', '기타']];
  const LABEL = {};
  CATS.forEach((c) => { LABEL[c[0]] = c[1]; });
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const KEY = 'honey-admin-token';

  let token = '';
  try { token = localStorage.getItem(KEY) || ''; } catch (e) { /* storage blocked */ }
  let stories = [];
  // the photos last uploaded together, slot by slot in picked order (see /api/admin/batch)
  let batch = null;
  // story id -> how many stories share its product link (only when two or more do)
  let dupSize = {};
  // set while photos are being sent: { at, total }
  let uploading = null;
  // the link text last saved in order, so its count is not compared again with what is left
  let savedText = '';
  let savedCount = 0;
  // the list opens on every story; the other tabs narrow it down
  let filter = 'all';
  // category and order for the list; upload order (oldest first) is the default, as link pairing needs it
  let catFilter = 'all';
  // 'old' = upload order, 'new' = newest first, 'price' = cheapest first
  let sortMode = 'old';
  // The price to sort by, read from the text on the story ("35% 199,800원", "65,340원 할인 128,690원"):
  // amounts called a discount ("…원 할인") are left out, and the lowest amount left is the price to pay.
  function priceOf(s) {
    const t = (s.priceText || '').replace(/\d[\d,]*\s*원\s*할인/g, ' ');
    const nums = (t.match(/\d[\d,]*(?=\s*원)/g) || []).map((x) => Number(x.replace(/,/g, ''))).filter((n) => n >= 1000);
    return nums.length ? Math.min.apply(null, nums) : Infinity;
  }
  // story id -> the last Musinsa price check (see /api/admin/musinsa)
  let checks = {};
  let checking = '';
  const won = (n) => (n == null ? '-' : Number(n).toLocaleString('ko-KR') + '원');
  const changed = (s) => { const c = checks[s.id]; return Boolean(c && s.link && (c.verdict === 'up' || c.verdict === 'down' || c.verdict === 'soldout')); };
  function ago(iso) {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return '방금';
    if (m < 60) return m + '분 전';
    if (m < 1440) return Math.round(m / 60) + '시간 전';
    return Math.round(m / 1440) + '일 전';
  }
  function priceTag(s) {
    const c = checks[s.id];
    if (!c || !s.link) return '';
    if (c.verdict === 'soldout') return '<i class="t-bad">무신사 품절</i>';
    if (c.verdict === 'up') return '<i class="t-up">▲ ' + Math.abs(c.diff).toLocaleString('ko-KR') + '</i>';
    if (c.verdict === 'down') return '<i class="t-down">▼ ' + Math.abs(c.diff).toLocaleString('ko-KR') + '</i>';
    return '';
  }
  // The comparison inside a story's page. The same price is one line; a changed price leads with how much
  // it changed, then the story's price beside the price now, and the coupon that price uses.
  function cmpHTML(s) {
    const c = checks[s.id];
    // No "check now" button here: a check asked from this page goes out from the site's server, and Musinsa
    // turns the server away. This box only shows the last result that was saved.
    const btn = '';
    const line = (cls, mark, title, sub) => '<div class="cmp cmp-line ' + cls + '"><span class="cmp-dot">' + mark + '</span><div class="cmp-g"><b>' + title + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</div>' + btn + '</div>';
    const h = '<h3>무신사 가격 비교</h3>';
    if (!s.link) return h + '<div class="cmp cmp-line"><div class="cmp-g"><span>상품링크를 넣으면 무신사 가격과 비교할 수 있어요.</span></div></div>';
    if (!c) return h + line('', '?', '아직 확인한 결과가 없어요', '');
    const at = ago(c.checkedAt);
    if (c.verdict === 'error') return h + line('', '!', '확인하지 못했어요', esc(c.error || '') + ' · ' + at);
    const rate = (c.finalRate ? c.finalRate + '% ' : '');
    const sale = c.timeSale ? ' · 타임세일 중' : '';
    // the coupon the price uses (personal coupons were left out when it was read)
    const cp = (c.coupons || []).find((k) => k.amount > 0 && !/^(제외|장바구니)/.test(k.name));
    const cpName = cp ? cp.name : c.couponAmount ? '상품 쿠폰' : '';
    if (c.verdict === 'same') return h + line('', '✓', '스토리와 같아요', rate + won(c.finalPrice) + (cpName ? ' · ' + esc(cpName) : '') + sale + ' · ' + at);
    if (c.verdict === 'unknown') return h + line('', '?', '무신사 현재가 ' + rate + won(c.finalPrice), '스토리에서 가격을 읽지 못해 비교는 못 했어요' + sale + ' · ' + at);
    const hasPrice = /\d[\d,]*\s*원(?!\s*할인)/.test((s.priceText || '').replace(/\d[\d,]*\s*원\s*할인/g, ''));
    const amt = c.diff == null ? '' : Math.abs(c.diff).toLocaleString('ko-KR') + '원 ';
    const v = c.verdict === 'soldout' ? ['is-up', '!', '무신사에서 품절이에요']
      : c.verdict === 'up' ? ['is-up', '▲', amt + (hasPrice ? '비싸졌어요' : '덜 할인돼요')]
      : ['is-down', '▼', amt + (hasPrice ? '싸졌어요' : '더 할인돼요')];
    const sp = priceOf(s);
    const sr = ((s.priceText || '').match(/(\d{1,2})\s*%/) || [])[1];
    return h + '<div class="cmp ' + v[0] + '">' +
      '<div class="cmp-head"><span class="cmp-dot">' + v[1] + '</span><b class="cmp-g">' + v[2] + '</b>' + btn + '</div>' +
      '<div class="cmp-pair"><div><small>스토리</small><strong>' + (sp === Infinity ? esc(s.priceText || '가격 없음') : won(sp)) + '</strong>' + (sr && sp !== Infinity ? '<em>' + sr + '%</em>' : '') + '</div>' +
      '<span class="cmp-arrow">→</span>' +
      '<div class="cmp-now"><small>무신사 현재가</small><strong>' + won(c.finalPrice) + '</strong>' + (c.finalRate ? '<em>' + c.finalRate + '%</em>' : '') + '</div></div>' +
      '<p class="cmp-why"><span>적용된 쿠폰</span> ' + (c.couponAmount ? '<b>' + esc(cpName) + '</b> −' + won(c.couponAmount) : '<b>없음</b>') + '</p>' +
      (c.timeSale ? '<div class="cmp-chips"><i>타임세일 중</i></div>' : '') +
      '<span class="hint">' + at + ' 확인 · ' + (c.source === 'member' ? '회원 로그인 기준' : '로그인 없이 확인') + '</span>' +
      '<details class="cmp-more"><summary>자세히</summary><dl class="cmp-t">' +
      '<dt>정가</dt><dd>' + won(c.normalPrice) + '</dd>' +
      '<dt>할인가</dt><dd>' + (c.saleRate ? c.saleRate + '% ' : '') + won(c.salePrice) + '</dd>' +
      '<dt>적용된 쿠폰</dt><dd>' + (c.couponAmount ? esc(cpName) + ' −' + won(c.couponAmount) : '없음') + '</dd>' +
      (c.name ? '<dt>무신사 상품명</dt><dd>' + esc(c.name) + '</dd>' : '') +
      '</dl></details></div>';
  }
  async function loadChecks() {
    try { checks = (await api('/api/admin/musinsa')).checks || {}; } catch (e) { checks = {}; }
  }
  async function runCheck(ids) {
    if (checking) return;
    checking = ids ? ids[0] : 'all';
    render(); drawCheckBtn();
    try {
      // One product at a time with a few seconds between, like a person looking them up. Products checked
      // in the last 10 minutes are skipped, and the run stops the moment Musinsa turns a request away.
      const fresh = (id) => { const c = checks[id]; return c && !c.error && Date.now() - Date.parse(c.checkedAt) < 10 * 60 * 1000; };
      const list = ids || stories.filter((s) => s.link && !s.hidden && !fresh(s.id)).map((s) => s.id);
      let failed = 0;
      let blocked = false;
      for (let i = 0; i < list.length && !blocked; i += 1) {
        if (i) await new Promise((ok) => setTimeout(ok, 3000 + Math.random() * 3000));
        const r = await api('/api/admin/musinsa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [list[i]] }) });
        checks = r.checks || checks;
        failed += r.failed || 0;
        blocked = Boolean(r.blocked);
        if (!ids) { $('musinsaBtn').querySelector('b').textContent = '확인 중… ' + (i + 1) + '/' + list.length; render(); }
      }
      if (blocked) { checking = ''; render(); drawCheckBtn(); say('무신사가 접속을 막아서 멈췄어요. 30분쯤 뒤에 다시 눌러주세요.'); return; }
      checking = '';
      render();
      if (!ids) say(list.length + '개 확인했어요. 가격 변동 ' + stories.filter(changed).length + '개' + (failed ? ', 실패 ' + failed + '개' : ''));
    } catch (err) {
      checking = '';
      render();
      say(err.message);
    }
    drawCheckBtn();
  }
  function drawCheckBtn() {
    // No button: the app's server is turned away by Musinsa, so prices are read elsewhere and saved here.
    const times = Object.keys(checks).filter((k) => !checks[k].error).map((k) => Date.parse(checks[k].checkedAt)).filter(Boolean);
    $('musinsaAt').textContent = times.length ? '무신사 가격 마지막 확인 ' + ago(new Date(Math.max.apply(null, times)).toISOString()) : '';
  }
  let armedDelete = null;
  let selecting = false;
  const sel = new Set();
  let armedBulk = false;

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

  // light / dark switch, shared with the site (the same choice is remembered for both)
  (function () {
    const btn = $('themeBtn');
    const isDark = () => {
      const t = document.documentElement.getAttribute('data-theme');
      if (t) return t === 'dark';
      return !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
    };
    const draw = () => {
      btn.classList.toggle('is-dark', isDark());
      btn.setAttribute('aria-label', isDark() ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기');
    };
    draw();
    btn.addEventListener('click', () => {
      const next = isDark() ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('honey-theme', next); } catch (e) { /* storage blocked */ }
      draw();
    });
  })();

  const toast = $('toast');
  let toastTimer = 0;
  function say(msg) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
  }

  async function api(path, opts) {
    const o = opts || {};
    const headers = Object.assign({ Authorization: 'Bearer ' + encodeURIComponent(token) }, o.headers || {});
    const res = await fetch(path, Object.assign({}, o, { headers: headers }));
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) throw new Error((data && data.error) || '요청이 실패했어요 (' + res.status + ')');
    return data;
  }

  function when(iso) {
    const d = new Date(iso);
    return d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  // Stories that carry the same product link are the same item posted more than once.
  // dupGroups(): link -> the stories that share it (only links used by two or more), in upload order.
  const linkKey = (s) => (s.link || '').trim().replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
  function dupGroups() {
    const by = {};
    stories.forEach((s) => { const k = linkKey(s); if (k) (by[k] = by[k] || []).push(s); });
    Object.keys(by).forEach((k) => { if (by[k].length < 2) delete by[k]; });
    return by;
  }
  function byStatus() {
    if (filter === 'dup') {
      // same-link stories side by side, the sets in the order their first story was uploaded
      const g = dupGroups();
      return Object.keys(g).sort((a, b) => stories.indexOf(g[a][0]) - stories.indexOf(g[b][0])).reduce((out, k) => out.concat(g[k]), []);
    }
    if (filter === 'check') return stories.filter((s) => !s.hidden && (!s.sure || s.status === 'failed'));
    if (filter === 'nolink') return stories.filter((s) => !s.hidden && !s.link && s.status !== 'pending');
    if (filter === 'hidden') return stories.filter((s) => s.hidden);
    if (filter === 'shown') return stories.filter((s) => !s.hidden);
    if (filter === 'badlink') return stories.filter(badLink);
    if (filter === 'price') return stories.filter(changed);
    if (filter === 'mark') return stories.filter((s) => s.markedAt).sort((a, b) => Date.parse(a.markedAt) - Date.parse(b.markedAt));
    if (filter === 'pin') return stories.filter((s) => s.pinnedAt).sort((a, b) => Date.parse(a.pinnedAt) - Date.parse(b.pinnedAt));
    return stories;
  }
  function visible() {
    const l = byStatus().filter((s) => catFilter === 'all' || s.category === catFilter);
    if (sortMode === 'new') return l.slice().reverse();
    // cheapest first; stories with no readable price go last, in their usual order
    if (sortMode === 'price') return l.map((s, i) => [priceOf(s), i, s]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    return l;
  }
  function drawCats() {
    const base = byStatus();
    $('catRow').innerHTML = [['all', '전체']].concat(CATS).map((c) => {
      const n = c[0] === 'all' ? base.length : base.filter((s) => s.category === c[0]).length;
      return '<button type="button" class="pill chip" data-cf="' + c[0] + '" aria-pressed="' + (catFilter === c[0]) + '"><span>' + c[1] + '<small>' + n + '</small></span></button>';
    }).join('');
    $('admOrderLabel').textContent = sortMode === 'new' ? '최신순' : sortMode === 'price' ? '가격 낮은 순' : '올린 순서';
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
  // the same stickers the site draws, small, on the admin thumbnail
  function thumbMarks(s) {
    let h = '';
    if (s.saleState === 'soldout' || s.saleState === 'expired') {
      const sold = s.saleState === 'soldout';
      h += '<div class="mk-over ' + (sold ? 'is-sold' : 'is-exp') + '"><div class="mk-stamp"><b>' + (sold ? '품절' : '기간만료') + '</b></div></div>';
    }
    if (s.timeSale) h += '<div class="mk-sale"><b>타임세일</b></div>';
    const end = s.hideAt ? endLabel(s.hideAt) : '';
    if (end) h += '<div class="mk-end' + (s.timeSale ? ' is-2nd' : '') + '"><b>' + end + ' 마감</b></div>';
    return h;
  }

  function render() {
    $('cntCheck').textContent = stories.filter((s) => !s.hidden && (!s.sure || s.status === 'failed')).length;
    $('cntNolink').textContent = stories.filter((s) => !s.hidden && !s.link && s.status !== 'pending').length;
    $('cntAll').textContent = stories.length;
    $('cntHidden').textContent = stories.filter((s) => s.hidden).length;
    $('cntShown').textContent = stories.filter((s) => !s.hidden).length;
    $('cntBad').textContent = stories.filter(badLink).length;
    $('badTab').hidden = !stories.some(badLink) && filter !== 'badlink';
    const dups = dupGroups();
    dupSize = {};
    let nDup = 0;
    Object.keys(dups).forEach((k, i) => { dups[k].forEach((s) => { dupSize[s.id] = dups[k].length; nDup += 1; }); });
    $('cntDup').textContent = nDup;
    $('cntMark').textContent = stories.filter((s) => s.markedAt).length;
    $('cntPrice').textContent = stories.filter(changed).length;
    $('cntPin').textContent = stories.filter((s) => s.pinnedAt).length;
    document.querySelectorAll('[data-f]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === filter)));
    drawCats();
    drawSelBar();
    if (typeof drawLinkCount === 'function') drawLinkCount();
    const rows = visible();
    $('list').classList.toggle('is-selecting', selecting);
    if (!rows.length) {
      $('list').innerHTML = '<p class="empty">' + (catFilter !== 'all' && byStatus().length ? (CATS.find((c) => c[0] === catFilter) || ['', ''])[1] + '에 해당하는 스토리가 없어요. 위에서 \'전체\'를 눌러 보세요.' : '여기에 해당하는 스토리가 없어요.') + '</p>';
      return;
    }
    $('list').innerHTML = rows.map(tileHTML).join('');
    drawEdit();
  }

  // The list looks like the site: a grid of story pictures with their stickers. Small tags say what
  // still needs doing. Tapping a picture opens it with the form that manages it.
  function tileHTML(s) {
    let tags = '';
    if (dupSize[s.id]) tags += '<i class="t-dup">중복 ' + dupSize[s.id] + '개</i>';
    if (s.pinnedAt) tags += '<i class="t-pin">★</i>';
    if (s.hidden) tags += '<i class="t-dim">숨김</i>';
    if (s.status === 'pending') tags += '<i>분류 중</i>';
    else if (s.status === 'failed') tags += '<i class="t-warn">분류 실패</i>';
    else if (!s.sure) tags += '<i class="t-warn">확인 필요</i>';
    if (!s.link && s.status !== 'pending') tags += '<i class="t-bad">링크 없음</i>';
    if (badLink(s)) tags += '<i class="t-bad">잘못된 링크</i>';
    tags += priceTag(s);
    const on = sel.has(s.id);
    return '<button type="button" class="a-tile' + (s.hidden ? ' is-hidden' : '') + (on ? ' is-sel' : '') + '" data-id="' + esc(s.id) + '"' + (selecting ? ' aria-pressed="' + on + '"' : '') +
      ' aria-label="' + esc((s.itemName || '이름 없음') + (selecting ? ' 선택' : ' 관리하기')) + '">' +
      '<div class="card"><img src="' + esc(s.imageUrl) + '" alt="" loading="lazy" decoding="async">' + thumbMarks(s) +
      (s.markedAt ? '<span class="a-check">☑ 체크</span>' : '') +
      (tags ? '<span class="a-tags">' + tags + '</span>' : '') + (selecting ? '<span class="a-chk" aria-hidden="true">' + (on ? '✓' : '') + '</span>' : '') + '</div>' +
      // while sorting by price, the price read from the story leads the name so the order can be checked
      '<span class="a-name">' + (sortMode === 'price' ? '<b>' + (priceOf(s) === Infinity ? '가격 모름' : priceOf(s).toLocaleString('ko-KR') + '원') + '</b> ' : '') + esc(s.itemName || '이름 없음') + '</span></button>';
  }

  function formHTML(s) {
    let badge = '<span class="badge">' + (s.checked ? '확인함' : '자동') + '</span>';
    if (s.status === 'pending') badge = '<span class="badge">분류 중</span>';
    else if (s.status === 'failed') badge = '<span class="badge warn">분류 실패</span>';
    else if (!s.sure) badge = '<span class="badge warn">확인 필요</span>';
    const note = !s.sure || s.status === 'failed' ? (s.reason || '') + (s.altCategory ? ' (' + LABEL[s.altCategory] + '일 수도 있어요)' : '') : '';
    return '<div class="reg-row' + (s.hidden ? ' is-hidden' : '') + '" data-id="' + esc(s.id) + '">' +
      '<div class="edit-pic"><a class="card" href="' + esc(s.imageUrl) + '" target="_blank" rel="noopener" aria-label="사진 크게 보기"><img src="' + esc(s.imageUrl) + '" alt="스토리 이미지">' + thumbMarks(s) + '</a></div>' +
      '<div class="reg-b"><div class="row edit-top">' +
      '<button type="button" class="pill" data-act="photo"><span>사진 수정</span></button>' +
      '<button type="button" class="pill" data-act="save"><span>' + (savePack && savePack.key === s.id ? '준비됐어요. 한 번 더 누르면 저장' : '원본 사진 저장') + '</span></button>' +
      '<button type="button" class="pill" data-act="hide"><span>' + (s.hidden ? '다시 보이기' : '숨기기') + '</span></button>' +
      '</div>' +
      '<div class="reg-n"><b>' + esc(s.itemName || '이름 없음') + '</b>' + badge + '</div>' +
      '<span class="reg-m">' + when(s.takenAt) + (s.priceText ? ' · ' + esc(s.priceText) : '') + '</span>' +
      (lastPer ? '<span class="reg-stat">30일 조회 ' + ((lastPer[s.id] || {}).views || 0) + ' · 클릭 ' + ((lastPer[s.id] || {}).clicks || 0) + '</span>' : '') +
      (note ? '<span class="rule">' + esc(note) + '</span>' : '') +
      (badLink(s) ? '<span class="rule bad-link">큐레이터 링크가 아니라서 수익이 안 생겨요. 아래 링크를 큐레이터 링크로 바꿔주세요.</span>' : '') +
      cmpHTML(s) +
      '<h3>카테고리</h3><div class="reg-c" role="group" aria-label="카테고리">' +
      CATS.map((c) => '<button type="button" data-cat="' + c[0] + '" aria-pressed="' + (s.category === c[0]) + '"><span>' + c[1] + '</span></button>').join('') +
      '</div>' +
      '<h3>표시</h3><div class="reg-mk" role="group" aria-label="사진 위 표시">' +
      '<button type="button" class="mk-btn" data-mk="pin" aria-pressed="' + Boolean(s.pinnedAt) + '"><span>★ 대표 ' + stories.filter((x) => x.pinnedAt && x.category === s.category).length + '/9</span></button>' +
      '<button type="button" class="mk-btn" data-mk="sale" aria-pressed="' + Boolean(s.timeSale) + '"><span>타임세일</span></button>' +
      '<button type="button" class="mk-btn" data-mk="soldout" aria-pressed="' + (s.saleState === 'soldout') + '"><span>품절</span></button>' +
      '<button type="button" class="mk-btn" data-mk="expired" aria-pressed="' + (s.saleState === 'expired') + '"><span>기간만료</span></button>' +
      '<button type="button" class="mk-btn" data-mk="mark" aria-pressed="' + Boolean(s.markedAt) + '"><span>☑ 체크</span></button>' +
      '</div>' +
      '<h3>타이머</h3><div class="reg-timer"><select id="editTimer" data-timer aria-label="타이머: 이 시각에 자동으로 숨기기">' +
      (function () {
        const cur = s.hideAt ? endLabel(s.hideAt) : '';
        const opts = [['', '타이머 없음'], ['0', '오늘 자정'], ['1', '내일 자정'], ['2', '모레 자정']];
        let h = opts.map((o) => '<option value="' + o[0] + '"' + ((o[1] === cur) || (!cur && !o[0]) ? ' selected' : '') + '>' + o[1] + '</option>').join('');
        if (cur && !opts.some((o) => o[1] === cur)) h += '<option value="keep" selected>' + cur + '</option>';
        return h;
      })() +
      '</select><span class="reg-m">' + (s.hideAt && endLabel(s.hideAt) ? endLabel(s.hideAt) + '에 자동으로 숨겨져요' : '정한 시각에 사이트에서 자동으로 숨겨져요') + '</span></div>' +
      '<h3>상품링크</h3><div class="reg-l"><div class="link-w"><input type="url" id="editLink" data-link value="' + esc(s.link || '') + '" placeholder="상품링크 붙여넣기 (자동 저장)" aria-label="상품링크" enterkeyhint="done">' +
      '<button type="button" class="link-x" data-clear aria-label="링크 지우기"' + (s.link ? '' : ' hidden') + '><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="M6 6l12 12"></path></svg></button></div>' +
      '<button type="button" class="pill go-link" data-copy' + (s.link ? '' : ' hidden') + '><span>복사</span></button>' +
      '<a class="pill solid go-link" data-go href="' + esc(s.link || '#') + '" rel="noopener"' + (s.link ? '' : ' hidden') + '><span>이동</span></a>' +
      '</div>' +
      fixHTML(s) +
      '<div class="row edit-acts">' +
      '<button type="button" class="pill danger" data-act="delete"><span>' + (armedDelete === s.id ? '한 번 더 누르면 삭제' : '삭제') + '</span></button>' +
      '</div></div></div>';
  }

  // ---- when links have slipped: move them along by one from this story on ----
  // The run starts at this story and covers what was uploaded with it: the rest of its upload set, or
  // the stories that followed within a few minutes of each other.
  let armedFix = '';
  let lastFix = null;
  function fixRun(s) {
    if (batch && batch.slots.indexOf(s.id) >= 0) {
      const byId = {};
      stories.forEach((x) => { byId[x.id] = x; });
      const seen = {};
      const run = batch.slots.slice(batch.slots.indexOf(s.id)).map((id) => id && byId[id]).filter((x) => x && !seen[x.id] && (seen[x.id] = true));
      if (run.length) return run;
    }
    const i = stories.indexOf(s);
    const run = [s];
    for (let k = i + 1; k < stories.length; k += 1) {
      if (Date.parse(stories[k].createdAt) - Date.parse(stories[k - 1].createdAt) > 15 * 60 * 1000) break;
      run.push(stories[k]);
    }
    return run;
  }
  function fixHTML(s) {
    const n = fixRun(s).length;
    const btn = (k, label) => '<button type="button" class="pill' + (armedFix === k + s.id ? ' solid' : '') + '" data-fix="' + k + '"' + (n < 2 ? ' disabled' : '') + '><span>' + (armedFix === k + s.id ? '한 번 더 누르면 ' + n + '개에 적용' : label) + '</span></button>';
    return '<details class="fix"' + (armedFix.slice(4) === s.id || lastFix ? ' open' : '') + '><summary>링크가 밀렸을 때 한 번에 고치기</summary>' +
      '<p class="hint">이 상품부터 같이 올린 마지막 상품까지 ' + n + '개의 링크를 한 칸씩 옮겨요.</p>' +
      '<div class="row">' + btn('pull', '한 칸씩 당기기') + '<span class="hint">다음 상품의 링크가 이 상품으로 와요</span></div>' +
      '<div class="row">' + btn('push', '한 칸씩 밀기') + '<span class="hint">이 상품의 링크가 다음 상품으로 가요</span></div>' +
      '<div class="row">' + btn('swap', '다음 상품과 맞바꾸기') + '<span class="hint">두 상품의 링크만 서로 바꿔요</span></div>' +
      (lastFix ? '<div class="row"><button type="button" class="pill" data-fix="undo"><span>방금 옮긴 ' + lastFix.length + '개 되돌리기</span></button></div>' : '') +
      '</details>';
  }
  async function applyFix(s, kind) {
    if (kind === 'undo') {
      if (!lastFix) return;
      await saveLinks(lastFix);
      lastFix = null;
      armedFix = '';
      await reload();
      say('되돌렸어요');
      return;
    }
    if (armedFix !== kind + s.id) { armedFix = kind + s.id; drawEdit(); return; }
    armedFix = '';
    const run = kind === 'swap' ? fixRun(s).slice(0, 2) : fixRun(s);
    const old = run.map((x) => x.link || null);
    const next = kind === 'pull' ? old.slice(1).concat([null]) : kind === 'push' ? [null].concat(old.slice(0, -1)) : [old[1], old[0]];
    const pairs = [];
    const before = [];
    run.forEach((x, i) => {
      if (next[i] === old[i]) return;
      pairs.push({ id: x.id, link: next[i] });
      before.push({ id: x.id, link: old[i] });
    });
    if (!pairs.length) { drawEdit(); say('바뀔 링크가 없어요'); return; }
    await saveLinks(pairs);
    lastFix = before;
    await reload();
    say(kind === 'swap' ? '두 상품의 링크를 맞바꿨어요' : pairs.length + '개의 링크를 한 칸씩 ' + (kind === 'pull' ? '당겼어요' : '밀었어요'));
  }

  // ---- the story being managed ----
  let editId = null;
  let editSeq = [];
  let editFrom = null;
  function drawEdit() {
    if (!editId) return;
    const s = stories.find((x) => x.id === editId);
    if (!s) { closeEdit(); return; }
    const i = editSeq.indexOf(editId);
    $('editAt').textContent = i >= 0 ? (i + 1) + ' / ' + editSeq.length : '';
    $('editPrev').disabled = i <= 0;
    $('editNext').disabled = i < 0 || i >= editSeq.length - 1;
    const body = $('editBody');
    const top = body.scrollTop;
    body.innerHTML = formHTML(s);
    body.scrollTop = top;
  }
  function openEdit(id, from) {
    editId = id;
    editSeq = visible().map((s) => s.id);
    editFrom = from || null;
    armedDelete = null;
    $('edit').hidden = false;
    document.documentElement.style.overflow = 'hidden';
    drawEdit();
    $('editBody').scrollTop = 0;
    $('edit').focus({ preventScroll: true });
  }
  function closeEdit() {
    if ($('edit').hidden) return;
    const id = editId;
    editId = null;
    armedDelete = null;
    armedFix = '';
    lastFix = null;
    $('edit').hidden = true;
    document.documentElement.style.overflow = '';
    const back = (id && $('list').querySelector('.a-tile[data-id="' + id + '"]')) || editFrom;
    if (back && back.focus) back.focus({ preventScroll: true });
  }
  function stepEdit(d) {
    const i = editSeq.indexOf(editId) + d;
    if (i < 0 || i >= editSeq.length) return;
    editId = editSeq[i];
    armedDelete = null;
    armedFix = '';
    drawEdit();
    $('editBody').scrollTop = 0;
  }
  // swipe sideways over the form to go to the next or previous story (up-down still scrolls)
  let editSwipe = null;
  $('editBody').addEventListener('touchstart', (e) => {
    editSwipe = e.touches.length === 1 && !e.target.closest('input, select, textarea') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  $('editBody').addEventListener('touchend', (e) => {
    if (!editSwipe) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - editSwipe.x;
    const dy = t.clientY - editSwipe.y;
    editSwipe = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) stepEdit(dx < 0 ? 1 : -1);
  });
  $('editBody').addEventListener('touchcancel', () => { editSwipe = null; });
  // The product link opens in this same tab, so coming back lands on this story again instead of an
  // empty new tab. The story is remembered in case the browser has to load the page afresh.
  $('edit').addEventListener('click', (e) => {
    if (!e.target.closest('a[data-go]') || !editId) return;
    try { sessionStorage.setItem('honey-edit', editId); } catch (err) { /* storage blocked */ }
  });
  window.addEventListener('pageshow', (e) => { if (!e.persisted) return; try { sessionStorage.removeItem('honey-edit'); } catch (e) { /* storage blocked */ } });
  // On a phone the picture sits in the middle with empty space on both sides: a tap on the left space
  // goes to the previous story, on the right space to the next one. Nothing is drawn there.
  $('editBody').addEventListener('click', (e) => {
    const pic = $('editBody').querySelector('.edit-pic');
    const row = $('editBody').querySelector('.reg-row');
    if (!pic || !row || getComputedStyle(row).flexDirection !== 'column') return;
    if (e.target.closest('a, button, input, select, textarea, summary, label')) return;
    const r = pic.getBoundingClientRect();
    if (e.clientY < r.top || e.clientY > r.bottom) return;
    if (e.clientX < r.left) stepEdit(-1);
    else if (e.clientX > r.right) stepEdit(1);
  });
  $('editPrev').addEventListener('click', () => stepEdit(-1));
  $('editNext').addEventListener('click', () => stepEdit(1));
  $('editClose').addEventListener('click', closeEdit);
  $('editDim').addEventListener('click', closeEdit);
  document.addEventListener('keydown', (e) => {
    if ($('edit').hidden) return;
    if (e.key === 'Escape') { closeEdit(); return; }
    if (e.target.closest && e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowLeft') stepEdit(-1);
    else if (e.key === 'ArrowRight') stepEdit(1);
  });
  $('list').addEventListener('click', (e) => {
    const t = e.target.closest('.a-tile');
    if (!t) return;
    const id = t.dataset.id;
    if (listDragEnded) { listDragEnded = false; return; }
    if (!selecting) { openEdit(id, t); return; }
    if (sel.has(id)) sel.delete(id); else sel.add(id);
    armedBulk = false;
    const on = sel.has(id);
    t.classList.toggle('is-sel', on);
    t.setAttribute('aria-pressed', String(on));
    t.querySelector('.a-chk').textContent = on ? '✓' : '';
    drawSelBar();
  });

  function drawSelBar() {
    // only stories in the current tab can stay selected
    const ids = new Set(visible().map((s) => s.id));
    sel.forEach((id) => { if (!ids.has(id)) sel.delete(id); });
    $('selToggle').querySelector('span').textContent = selecting ? '선택 해제' : '선택';
    $('selTools').hidden = !selecting;
    $('selAll').querySelector('span').textContent = sel.size && sel.size === ids.size ? '전체 선택 풀기' : '전체 선택 (' + ids.size + ')';
    drawDays();
    $('selTimer').disabled = !sel.size;
    $('selActLabel').textContent = sel.size ? '선택한 ' + sel.size + '개' : '선택한 상품';
    $('selActBox').classList.toggle('is-off', !sel.size);
    if (!sel.size) $('selActBox').open = false;
    // each button counts what it would change: shown stories to hide, hidden ones to show
    const pickedNow = stories.filter((s) => sel.has(s.id));
    // what the selection is made of; a kind that is only part of it can be tapped to keep just that kind
    const kinds = [
      ['shown', '보이는 것', pickedNow.filter((s) => !s.hidden).length],
      ['hidden', '숨김', pickedNow.filter((s) => s.hidden).length],
      ['marked', '체크', pickedNow.filter((s) => s.markedAt).length],
      ['timer', '타이머', pickedNow.filter((s) => s.hideAt).length],
      ['pinned', '대표', pickedNow.filter((s) => s.pinnedAt).length],
    ].filter((k) => k[2] > 0);
    $('selKinds').innerHTML = pickedNow.length ? '<span>' + (kinds.some((k) => k[2] < pickedNow.length) ? '누르면 그것만 선택으로 남겨요' : '선택한 상품') + '</span>' +
      kinds.map((k) => '<button type="button" class="dd-kind" data-kind="' + k[0] + '"' + (k[2] === pickedNow.length ? ' disabled' : '') + '>' + k[1] + '<b>' + k[2] + '</b></button>').join('') : '';
    const nHide = pickedNow.filter((s) => !s.hidden).length;
    const nShow = pickedNow.length - nHide;
    $('selHide').disabled = !nHide;
    $('selHide').querySelector('span').textContent = '숨기기 (' + nHide + ')';
    $('selShow').disabled = !nShow;
    $('selShow').querySelector('span').textContent = '다시 보이기 (' + nShow + ')';
    const nMark = pickedNow.filter((s) => !s.markedAt).length;
    const nUnmark = pickedNow.length - nMark;
    $('selMark').disabled = !nMark;
    $('selMark').querySelector('span').textContent = '체크 (' + nMark + ')';
    $('selUnmark').disabled = !nUnmark;
    $('selUnmark').querySelector('span').textContent = '체크 풀기 (' + nUnmark + ')';
    $('selSave').disabled = !sel.size;
    $('selSave').querySelector('span').textContent = savePack && savePack.key === 'sel:' + pickedNow.map((s) => s.id).join(',') ? '준비됐어요. 한 번 더 누르면 저장' : '사진 저장 (' + sel.size + ')';
    $('selDelete').disabled = !sel.size;
    $('selDelete').querySelector('span').textContent = armedBulk ? '한 번 더 누르면 ' + sel.size + '개 삭제' : '삭제 (' + sel.size + ')';
  }
  // In select mode, dragging across the pictures selects them in a run, like the Photos app: start the
  // drag sideways, then move anywhere. Starting on an unselected picture selects what you pass over;
  // starting on a selected one clears it. A straight up-down swipe still scrolls the page.
  let listDrag = null;
  let listDragEnded = false;
  let listAuto = 0;
  function listTileAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const t = el && el.closest ? el.closest('.a-tile') : null;
    return t && $('list').contains(t) ? t : null;
  }
  // the drag covers every picture from where it began to where the finger is now, in reading order
  function listPaint(t) {
    if (!t || t === listDrag.last) return;
    listDrag.last = t;
    const tiles = Array.prototype.slice.call($('list').querySelectorAll('.a-tile'));
    const a = tiles.indexOf(listDrag.first);
    const b = tiles.indexOf(t);
    if (a < 0 || b < 0) return;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    tiles.forEach((el, i) => {
      const id = el.dataset.id;
      const inRun = i >= lo && i <= hi;
      const on = inRun ? listDrag.adding : listDrag.base.has(id);
      if (on === sel.has(id)) return;
      if (on) sel.add(id); else sel.delete(id);
      el.classList.toggle('is-sel', on);
      el.setAttribute('aria-pressed', String(on));
      const chk = el.querySelector('.a-chk');
      if (chk) chk.textContent = on ? '✓' : '';
    });
    armedBulk = false;
    drawSelBar();
  }
  // near the top or bottom of the screen the page keeps scrolling so a long run fits in one drag
  function listAutoScroll() {
    if (!listDrag || !listDrag.active) return;
    const edge = 90;
    let dy = 0;
    if (listDrag.y < edge) dy = -Math.ceil((edge - listDrag.y) / 4);
    else if (listDrag.y > window.innerHeight - edge) dy = Math.ceil((listDrag.y - (window.innerHeight - edge)) / 4);
    if (dy) {
      window.scrollBy(0, dy);
      listPaint(listTileAt(listDrag.x, listDrag.y));
    }
    listAuto = requestAnimationFrame(listAutoScroll);
  }
  function listDragStart(x, y) {
    const t = selecting ? listTileAt(x, y) : null;
    listDrag = t ? { x0: x, y0: y, x: x, y: y, first: t, active: false, adding: !sel.has(t.dataset.id), base: new Set(sel), last: null } : null;
  }
  function listDragMove(x, y) {
    if (!listDrag) return false;
    listDrag.x = x;
    listDrag.y = y;
    if (!listDrag.active) {
      const dx = Math.abs(x - listDrag.x0);
      const dy = Math.abs(y - listDrag.y0);
      if (dx < 10 && dy < 10) return false;
      if (dy >= dx) { listDrag = null; return false; }
      listDrag.active = true;
      listPaint(listDrag.first);
      listAuto = requestAnimationFrame(listAutoScroll);
    }
    listPaint(listTileAt(x, y));
    return true;
  }
  function listDragEnd() {
    if (listDrag && listDrag.active) listDragEnded = true;
    cancelAnimationFrame(listAuto);
    listDrag = null;
    setTimeout(() => { listDragEnded = false; }, 350);
  }
  $('list').addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { listDrag = null; return; }
    listDragStart(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  $('list').addEventListener('touchmove', (e) => {
    if (!listDrag) return;
    if (listDragMove(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault();
  }, { passive: false });
  $('list').addEventListener('touchend', listDragEnd);
  $('list').addEventListener('touchcancel', listDragEnd);
  // the same with a mouse on a computer
  $('list').addEventListener('mousedown', (e) => { if (e.button === 0) listDragStart(e.clientX, e.clientY); });
  window.addEventListener('mousemove', (e) => { if (listDrag && listDragMove(e.clientX, e.clientY)) e.preventDefault(); });
  window.addEventListener('mouseup', () => { if (listDrag) listDragEnd(); });

  $('selToggle').addEventListener('click', () => {
    selecting = !selecting;
    sel.clear();
    armedBulk = false;
    render();
  });
  // Pick by upload day: one chip per day (Korea time) that has stories in the list. A chip selects every
  // story uploaded that day; several days can be on at once. Tapping a chip that is on takes its day off.
  function dayOf(s) {
    const k = new Date(Date.parse(s.createdAt) + 9 * 3600 * 1000);
    return k.getUTCFullYear() + '-' + (k.getUTCMonth() + 1) + '-' + k.getUTCDate();
  }
  function drawDays() {
    if (!selecting) { $('selDays').innerHTML = ''; $('selDaysBox').open = false; return; }
    const days = [];
    const count = {};
    const on = {};
    visible().forEach((s) => {
      const d = dayOf(s);
      if (!count[d]) { count[d] = 0; on[d] = 0; days.push([d, Date.parse(s.createdAt)]); }
      count[d] += 1;
      if (sel.has(s.id)) on[d] += 1;
    });
    days.sort((x, y) => y[1] - x[1]);
    const week = ['일', '월', '화', '수', '목', '금', '토'];
    const picked = days.filter((x) => on[x[0]] === count[x[0]]).length;
    $('selDaysLabel').textContent = picked ? '올린 날짜 ' + picked + '개' : '올린 날짜';
    $('selDays').innerHTML = days.length ? days.map((x) => {
      const p = x[0].split('-');
      const wd = week[new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay()];
      const all = on[x[0]] === count[x[0]];
      return '<button type="button" class="dd-item" data-day="' + x[0] + '" aria-pressed="' + all + '"><i aria-hidden="true">' + (all ? '✓' : '') + '</i>' + p[1] + '/' + p[2] + ' ' + wd + '<small>' + count[x[0]] + '개</small></button>';
    }).join('') : '<p class="dd-empty">여기에는 상품이 없어요.</p>';
  }
  // the list closes when something outside it is tapped
  // (a tapped row that was redrawn is no longer in the page: that tap was inside)
  document.addEventListener('click', (e) => {
    if (!e.target.isConnected) return;
    ['selDaysBox', 'selActBox'].forEach((id) => { if ($(id).open && !e.target.closest('#' + id)) $(id).open = false; });
  });
  // only one of the two lists is open at a time
  ['selDaysBox', 'selActBox'].forEach((id) => $(id).addEventListener('toggle', () => {
    if ($(id).open) $(id === 'selDaysBox' ? 'selActBox' : 'selDaysBox').open = false;
    // keep the list inside the screen: open it toward the side that has room
    if ($(id).open) $(id).classList.toggle('to-left', $(id).getBoundingClientRect().left + 260 > window.innerWidth);
  }));
  $('selDays').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    const list = visible().filter((s) => dayOf(s) === b.dataset.day);
    const allOn = list.every((s) => sel.has(s.id));
    list.forEach((s) => { if (allOn) sel.delete(s.id); else sel.add(s.id); });
    armedBulk = false;
    render();
    say(allOn ? '그 날짜의 선택을 풀었어요' : list.length + '개를 선택했어요');
  });
  // ---- 사진 수정: put a new picture on the story that is open ----
  let photoFor = null;
  $('photoFile').addEventListener('change', async () => {
    const f = $('photoFile').files && $('photoFile').files[0];
    const s = stories.find((x) => x.id === photoFor);
    if (!f || !s) return;
    say('새 사진을 올리는 중이에요');
    try {
      const fd = new FormData();
      fd.append('file', await shrink(f), 'photo.jpg');
      const d = await api('/api/admin/stories/' + encodeURIComponent(s.id) + '/image', { method: 'POST', body: fd });
      Object.assign(s, d.story);
      savePack = null;
      render();
      say('사진을 바꿨어요. 링크와 카테고리는 그대로예요');
    } catch (err) {
      say(err.message);
    }
  });

  // ---- saving pictures to the phone or computer ----
  // The picture as it was uploaded (before the link sticker was painted out) when it is still kept,
  // otherwise the picture the site shows. On a phone the share sheet opens ("이미지 저장" puts them in
  // Photos); elsewhere the files are downloaded. A phone only opens the share sheet right after a tap, so
  // when getting the pictures took too long the button asks for one more tap.
  let savePack = null;
  function originalUrl(s) {
    return s.imageHash && s.imageUrl.indexOf('/api/image/') === 0 ? '/api/image/' + s.id + '-' + s.imageHash.slice(0, 12) + '.jpg' : s.imageUrl;
  }
  async function fetchPhoto(s, n) {
    let res = await fetch(originalUrl(s)).catch(() => null);
    if (!res || !res.ok) res = await fetch(s.imageUrl);
    if (!res.ok) throw new Error('사진을 가져오지 못했어요 (' + (s.itemName || s.id) + ')');
    const blob = await res.blob();
    const ext = /png/.test(blob.type) ? 'png' : /webp/.test(blob.type) ? 'webp' : 'jpg';
    const name = (n ? (n < 10 ? '0' + n : n) + '_' : '') + (s.itemName || '스토리').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) + '.' + ext;
    return new File([blob], name, { type: blob.type || 'image/jpeg' });
  }
  // returns a message to show, or '' when the user has to tap once more
  async function savePhotos(list, key) {
    let files = savePack && savePack.key === key ? savePack.files : null;
    if (!files) {
      files = [];
      for (let i = 0; i < list.length; i += 1) {
        if (list.length > 1) say('사진을 준비하는 중이에요 (' + (i + 1) + ' / ' + list.length + ')');
        files.push(await fetchPhoto(list[i], list.length > 1 ? i + 1 : 0));
      }
    }
    if (navigator.canShare && navigator.canShare({ files: files })) {
      try {
        await navigator.share({ files: files });
        savePack = null;
        return files.length + '장을 내보냈어요';
      } catch (err) {
        if (err && err.name === 'AbortError') { savePack = null; return '저장을 취소했어요'; }
        // the tap is too long ago for the phone: keep the pictures and ask for one more tap
        savePack = { key: key, files: files };
        return '';
      }
    }
    savePack = null;
    files.forEach((f, i) => {
      setTimeout(() => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(f);
        a.download = f.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 20000);
      }, i * 250);
    });
    return files.length + '장을 저장했어요';
  }
  $('selSave').addEventListener('click', async () => {
    const list = stories.filter((s) => sel.has(s.id));
    if (!list.length) return;
    if (list.length > 40) { say('한 번에 40장까지 저장할 수 있어요. 나눠서 골라주세요.'); return; }
    const key = 'sel:' + list.map((s) => s.id).join(',');
    $('selSave').disabled = true;
    try {
      const done = await savePhotos(list, key);
      if (done) say(done);
    } catch (err) {
      say(err.message);
    }
    drawSelBar();
  });

  // the owner's check mark on everything selected, in the order the list shows them
  async function setMarked(marked) {
    const ids = visible().filter((s) => sel.has(s.id) && Boolean(s.markedAt) !== marked).map((s) => s.id);
    if (!ids.length) return;
    $('selMark').disabled = true;
    $('selUnmark').disabled = true;
    try {
      const d = await api('/api/admin/stories/mark', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids, marked: marked }) });
      await reload();
      $('selActBox').open = false;
      say(marked ? d.saved + '개를 체크했어요' : d.saved + '개의 체크를 풀었어요');
    } catch (err) {
      say(err.message);
      drawSelBar();
    }
  }
  $('selMark').addEventListener('click', () => setMarked(true));
  $('selUnmark').addEventListener('click', () => setMarked(false));

  // keep only one kind of the selected stories selected
  $('selKinds').addEventListener('click', (e) => {
    const b = e.target.closest('[data-kind]');
    if (!b || b.disabled) return;
    const test = { shown: (s) => !s.hidden, hidden: (s) => s.hidden, marked: (s) => s.markedAt, timer: (s) => s.hideAt, pinned: (s) => s.pinnedAt }[b.dataset.kind];
    stories.forEach((s) => { if (sel.has(s.id) && !test(s)) sel.delete(s.id); });
    armedBulk = false;
    savePack = null;
    render();
    say(b.firstChild.textContent + ' ' + sel.size + '개만 남겼어요');
  });

  // hide or show everything selected in one go
  async function setHidden(hidden) {
    const ids = stories.filter((s) => sel.has(s.id) && Boolean(s.hidden) !== hidden).map((s) => s.id);
    if (!ids.length) return;
    $('selHide').disabled = true;
    $('selShow').disabled = true;
    try {
      const d = await api('/api/admin/stories/hide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids, hidden: hidden }) });
      await reload();
      $('selActBox').open = false;
      say(hidden ? d.saved + '개를 사이트에서 숨겼어요' : d.saved + '개를 다시 보이게 했어요');
    } catch (err) {
      say(err.message);
      drawSelBar();
    }
  }
  $('selHide').addEventListener('click', () => setHidden(true));
  $('selShow').addEventListener('click', () => setHidden(false));
  // one timer for everything selected: picking a time saves it at once
  $('selTimer').addEventListener('change', async () => {
    const v = $('selTimer').value;
    const ids = Array.from(sel);
    $('selTimer').value = '';
    if (!v || !ids.length) return;
    $('selTimer').disabled = true;
    try {
      const d = await api('/api/admin/stories/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids, timer: v === 'off' ? null : Number(v) }),
      });
      stories.forEach((s) => { if (sel.has(s.id)) s.hideAt = d.hideAt; });
      render();
      $('selActBox').open = false;
      say(d.hideAt ? d.saved + '개에 타이머를 걸었어요. ' + endLabel(d.hideAt) + '에 자동으로 숨겨져요' : d.saved + '개의 타이머를 껐어요');
    } catch (err) {
      say(err.message);
    }
    $('selTimer').disabled = !sel.size;
  });
  $('selAll').addEventListener('click', () => {
    const ids = visible().map((s) => s.id);
    if (sel.size === ids.length) sel.clear();
    else ids.forEach((id) => sel.add(id));
    armedBulk = false;
    render();
  });
  $('selDelete').addEventListener('click', async () => {
    if (!sel.size) return;
    if (!armedBulk) { armedBulk = true; drawSelBar(); return; }
    const ids = Array.from(sel);
    $('selDelete').disabled = true;
    try {
      const d = await api('/api/admin/stories/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids }),
      });
      const gone = new Set(d.deleted);
      stories = stories.filter((s) => !gone.has(s.id));
      say(d.deleted.length + '개 삭제했어요');
    } catch (err) {
      say(err.message);
    }
    sel.clear();
    armedBulk = false;
    render();
  });

  async function reload() {
    const data = await api('/api/admin/stories');
    // oldest first: the list reads top to bottom in the order the stories were uploaded
    stories = data.stories.slice().reverse();
    batch = data.batch && Array.isArray(data.batch.slots) ? data.batch : null;
    await loadChecks();
    drawCheckBtn();
    const todo = stories.filter((s) => !s.linkBox && !s.stickerChecked).length;
    $('locateRow').hidden = !todo;
    $('locate').querySelector('span').textContent = '지난 스토리 버튼 위치 찾기 (' + todo + '개)';
    render();
    // back from a product link that replaced this page: open the same story again
    let back = null;
    try { back = sessionStorage.getItem('honey-edit'); sessionStorage.removeItem('honey-edit'); } catch (e) { /* storage blocked */ }
    if (back && $('edit').hidden && stories.some((s) => s.id === back)) openEdit(back, null);
  }

  async function checkHealth() {
    const h = await api('/api/admin/health');
    const items = [
      ['데이터베이스', h.database],
      ['이미지 저장소', h.imageStorage],
      ['AI 키', h.ai],
      ['인스타 아이디', h.instagram],
    ];
    $('health').innerHTML = items.map((it) => '<li><span>' + it[0] + '</span><span class="' + (it[1] ? 'ok">연결됨' : 'bad">연결 안 됨') + '</span></li>').join('') +
      '<li><span>분류 모델</span><span class="ok">' + esc(h.model) + ' · ' + esc(h.effort) + '</span></li>';
    const fixes = [];
    if (!h.database) fixes.push(h.databaseError || '데이터베이스를 연결해 주세요.');
    if (!h.imageStorage) fixes.push('이미지 저장소가 연결되지 않았어요. Vercel › Storage에서 Blob을 이 프로젝트에 연결하고 다시 배포해 주세요.');
    if (!h.ai) fixes.push('AI 키가 없어요. Vercel 환경변수에 ANTHROPIC_API_KEY를 넣고 다시 배포해 주세요.');
    $('healthMsg').textContent = fixes.join('\n');
    return h;
  }

  async function login() {
    $('loginMsg').textContent = '';
    try {
      await checkHealth();
    } catch (e) {
      $('loginMsg').textContent = e.message;
      return;
    }
    try { localStorage.setItem(KEY, token); } catch (e) { /* storage blocked */ }
    $('loginBox').hidden = true;
    $('work').hidden = false;
    reload().then(() => loadStats()).catch((e) => { $('list').innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
  }

  $('showToken').addEventListener('click', () => {
    const f = $('token');
    const show = f.type === 'password';
    f.type = show ? 'text' : 'password';
    $('showToken').setAttribute('aria-pressed', String(show));
    $('showToken').querySelector('span').textContent = show ? '가리기' : '보기';
  });
  $('saveToken').addEventListener('click', () => {
    token = $('token').value.trim();
    login();
  });
  $('token').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { token = $('token').value.trim(); login(); }
  });

  document.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.f; catFilter = 'all'; render(); }));
  $('catRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cf]');
    if (!b) return;
    catFilter = b.dataset.cf;
    render();
  });
  $('admOrder').addEventListener('click', () => {
    sortMode = sortMode === 'old' ? 'new' : sortMode === 'new' ? 'price' : 'old';
    render();
    say(sortMode === 'new' ? '최신순으로 바꿨어요' : sortMode === 'price' ? '가격이 낮은 것부터 보여줘요' : '올린 순서(오래된 것부터)로 바꿨어요');
  });

  // ---- many links at once ----
  // Reads every link from pasted text in order, each with the line of text above it as a hint,
  // and pairs them with the stories in the list as shown (top to bottom).
  let bulkPairs = [];
  // only Musinsa curator links earn money; anything else is flagged and never saved
  const isCurator = (u) => /^https?:\/\/(www\.)?musinsa\.com\/curator\/goods\/[^\s/]+/i.test(u || '');
  const badLink = (s) => Boolean(s.link) && !isCurator(s.link);
  // links pasted in the box that are not curator links: stop and say which lines
  function checkPasted(links) {
    const bad = links.filter((l) => !isCurator(l.url));
    if (!bad.length) return true;
    renderBulk('큐레이터 링크가 아닌 줄이 ' + bad.length + '개 있어요. 무신사 큐레이터 링크(www.musinsa.com/curator/goods/...)로 바꿔서 다시 넣어주세요.\n' + bad.map((l) => (l.hint ? l.hint + ' : ' : '') + l.url).join('\n'));
    return false;
  }
  function readLinks(text) {
    const out = [];
    let hint = '';
    let group = '';
    const tidy = (t) => t.replace(/[\s:：\-–—]+$/, '').trim();
    text.split(/\r?\n/).forEach((line) => {
      const urls = line.match(/https?:\/\/[^\s<>"']+/g);
      if (!urls) {
        const t = line.trim().replace(/^[—–-]+$/, '');
        const head = t.match(/^\[\s*(.+?)\s*\]$/);
        if (head) { group = head[1]; hint = ''; return; }
        if (t) hint = tidy(t);
        return;
      }
      const before = tidy(line.slice(0, line.indexOf(urls[0])));
      const label = before || hint;
      urls.forEach((u) => { out.push({ url: u, hint: group && label ? group + ' · ' + label : label || group }); });
      hint = '';
    });
    return out;
  }
  // pairs: [{ story, link: { url, hint }, include, sure, why }]
  // one line per link: the text written with the link, and the story picture the AI matched it to
  function renderBulk(msg) {
    $('bulkMsg').textContent = msg;
    $('bulkList').innerHTML = bulkPairs.map((p, i) => {
      const st = p.story;
      const code = (p.link.url.split('/').pop() || '').slice(0, 12);
      return '<li class="' + (st ? '' : 'none') + '">' +
        '<span class="bn">' + (i + 1) + '</span>' +
        (st ? '<img src="' + esc(st.imageUrl) + '" alt="" loading="lazy">' : '<span class="noimg">없음</span>') +
        '<span class="bt"><b>' + (st ? esc(st.itemName || '이름 없는 사진') : esc(p.why || '넣지 않았어요')) + '</b>' +
        '<span class="to">' + (i + 1) + '번 링크 · ' + esc(p.link.hint ? p.link.hint.slice(0, 40) : code) + '</span></span></li>';
    }).join('');
    $('bulkList').hidden = !bulkPairs.length;
  }

  // Where links pasted "in order" go. After an upload: the photos of that upload, slot by slot (a slot is
  // null when that photo failed). Otherwise: every shown photo still without a link, oldest first.
  function orderTargets() {
    if (batch && !batch.done && batch.slots.length) {
      const byId = {};
      stories.forEach((s) => { byId[s.id] = s; });
      const list = batch.slots.map((id) => (id && byId[id]) || null);
      for (let i = list.length; i < (batch.total || 0); i += 1) list.push(null);
      if (list.some(Boolean)) return { mode: 'batch', list: list };
    }
    return { mode: 'open', list: stories.filter((s) => !s.hidden && !s.link) };
  }
  // how many links are in the box, counted as you paste, next to how many photos they are for
  function drawLinkCount() {
    const links = readLinks($('bulkText').value);
    if (!links.length) { $('bulkCount').textContent = ''; return; }
    // these very links were just saved: say so instead of comparing them with what is left
    if (savedText && $('bulkText').value === savedText) { $('bulkCount').textContent = '이 링크 ' + savedCount + '개는 방금 넣었어요.'; return; }
    const t = orderTargets();
    // while photos are still going up, the count to compare with is how many were picked
    const need = uploading ? uploading.total : t.list.length;
    const bad = links.filter((l) => !isCurator(l.url)).length;
    let h = '링크 ' + links.length + '개 · ' + (uploading ? '올리는 사진 ' : t.mode === 'batch' ? '방금 올린 사진 ' : '링크 없는 사진 ') + need + '장';
    if (links.length > need) h += ' <span class="off">(링크가 ' + (links.length - need) + '개 더 많아요)</span>';
    else if (links.length < need) h += ' <span class="off">(사진이 ' + (need - links.length) + '장 더 많아요)</span>';
    else h += ' (딱 맞아요)';
    if (bad) h += ' <span class="off">· 큐레이터 링크가 아닌 것 ' + bad + '개</span>';
    if (uploading) h += '<br>사진을 올리는 중이에요 (' + uploading.at + ' / ' + uploading.total + '). 다 올라가면 \'올리기\'를 누르세요.';
    $('bulkCount').innerHTML = h;
  }
  $('bulkText').addEventListener('input', () => { armedOrder = ''; drawLinkCount(); });

  // In order, saved at once: the 1st link goes to the 1st photo, the 2nd to the 2nd, and so on.
  // What was there before is kept so the whole step can be taken back.
  let lastOrdered = [];
  let armedOrder = '';
  async function saveLinks(pairs) {
    return api('/api/admin/stories/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairs: pairs }),
    });
  }
  $('bulkOrder').addEventListener('click', async () => {
    if (uploading) { renderBulk('사진을 아직 올리는 중이에요 (' + uploading.at + ' / ' + uploading.total + '). 다 올라간 뒤에 눌러주세요.'); return; }
    const text = $('bulkText').value;
    const links = readLinks(text);
    if (!checkPasted(links)) return;
    if (!links.length) { renderBulk('글에서 링크를 찾지 못했어요.'); return; }
    const t = orderTargets();
    if (!t.list.length) { renderBulk('링크가 없는 사진이 없어요. 모든 사진에 이미 링크가 있어요.'); return; }
    const what = t.mode === 'batch' ? '방금 올린 사진' : '링크 없는 사진';
    // different counts usually mean something is missing, and everything after it would land one off:
    // nothing is saved until the button is pressed a second time on the same text
    if (links.length !== t.list.length && armedOrder !== text) {
      armedOrder = text;
      bulkPairs = [];
      renderBulk('아직 넣지 않았어요. 링크는 ' + links.length + '개인데 ' + what + '은 ' + t.list.length + '장이에요. 개수가 다르면 중간부터 한 칸씩 밀릴 수 있어요.\n링크 목록을 확인해서 개수를 맞춰주세요. 그래도 앞에서부터 ' + Math.min(links.length, t.list.length) + '개만 넣으려면 \'올리기\'를 한 번 더 누르세요.');
      return;
    }
    armedOrder = '';
    const n = Math.min(links.length, t.list.length);
    $('bulkOrder').disabled = true;
    try {
      const pairs = [];
      const before = [];
      bulkPairs = [];
      let skipped = 0;
      for (let i = 0; i < n; i += 1) {
        const st = t.list[i];
        if (!st) { skipped += 1; bulkPairs.push({ story: null, link: links[i], include: false, sure: false, why: (i + 1) + '번 사진은 올리지 못해서 건너뛰었어요' }); continue; }
        pairs.push({ id: st.id, link: links[i].url });
        before.push({ id: st.id, link: st.link || null });
        bulkPairs.push({ story: st, link: links[i], include: true, sure: true, why: '' });
      }
      const d = await saveLinks(pairs);
      lastOrdered = before;
      savedText = text;
      savedCount = d.saved;
      if (t.mode === 'batch') {
        await api('/api/admin/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slots: batch.slots, total: batch.total, done: true }) }).catch(() => {});
      }
      let msg = (t.mode === 'batch' ? '방금 올린 사진에 번호대로 ' : '올린 순서대로 ') + d.saved + '개 넣었어요. 아래에서 맞게 들어갔는지 확인하세요.';
      if (skipped) msg += ' 올리지 못한 사진 ' + skipped + '장의 링크는 건너뛰었어요.';
      if (links.length > t.list.length) msg += ' 뒤쪽 링크 ' + (links.length - t.list.length) + '개는 넣을 사진이 없어서 넣지 않았어요.';
      if (links.length < t.list.length) msg += ' 뒤쪽 사진 ' + (t.list.length - links.length) + '장은 링크가 없어요.';
      renderBulk(msg);
      $('bulkUndo').querySelector('span').textContent = pairs.length + '개 취소';
      $('bulkUndo').hidden = false;
      await reload();
    } catch (err) {
      renderBulk(err.message);
    }
    $('bulkOrder').disabled = false;
  });
  $('bulkUndo').addEventListener('click', async () => {
    if (!lastOrdered.length) return;
    $('bulkUndo').disabled = true;
    try {
      await saveLinks(lastOrdered);
      savedText = '';
      if (batch) await api('/api/admin/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slots: batch.slots, total: batch.total, done: false }) }).catch(() => {});
      renderBulk('방금 넣은 링크 ' + lastOrdered.length + '개를 취소했어요. 그 사진들은 넣기 전 상태로 돌아갔어요.');
      bulkPairs = [];
      $('bulkList').hidden = true;
      lastOrdered = [];
      $('bulkUndo').hidden = true;
      await reload();
    } catch (err) {
      say(err.message);
    }
    $('bulkUndo').disabled = false;
  });

  function update(s, patch) {
    return api('/api/admin/stories/' + encodeURIComponent(s.id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((d) => {
      Object.assign(s, d.story);
      return d.story;
    });
  }

  // A pasted or typed link saves by itself: right after a paste, and when the field is left or Enter is pressed.
  async function saveRowLink(input) {
    const row = input.closest('.reg-row');
    const s = row && stories.find((x) => x.id === row.dataset.id);
    if (!s) return;
    const v = input.value.trim();
    if ((s.link || '') === v) return;
    if (v && !isCurator(v)) { say('무신사 큐레이터 링크(www.musinsa.com/curator/goods/...)만 넣을 수 있어요.'); return; }
    try {
      await update(s, { link: v || null });
      input.value = s.link || '';
      say(s.link ? '링크를 저장했어요' : '링크를 지웠어요');
      const go = row.querySelector('a[data-go]');
      if (go) { go.href = s.link || '#'; go.hidden = !s.link; }
      const cp = row.querySelector('[data-copy]');
      if (cp) cp.hidden = !s.link;
      const x = row.querySelector('[data-clear]');
      if (x) x.hidden = !input.value;
      // the picture grid behind shows the change; the form being typed in is left alone
      const tile = $('list').querySelector('.a-tile[data-id="' + s.id + '"]');
      if (tile) tile.outerHTML = tileHTML(s);
      drawCats();
      drawSelBar();
      $('cntNolink').textContent = stories.filter((x) => !x.hidden && !x.link && x.status !== 'pending').length;
    } catch (err) {
      say(err.message);
    }
  }
  $('edit').addEventListener('change', async (e) => {
    const pick = e.target.closest('select[data-timer]');
    if (!pick || pick.value === 'keep') return;
    const s = stories.find((x) => x.id === editId);
    if (!s) return;
    try {
      await update(s, { timer: pick.value === '' ? null : Number(pick.value) });
      render();
      say(s.hideAt ? endLabel(s.hideAt) + '에 자동으로 숨겨져요' : '타이머를 껐어요');
      const again = $('editTimer');
      if (again) again.focus({ preventScroll: true });
    } catch (err) {
      say(err.message);
      render();
    }
  });
  // 복사: the saved product link goes to the clipboard
  $('edit').addEventListener('click', async (e) => {
    if (!e.target.closest('[data-copy]')) return;
    const s = stories.find((x) => x.id === editId);
    if (!s || !s.link) return;
    try {
      await navigator.clipboard.writeText(s.link);
      say('링크를 복사했어요');
    } catch (err) {
      // older browsers: select the field and copy from there
      const input = $('editLink');
      input.focus();
      input.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      say(ok ? '링크를 복사했어요' : '복사하지 못했어요. 칸의 링크를 길게 눌러 복사해 주세요');
    }
  });
  // the x inside the link field empties it and saves at once
  $('edit').addEventListener('click', (e) => {
    const x = e.target.closest('[data-clear]');
    if (!x) return;
    const input = x.parentNode.querySelector('input[data-link]');
    input.value = '';
    x.hidden = true;
    saveRowLink(input);
  });
  $('edit').addEventListener('input', (e) => {
    const input = e.target.closest('input[data-link]');
    if (input) input.parentNode.querySelector('[data-clear]').hidden = !input.value;
  });
  $('edit').addEventListener('paste', (e) => {
    const input = e.target.closest('input[data-link]');
    if (input) setTimeout(() => saveRowLink(input), 0);
  });
  $('edit').addEventListener('keydown', (e) => {
    const input = e.target.closest('input[data-link]');
    if (input && e.key === 'Enter') { e.preventDefault(); input.blur(); }
  });
  $('edit').addEventListener('focusout', (e) => {
    const input = e.target.closest('input[data-link]');
    if (input) saveRowLink(input);
  });

  $('edit').addEventListener('click', async (e) => {
    const row = e.target.closest('.reg-row');
    if (!row || e.target.closest('.reg-sel')) return;
    const s = stories.find((x) => x.id === row.dataset.id);
    if (!s) return;
    try {
      const mk = e.target.closest('button[data-mk]');
      if (mk) {
        // time sale switches on and off; sold out and expired replace each other, a second tap clears
        let patch;
        if (mk.dataset.mk === 'mark') {
          const was = Boolean(s.markedAt);
          await update(s, { marked: !was });
          render();
          say(was ? '체크를 풀었어요' : "체크했어요. '체크 목록'에서 모아 볼 수 있어요");
          return;
        }
        if (mk.dataset.mk === 'pin') {
          const was = Boolean(s.pinnedAt);
          await update(s, { pinned: !was });
          render();
          say(was ? '대표에서 뺐어요' : "대표로 올렸어요. '전체' 화면 맨 앞에 나와요");
          return;
        }
        const hadPin = Boolean(s.pinnedAt);
        if (mk.dataset.mk === 'sale') patch = { timeSale: !s.timeSale };
        else patch = { saleState: s.saleState === mk.dataset.mk ? null : mk.dataset.mk };
        await update(s, patch);
        render();
        const names = { sale: '타임세일', soldout: '품절', expired: '기간만료' };
        const on = mk.dataset.mk === 'sale' ? s.timeSale : s.saleState === mk.dataset.mk;
        say(names[mk.dataset.mk] + (on ? ' 표시를 붙였어요' : ' 표시를 뗐어요') + (hadPin && !s.pinnedAt ? '. 대표에서도 뺐어요' : ''));
        return;
      }
      const catBtn = e.target.closest('button[data-cat]');
      if (catBtn) {
        const moved = s.category !== catBtn.dataset.cat;
        await update(s, { category: catBtn.dataset.cat });
        render();
        say(moved ? LABEL[s.category] + '로 옮겼어요' : LABEL[s.category] + '가 맞다고 확인했어요');
        return;
      }
      const fix = e.target.closest('button[data-fix]');
      if (fix) { await applyFix(s, fix.dataset.fix); return; }
      const act = e.target.closest('[data-act]');
      if (!act) return;
      if (act.dataset.act === 'musinsa') { await runCheck([s.id]); return; }
      if (act.dataset.act === 'photo') {
        photoFor = s.id;
        $('photoFile').value = '';
        $('photoFile').click();
        return;
      }
      if (act.dataset.act === 'save') {
        act.disabled = true;
        const done = await savePhotos([s], s.id);
        drawEdit();
        if (done) say(done);
        return;
      }
      if (act.dataset.act === 'link') {
        await update(s, { link: row.querySelector('input').value.trim() || null });
        render();
        say(s.link ? '링크를 저장했어요' : '링크를 지웠어요');
      } else if (act.dataset.act === 'hide') {
        await update(s, { hidden: !s.hidden });
        render();
        say(s.hidden ? '사이트에서 숨겼어요' : '다시 보이게 했어요');
      } else if (act.dataset.act === 'delete') {
        if (armedDelete !== s.id) {
          armedDelete = s.id;
          render();
          return;
        }
        await api('/api/admin/stories/' + encodeURIComponent(s.id), { method: 'DELETE' });
        armedDelete = null;
        stories = stories.filter((x) => x.id !== s.id);
        // carry on with the next story, or close after the last one
        const at = editSeq.indexOf(s.id);
        editSeq = editSeq.filter((x) => x !== s.id);
        editId = editSeq.length ? editSeq[Math.min(at, editSeq.length - 1)] : null;
        if (!editId) { $('edit').hidden = true; document.documentElement.style.overflow = ''; }
        render();
        say('삭제했어요');
      }
    } catch (err) {
      say(err.message);
    }
  });

  // Screenshots are large PNGs: shrink to a 1920px-tall JPEG before sending (server limit is about 4MB).
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale);
      const h = Math.round(bmp.height * scale);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      if (bmp.close) bmp.close();
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.88));
      return blob || file;
    } catch (e) {
      return file;
    }
  }

  // The button opens the photo picker; choosing photos starts the upload right away.
  function showAvatar(url) {
    $('avatarNow').innerHTML = url ? '<img src="' + esc(url) + '" alt="">' : '';
  }
  fetch('/api/stories', { cache: 'no-store' }).then((r) => r.json()).then((d) => showAvatar(d.avatar)).catch(() => {});
  $('avatarBtn').addEventListener('click', () => { $('avatarFile').click(); });
  $('avatarFile').addEventListener('change', async () => {
    const f = $('avatarFile').files && $('avatarFile').files[0];
    if (!f) return;
    $('avatarBtn').disabled = true;
    $('avatarMsg').textContent = '올리는 중이에요.';
    try {
      const fd = new FormData();
      fd.append('file', await shrink(f), 'avatar.jpg');
      const d = await api('/api/admin/avatar', { method: 'POST', body: fd });
      showAvatar(d.avatar);
      $('avatarMsg').textContent = '프로필 사진을 바꿨어요. 사이트에는 1분 안에 반영돼요.';
    } catch (err) {
      $('avatarMsg').textContent = err.message;
    }
    $('avatarFile').value = '';
    $('avatarBtn').disabled = false;
  });

  $('upload').addEventListener('click', () => { $('files').click(); });
  // After the phone's picker, the picked photos open in our own sheet. Tapping them numbers them
  // 1, 2, 3… in the order they should be posted; they upload in that order, the last number newest.
  let picked = [];
  // after "사진첩 대조": photos the AI was not certain about, and photos it could not find in the captures
  const matchUnsure = new Set();
  const matchLost = new Set();
  let order = [];
  function closePicker() {
    picked.forEach((p) => URL.revokeObjectURL(p.url));
    picked = [];
    order = [];
    matchUnsure.clear();
    matchLost.clear();
    $('pickMsg').hidden = true;
    $('pick').hidden = true;
    document.documentElement.style.overflow = '';
    $('files').value = '';
  }
  // Tiles are built once per pick and then only re-marked: rebuilding them under a moving finger
  // would detach the touched element and end the drag.
  function drawPicker() {
    const tiles = $('pickGrid').children;
    if (tiles.length === picked.length) {
      for (let i = 0; i < tiles.length; i += 1) {
        const n = order.indexOf(i);
        tiles[i].classList.toggle('on', n >= 0);
        tiles[i].classList.toggle('unsure', n >= 0 && matchUnsure.has(i));
        tiles[i].classList.toggle('lost', n < 0 && matchLost.has(i));
        tiles[i].setAttribute('aria-pressed', String(n >= 0));
        tiles[i].setAttribute('aria-label', '사진 ' + (i + 1) + (n >= 0 ? ', ' + (n + 1) + '번' : ', 선택 안 됨'));
        tiles[i].lastChild.textContent = n >= 0 ? String(n + 1) : '';
      }
      drawStrip();
      return;
    }
    $('pickGrid').innerHTML = picked.map((p, i) => {
      const n = order.indexOf(i);
      return '<button type="button" class="pk' + (n >= 0 ? ' on' : '') + (n >= 0 && matchUnsure.has(i) ? ' unsure' : '') + (n < 0 && matchLost.has(i) ? ' lost' : '') + '" data-i="' + i + '" aria-pressed="' + (n >= 0) + '" aria-label="사진 ' + (i + 1) + (n >= 0 ? ', ' + (n + 1) + '번' : ', 선택 안 됨') + '">' +
        '<img src="' + p.url + '" alt="">' + '<span class="pk-n">' + (n >= 0 ? n + 1 : '') + '</span></button>';
    }).join('');
    drawStrip();
  }
  function drawStrip() {
    $('pickStrip').innerHTML = order.map((i, n) => '<button type="button" class="ps" data-i="' + i + '" aria-label="' + (n + 1) + '번 빼기">' +
      '<img src="' + picked[i].url + '" alt=""><span class="ps-n">' + (n + 1) + '</span><span class="ps-x" aria-hidden="true">×</span></button>').join('');
    // the strip keeps its height when empty, so the photos never jump under a moving finger
    if (!order.length) $('pickStrip').innerHTML = '<span class="ps-empty">누른 순서대로 여기에 쌓여요</span>';
    $('pickGo').disabled = !order.length;
    $('pickGo').querySelector('span').textContent = order.length ? order.length + '장 올리기' : '올리기';
    $('pickAll').querySelector('span').textContent = order.length === picked.length ? '모두 해제' : '고른 순서로 모두 선택';
  }
  function toggle(i) {
    // touching a photo by hand settles it
    matchUnsure.delete(i);
    matchLost.delete(i);
    const n = order.indexOf(i);
    if (n >= 0) order.splice(n, 1);
    else order.push(i);
    drawPicker();
  }
  $('files').addEventListener('change', () => {
    const files = Array.from($('files').files || []);
    if (!files.length) return;
    picked = files.map((f) => ({ file: f, url: URL.createObjectURL(f) }));
    order = [];
    $('pickGrid').innerHTML = '';
    drawPicker();
    $('pick').hidden = false;
    document.documentElement.style.overflow = 'hidden';
    $('pickGrid').scrollTop = 0;
  });
  $('pickGrid').addEventListener('click', (e) => {
    if (dragJustEnded) { dragJustEnded = false; return; }
    const b = e.target.closest('.pk');
    if (b) toggle(Number(b.dataset.i));
  });

  // Drag across photos to number many at once, like the Photos app: start the drag sideways,
  // then move in any direction. Starting on an empty photo numbers what you pass over (in the order
  // you pass it); starting on a numbered one takes the numbers off. A straight up-down swipe still scrolls.
  const grid = $('pickGrid');
  let drag = null;
  let dragJustEnded = false;
  let autoTimer = 0;
  function tileAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const b = el && el.closest ? el.closest('.pk') : null;
    return b && grid.contains(b) ? Number(b.dataset.i) : null;
  }
  // A drag covers every photo from where it began to where the finger is now, in reading order:
  // each row is taken whole, left to right, wherever in the row the finger happens to be.
  function paint(i) {
    if (i === null || i === drag.last) return;
    drag.last = i;
    const lo = Math.min(drag.first, i);
    const hi = Math.max(drag.first, i);
    const next = drag.adding ? drag.base.slice() : drag.base.filter((n) => n < lo || n > hi);
    if (drag.adding) for (let n = lo; n <= hi; n += 1) if (next.indexOf(n) < 0) next.push(n);
    order.length = 0;
    next.forEach((n) => order.push(n));
    drawPicker();
  }
  // near the top or bottom edge the grid keeps scrolling so a long run can be selected in one drag
  function autoScroll() {
    if (!drag || !drag.active) return;
    const r = grid.getBoundingClientRect();
    const edge = 60;
    let dy = 0;
    if (drag.y < r.top + edge) dy = -Math.ceil((r.top + edge - drag.y) / 4);
    else if (drag.y > r.bottom - edge) dy = Math.ceil((drag.y - (r.bottom - edge)) / 4);
    if (dy) {
      grid.scrollTop += dy;
      paint(tileAt(drag.x, drag.y));
    }
    autoTimer = requestAnimationFrame(autoScroll);
  }
  function dragStart(x, y) {
    const i = tileAt(x, y);
    drag = i === null ? null : { x0: x, y0: y, x: x, y: y, first: i, active: false, adding: order.indexOf(i) < 0, base: order.slice(), last: null };
  }
  // returns true once the gesture has become a selection drag
  function dragMove(x, y) {
    if (!drag) return false;
    drag.x = x;
    drag.y = y;
    if (!drag.active) {
      const dx = Math.abs(x - drag.x0);
      const dy = Math.abs(y - drag.y0);
      if (dx < 10 && dy < 10) return false;
      if (dy >= dx) { drag = null; return false; }
      drag.active = true;
      paint(drag.first);
      autoTimer = requestAnimationFrame(autoScroll);
    }
    paint(tileAt(x, y));
    return true;
  }
  function dragEnd() {
    if (drag && drag.active) dragJustEnded = true;
    cancelAnimationFrame(autoTimer);
    drag = null;
    setTimeout(() => { dragJustEnded = false; }, 350);
  }
  grid.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { drag = null; return; }
    dragStart(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  grid.addEventListener('touchmove', (e) => {
    if (!drag) return;
    if (dragMove(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault();
  }, { passive: false });
  grid.addEventListener('touchend', dragEnd);
  grid.addEventListener('touchcancel', dragEnd);
  // mouse, for a computer
  grid.addEventListener('mousedown', (e) => { if (e.button === 0) { dragStart(e.clientX, e.clientY); e.preventDefault(); } });
  window.addEventListener('mousemove', (e) => { if (drag) dragMove(e.clientX, e.clientY); });
  window.addEventListener('mouseup', () => { if (drag) dragEnd(); });
  $('pickStrip').addEventListener('click', (e) => {
    const b = e.target.closest('.ps');
    if (b) toggle(Number(b.dataset.i));
  });
  // ---- 사진첩 대조: number the photos in the order of the phone's photo library ----
  // The owner picks screenshots of the Photos app (scrolled, overlapping a little); the AI reads the grid
  // and the photos here get their numbers in that same order. Nothing is uploaded by this step.
  async function toJpeg64(file, maxSide, quality) {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c.toDataURL('image/jpeg', quality).split(',')[1];
  }
  function pickSay(msg) {
    $('pickMsg').textContent = msg;
    $('pickMsg').hidden = !msg;
  }
  $('pickMatch').addEventListener('click', () => { $('shots').value = ''; $('shots').click(); });
  $('shots').addEventListener('change', async () => {
    const shots = Array.prototype.slice.call($('shots').files || []);
    if (!shots.length || !picked.length) return;
    const btns = [$('pickMatch'), $('pickAll'), $('pickGo')];
    btns.forEach((b) => { b.disabled = true; });
    try {
      pickSay('사진을 준비하는 중이에요.');
      // small copies keep the request under the size the server accepts
      const side = picked.length > 90 ? 220 : picked.length > 50 ? 280 : 360;
      const photos = [];
      for (let i = 0; i < picked.length; i += 1) photos.push(await toJpeg64(picked[i].file, side, 0.7));
      const captures = [];
      for (let i = 0; i < shots.length; i += 1) captures.push(await toJpeg64(shots[i], shots.length > 6 ? 1100 : 1400, 0.75));
      const body = JSON.stringify({ captures: captures, photos: photos });
      if (body.length > 4.2 * 1024 * 1024) throw new Error('한 번에 보내기엔 사진이 너무 많아요. 사진을 나눠서 올려주세요.');
      pickSay('AI가 사진첩 캡처 ' + shots.length + '장과 사진 ' + picked.length + '장을 대조하는 중이에요. 1~2분 걸릴 수 있어요. 화면을 닫지 마세요.');
      const d = await api('/api/admin/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body });
      order = d.order.slice();
      matchUnsure.clear();
      matchLost.clear();
      d.unsure.forEach((i) => matchUnsure.add(i));
      d.missing.forEach((i) => matchLost.add(i));
      drawPicker();
      let msg = '사진첩 순서대로 ' + d.order.length + '장에 번호를 매겼어요.';
      if (d.unsure.length) msg += '\n주황색 \'확인\' ' + d.unsure.length + '장은 비슷한 사진이 있어서 확실하지 않아요. 번호가 맞는지 봐주세요.';
      if (d.missing.length) msg += '\n빨간색 \'못 찾음\' ' + d.missing.length + '장은 캡처에서 찾지 못해 번호가 없어요. 직접 눌러 넣거나 빼고 올리세요.';
      if (d.extra) msg += '\n캡처에는 있는데 고르지 않은 사진이 ' + d.extra + '장 있어요.';
      if (!d.unsure.length && !d.missing.length) msg += ' 확인 후 올리기를 누르세요.';
      pickSay(msg);
      const first = $('pickGrid').querySelector('.pk.unsure, .pk.lost');
      if (first) first.scrollIntoView({ block: 'center' });
    } catch (err) {
      pickSay('대조하지 못했어요. ' + err.message);
    }
    btns.forEach((b) => { b.disabled = false; });
    $('pickGo').disabled = !order.length;
  });

  $('pickAll').addEventListener('click', () => {
    matchUnsure.clear();
    matchLost.clear();
    order = order.length === picked.length ? [] : picked.map((p, i) => i);
    drawPicker();
  });
  $('pickClose').addEventListener('click', closePicker);
  $('pickGo').addEventListener('click', () => {
    const files = order.map((i) => picked[i].file);
    closePicker();
    uploadInOrder(files);
  });

  async function uploadInOrder(files) {
    const btn = $('upload');
    btn.disabled = true;
    const lines = [];
    const slots = [];
    let made = 0;
    let dup = 0;
    const saveBatch = () => api('/api/admin/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slots: slots, total: files.length, done: false }),
    }).then((d) => { batch = d.batch; }).catch(() => {});
    // one by one, in number order: the server keeps the order it receives them in
    for (let i = 0; i < files.length; i += 1) {
      slots[i] = null;
      uploading = { at: i + 1, total: files.length };
      drawLinkCount();
      $('uploadMsg').textContent = (i + 1) + ' / ' + files.length + ' 올리는 중이에요. 자동 분류까지 몇 초씩 걸려요.';
      const label = (i + 1) + '번';
      const fd = new FormData();
      fd.append('file', await shrink(files[i]), files[i].name.replace(/\.[^.]+$/, '') + '.jpg');
      fd.append('takenAt', new Date().toISOString());
      try {
        const body = fd.get('file');
        if (body && body.size > 4.3 * 1024 * 1024) {
          lines.push(label + ': 이 브라우저에서 사진을 줄이지 못했어요. 아이폰 Safari에서 올려주세요.');
          continue;
        }
        const d = await api('/api/ingest', { method: 'POST', body: fd });
        const r = d.results[0];
        if (!r.error && r.id) slots[i] = r.id;
        if (r.error) lines.push(label + ': ' + r.error);
        else if (r.result === 'duplicate') { dup += 1; lines.push(label + ': 이미 올라와 있던 사진이에요 (자리는 그대로 지켜요)'); }
        else made += 1;
        if (!r.error && r.result !== 'duplicate') lines.push(label + ': ' + LABEL[r.category] + (r.sure ? '' : ' (확인 필요)') + (r.itemName ? ' · ' + r.itemName : ''));
      } catch (err) {
        lines.push(label + ': ' + err.message);
      }
      await saveBatch();
    }
    uploading = null;
    const failed = files.length - made - dup;
    $('uploadMsg').textContent = files.length + '장 중 ' + made + '장 저장' + (dup ? ' · 이미 있던 사진 ' + dup + '장' : '') + (failed ? ' · 실패 ' + failed + '장' : '') +
      '\n이제 아래에 링크 ' + files.length + '개를 같은 순서로 붙여넣으면 번호대로 들어가요.' + (failed ? '\n실패한 번호의 링크는 건너뛰어요.' : '') + '\n\n' + lines.join('\n');
    btn.disabled = false;
    reload().catch((err) => say(err.message));
  }

  // ---- 수정본 섞어 올리기 ----
  // Photos that may be new stories or edited versions of stories already here. The AI reads each one and
  // sorts it: 수정본 (the old story keeps everything and gets the new picture and price), 새 스토리 (uploaded
  // as usual), or 건너뛰기 (already here). The owner fixes any row, then 확인 does it all.
  let revItems = [];
  let revRun = 0;
  let revPhase = 'read'; // read | ready | busy | done
  const REV_KIND = { rev: '수정본 · 예전 스토리에 사진만 바꿔요', new: '새 스토리 · 새로 올려요', skip: '건너뛰기 · 이미 있는 사진이에요' };
  $('revBtn').addEventListener('click', () => { $('revFiles').value = ''; $('revFiles').click(); });
  $('revFiles').addEventListener('change', () => {
    const files = Array.prototype.slice.call($('revFiles').files || []);
    if (files.length) openRev(files);
  });
  function closeRev() {
    revRun += 1;
    revItems.forEach((it) => URL.revokeObjectURL(it.url));
    revItems = [];
    $('rev').hidden = true;
    document.body.style.overflow = '';
  }
  $('revClose').addEventListener('click', closeRev);
  // First the owner pastes the links (one per photo, in the order the photos were picked), then the AI
  // judges each photo by its link and its picture together. Links can be left out: then only the picture counts.
  function openRev(files) {
    revRun += 1;
    revPhase = 'links';
    revItems = files.map((f) => ({ file: f, url: URL.createObjectURL(f), small: null, link: '', guess: null, error: '', choice: null, note: '', done: '', prev: null }));
    $('rev').hidden = false;
    document.body.style.overflow = 'hidden';
    drawRev();
  }
  function revLinks() {
    const box = $('revLinks');
    return box ? readLinks(box.value).map((l) => l.url) : [];
  }
  async function judgeRev() {
    const run = ++revRun;
    const links = revLinks();
    revItems.forEach((it, i) => { it.link = links[i] || ''; });
    revPhase = 'read';
    drawRev();
    for (let i = 0; i < revItems.length; i += 1) {
      const it = revItems[i];
      try {
        it.small = await shrink(it.file);
        if (it.small.size > 4.3 * 1024 * 1024) throw new Error('이 브라우저에서 사진을 줄이지 못했어요. 아이폰 Safari에서 해 주세요.');
        const fd = new FormData();
        fd.append('file', it.small, 'photo.jpg');
        if (it.link) fd.append('link', it.link);
        const d = await api('/api/admin/revise', { method: 'POST', body: fd });
        if (run !== revRun) return;
        it.guess = d.guess;
        const g = d.guess;
        const taken = g.kind === 'rev' && revItems.some((o, j) => j < i && o.choice === 'rev' && o.guess && o.guess.storyId === g.storyId);
        if (taken) it.note = '앞의 사진도 같은 스토리의 수정본으로 읽혔어요. 둘 중 하나만 고르세요.';
        else if (g.kind === 'rev' && !stories.some((s) => s.id === g.storyId)) it.note = '짝지은 스토리를 목록에서 찾지 못했어요.';
        if (g.sure && !it.note) it.choice = g.kind === 'same' ? 'skip' : g.kind;
      } catch (err) {
        if (run !== revRun) return;
        it.error = err.message;
        it.choice = 'skip';
      }
      drawRev();
    }
    if (run === revRun) { revPhase = 'ready'; drawRev(); }
  }
  function revPic(url, label) {
    return url ? '<div class="rv-pic"><img src="' + esc(url) + '" alt=""><em>' + label + '</em></div>' : '<div class="rv-pic rv-empty">맞는 예전 스토리 없음</div>';
  }
  function drawRev() {
    const read = revItems.filter((it) => it.guess || it.error).length;
    const open = revItems.filter((it) => !it.choice).length;
    const c = (k) => revItems.filter((it) => it.choice === k).length;
    $('revTitle').textContent = revPhase === 'links' ? '링크 넣기 (' + revItems.length + '장)' : revPhase === 'read' ? '사진 읽는 중 ' + read + ' / ' + revItems.length : revPhase === 'done' ? '끝났어요' : '수정본 섞어 올리기';
    const go = $('revGo');
    // 확인 stays tappable while a row still needs a choice: the tap brings that row into view
    go.disabled = revPhase === 'read' || revPhase === 'busy';
    go.classList.toggle('is-wait', revPhase === 'ready' && open > 0);
    go.querySelector('span').textContent = revPhase === 'links' ? '판정 시작' : revPhase === 'done' ? '완료' : '확인';
    if (revPhase === 'done') go.disabled = false;
    let msg = '';
    if (revPhase === 'links') {
      const n = revLinks().length;
      msg = '고른 사진 순서대로 상품링크를 붙여넣어 주세요. 링크가 같은 예전 스토리만 수정본 후보가 되고, AI가 사진까지 맞는지 확인해요.\n' +
        (n === revItems.length ? '링크 ' + n + '개 · 사진 ' + n + '장, 번호대로 짝지어요.' : n ? '링크 ' + n + '개 · 사진 ' + revItems.length + '장. 개수가 맞아야 해요.' : '링크 없이 시작하면 사진만 보고 판정해요.');
    } else if (revPhase === 'read') msg = 'AI가 사진마다 예전 스토리와 비교하고 있어요. 한 장에 10~20초쯤 걸려요. 화면을 닫지 마세요.';
    else if (revPhase === 'ready') msg = open ? '주황색 테두리 카드 ' + open + '장에서 수정본 / 새 스토리 / 건너뛰기 중 하나를 눌러 주세요. 하얀 버튼(✓)은 이미 골라진 거예요.' : '바꾸기 ' + c('rev') + ' · 새로 올리기 ' + c('new') + ' · 건너뛰기 ' + c('skip') + '. 맞으면 확인을 누르세요.';
    else if (revPhase === 'busy') msg = '처리하는 중이에요.';
    else msg = '바꾼 스토리는 \'되돌리기\'로 원래 사진으로 돌릴 수 있어요.' + (c('new') ? '\n새 스토리 ' + c('new') + '장도 올렸어요.' + (revItems.some((it) => it.choice === 'new' && !it.link) ? ' 링크 없이 올린 건 등록 화면에서 평소처럼 링크를 넣어 주세요.' : '') : '');
    $('revMsg').textContent = msg;
    if (revPhase === 'links') {
      const keep = $('revLinks') ? $('revLinks').value : '';
      const links = revLinks();
      $('revList').innerHTML = '<label class="bulk-l" for="revLinks">링크 글</label><textarea id="revLinks" rows="5" placeholder="https://www.musinsa.com/curator/goods/..."></textarea>' +
        '<div class="rv-grid">' + revItems.map((it, i) => '<div class="rv-pic"><img src="' + esc(it.url) + '" alt=""><em>' + (i + 1) + (links[i] ? ' · 링크 ✓' : '') + '</em></div>').join('') + '</div>';
      $('revLinks').value = keep;
      return;
    }
    $('revList').innerHTML = revItems.map((it, i) => {
      const g = it.guess;
      const old = g && g.storyId ? stories.find((s) => s.id === g.storyId) : null;
      const name = (g && g.itemName) || (old && old.itemName) || it.file.name;
      let head;
      if (!g && !it.error) head = '<div class="rv-k">읽는 중…</div>';
      else if (it.error) head = '<div class="rv-k warn">읽지 못했어요</div><div class="rv-r">' + esc(it.error) + '</div>';
      else head = '<div class="rv-k' + (it.choice ? '' : ' warn') + '">' + (it.choice ? REV_KIND[it.choice] : '확인 필요') + '</div>' +
        '<div class="rv-r">' + esc(it.note || g.reason) + '</div>' +
        (old && g.priceText && g.priceText !== old.priceText ? '<div class="rv-r">가격 문구: ' + esc(old.priceText || '없음') + ' → ' + esc(g.priceText) + '</div>' : '');
      let foot = '';
      if (it.done === 'replaced') foot = '<div class="rv-done"><span>새 사진으로 바꿨어요</span><button type="button" data-undo="' + i + '">되돌리기</button></div>';
      else if (it.done === 'undone') foot = '<div class="rv-done"><span>원래 사진으로 돌렸어요</span></div>';
      else if (it.done === 'failed') foot = '<div class="rv-done"><span>' + esc(it.error) + '</span></div>';
      else if (it.done === 'queued') foot = '<div class="rv-done"><span>새 스토리로 올리는 중이에요</span></div>';
      else if (it.done === 'added') foot = '<div class="rv-done"><span>새 스토리로 올리고 링크도 붙였어요</span></div>';
      else if (revPhase !== 'done' && (g || it.error)) {
        const opts = [];
        if (old) opts.push(['rev', '수정본으로 바꾸기']);
        opts.push(['new', '새 스토리'], ['skip', '건너뛰기']);
        foot = '<div class="rv-b">' + opts.map((o) => '<button type="button" data-rv="' + i + '" data-k="' + o[0] + '" aria-pressed="' + (it.choice === o[0]) + '"' + (revPhase === 'busy' ? ' disabled' : '') + '>' + (it.choice === o[0] ? '✓ ' : '') + o[1] + '</button>').join('') + '</div>';
      }
      return '<div class="rv' + (it.choice === 'skip' ? ' is-skip' : '') + (!it.choice && (g || it.error) ? ' is-open' : '') + '" data-ri="' + i + '"><div class="rv-pair">' + revPic(old && old.imageUrl, '예전') + '<span class="rv-ar">→</span>' + revPic(it.url, '고른 사진') + '</div>' +
        '<div class="rv-n">' + (i + 1) + '. ' + esc(name) + '</div>' + (it.link ? '<div class="rv-r">링크 ' + esc((it.link.split('/').pop() || '').slice(0, 16)) + '</div>' : '') + head + foot + '</div>';
    }).join('');
  }
  // typing links: refresh the count and the ✓ marks without redrawing the box being typed in
  $('revList').addEventListener('input', (e) => {
    if (e.target.id !== 'revLinks') return;
    const links = revLinks();
    $('revList').querySelectorAll('.rv-grid em').forEach((em, i) => { em.textContent = (i + 1) + (links[i] ? ' · 링크 ✓' : ''); });
    const n = links.length;
    $('revMsg').textContent = $('revMsg').textContent.split('\n')[0] + '\n' +
      (n === revItems.length ? '링크 ' + n + '개 · 사진 ' + n + '장, 번호대로 짝지어요.' : n ? '링크 ' + n + '개 · 사진 ' + revItems.length + '장. 개수가 맞아야 해요.' : '링크 없이 시작하면 사진만 보고 판정해요.');
  });
  $('revList').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.rv) {
      const it = revItems[Number(b.dataset.rv)];
      // one story takes one new picture: picking it here frees it from any other row
      if (b.dataset.k === 'rev') revItems.forEach((o) => { if (o !== it && o.choice === 'rev' && o.guess && it.guess && o.guess.storyId === it.guess.storyId) o.choice = null; });
      it.choice = b.dataset.k;
      it.note = '';
      drawRev();
      return;
    }
    if (b.dataset.undo) {
      const it = revItems[Number(b.dataset.undo)];
      b.disabled = true;
      try {
        const d = await api('/api/admin/stories/' + encodeURIComponent(it.guess.storyId) + '/image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restore: it.prev }) });
        const s = stories.find((x) => x.id === it.guess.storyId);
        if (s) Object.assign(s, d.story);
        it.done = 'undone';
        render();
      } catch (err) {
        say(err.message);
      }
      drawRev();
    }
  });
  $('revGo').addEventListener('click', async () => {
    if (revPhase === 'done') { closeRev(); return; }
    if (revPhase === 'links') {
      const n = revLinks().length;
      if (n && n !== revItems.length) { say('링크 ' + n + '개, 사진 ' + revItems.length + '장이에요. 개수를 맞춰 주세요'); return; }
      judgeRev();
      return;
    }
    const first = revItems.findIndex((it) => !it.choice);
    if (first >= 0) {
      const card = $('revList').querySelector('[data-ri="' + first + '"]');
      if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash'); }
      say('주황색 테두리 카드에서 하나를 골라 주세요');
      return;
    }
    if (!revItems.some((it) => it.choice === 'rev' || it.choice === 'new')) { closeRev(); return; }
    revPhase = 'busy';
    drawRev();
    let ok = 0;
    for (const it of revItems) {
      if (it.choice !== 'rev') continue;
      const s = stories.find((x) => x.id === it.guess.storyId);
      if (!s) { it.done = 'failed'; it.error = '스토리를 찾지 못했어요.'; continue; }
      it.prev = { imageUrl: s.imageUrl, imageHash: s.imageHash, linkBox: s.linkBox, priceText: s.priceText };
      try {
        const fd = new FormData();
        fd.append('file', it.small, 'photo.jpg');
        if (it.guess.priceText) fd.append('priceText', it.guess.priceText);
        const d = await api('/api/admin/stories/' + encodeURIComponent(s.id) + '/image', { method: 'POST', body: fd });
        Object.assign(s, d.story);
        it.done = 'replaced';
        ok += 1;
      } catch (err) {
        it.done = 'failed';
        it.error = '바꾸지 못했어요. ' + err.message;
      }
      drawRev();
    }
    const fresh = revItems.filter((it) => it.choice === 'new');
    fresh.forEach((it) => { it.done = 'queued'; });
    revPhase = 'done';
    savePack = null;
    render();
    drawRev();
    if (ok) say(ok + '개 스토리의 사진을 바꿨어요');
    // new stories with a link: uploaded here and given their link right away; without one, the usual upload
    const bare = fresh.filter((it) => !it.link);
    for (const it of fresh.filter((x) => x.link)) {
      try {
        const fd = new FormData();
        fd.append('file', it.small || await shrink(it.file), 'photo.jpg');
        fd.append('takenAt', new Date().toISOString());
        const d = await api('/api/ingest', { method: 'POST', body: fd });
        const r = d.results[0];
        if (r.error) throw new Error(r.error);
        await api('/api/admin/stories/' + encodeURIComponent(r.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: it.link }) });
        it.done = 'added';
      } catch (err) {
        it.done = 'failed';
        it.error = '새로 올리지 못했어요. ' + err.message;
      }
      drawRev();
    }
    if (bare.length) uploadInOrder(bare.map((it) => it.file));
    else reload().catch((err) => say(err.message));
  });

  // Older stories have no saved sticker position: ask a few at a time until none are left.
  $('locate').addEventListener('click', async () => {
    const btn = $('locate');
    btn.disabled = true;
    let found = 0;
    try {
      for (let i = 0; i < 60; i += 1) {
        const d = await api('/api/admin/locate', { method: 'POST' });
        found += d.found;
        $('uploadMsg').textContent = '스티커 위치를 찾는 중이에요. 남은 스토리 ' + d.left + '개';
        if (!d.left || !d.done) break;
      }
      $('uploadMsg').textContent = '끝났어요. 상품링크 스티커를 ' + found + '개 스토리에서 찾았어요.';
    } catch (err) {
      $('uploadMsg').textContent = err.message;
    }
    btn.disabled = false;
    reload().catch(() => {});
  });


  // ---- visitors tab ----
  const SRC = { instagram: '인스타그램', kakao: '카카오톡', direct: '직접 입력', other: '기타' };
  const DEV = { ios: '아이폰', android: '안드로이드', pc: 'PC' };
  let view = 'stories';
  let lastPer = null;
  let statsTimer = 0;
  function setView(v) {
    view = v;
    $('work').classList.toggle('on-stats', v === 'stats');
    $('work').classList.toggle('on-stories', v === 'stories');
    $('statsView').hidden = v !== 'stats';
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.view === v));
      b.setAttribute('aria-selected', String(b.dataset.view === v));
    });
    clearInterval(statsTimer);
    if (v === 'stats') {
      loadStats();
      statsTimer = setInterval(() => { if (!document.hidden) loadStats(); }, 60000);
    }
  }
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('statsReload').addEventListener('click', () => loadStats());
  const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
  const rate = (c, v) => (v ? Math.round((c / v) * 1000) / 10 + '%' : '-');
  function bars(list, names) {
    const total = list.reduce((a, x) => a + x.visitors, 0);
    if (!total) return '<p class="empty-s">아직 기록이 없어요.</p>';
    return list.map((x) => '<div class="bar"><span>' + esc(names[x.key] || x.key) + '</span><em><i style="width:' + Math.round((x.visitors / total) * 100) + '%"></i></em><b>' + Math.round((x.visitors / total) * 100) + '%</b></div>').join('');
  }
  async function loadStats() {
    try {
      const d = await api('/api/admin/stats');
      const t = d.today;
      const y = d.yesterday;
      $('kpis').innerHTML =
        '<div class="kpi live"><span>지금 보는 중</span><b>' + fmt(d.now) + '</b><small>최근 5분</small></div>' +
        '<div class="kpi"><span>오늘 방문자</span><b>' + fmt(t.visitors) + '</b><small>어제 ' + fmt(y.visitors) + '</small></div>' +
        '<div class="kpi"><span>오늘 스토리 조회</span><b>' + fmt(t.views) + '</b><small>어제 ' + fmt(y.views) + '</small></div>' +
        '<div class="kpi"><span>오늘 상품링크 클릭</span><b>' + fmt(t.clicks) + '</b><small>클릭률 ' + rate(t.clicks, t.views) + '</small></div>' +
        '<div class="kpi"><span>최근 7일 방문자</span><b>' + fmt(d.week) + '</b><small>하루 방문자를 더한 수</small></div>' +
        '<div class="kpi"><span>최근 30일 방문자</span><b>' + fmt(d.month) + '</b><small>하루 방문자를 더한 수</small></div>';
      const max = Math.max(1, ...d.days.map((x) => x.visitors));
      $('spark').innerHTML = d.days.map((x, i) => '<i' + (i === d.days.length - 1 ? ' class="today"' : '') + ' style="height:' + Math.max(2, Math.round((x.visitors / max) * 100)) + '%" title="' + x.day + ' · ' + x.visitors + '명"></i>').join('');
      const md = (s) => Number(s.slice(5, 7)) + '.' + Number(s.slice(8, 10));
      $('sparkX').innerHTML = '<span>' + md(d.days[0].day) + '</span><span>최대 ' + fmt(max) + '명</span><span>오늘</span>';
      $('sources').innerHTML = bars(d.sources, SRC);
      $('devices').innerHTML = bars(d.devices, DEV);
      const byId = {};
      stories.forEach((s) => { byId[s.id] = s; });
      $('top').innerHTML = d.top.length ? d.top.map((x, i) => {
        const s = byId[x.storyId];
        return '<li><span class="tn">' + (i + 1) + '</span>' + (s ? '<img src="' + esc(s.imageUrl) + '" alt="" loading="lazy">' : '<img alt="">') +
          '<span class="tt"><b>' + esc(s ? (s.itemName || '이름 없음') : '지운 스토리') + '</b><span>클릭 ' + fmt(x.clicks) + ' · 조회 ' + fmt(x.views) + ' · 클릭률 ' + rate(x.clicks, x.views) + '</span></span></li>';
      }).join('') : '<p class="empty-s">아직 기록이 없어요.</p>';
      // hours of the day
      const hmax = Math.max(1, ...d.hours);
      const peakH = d.hours.indexOf(Math.max(...d.hours));
      $('hours').innerHTML = d.hours.map((v, h) => '<i' + (v && h === peakH ? ' class="peak"' : '') + ' style="height:' + Math.max(2, Math.round((v / hmax) * 100)) + '%" title="' + h + '시 · ' + v + '명"></i>').join('');
      $('peak').textContent = Math.max(...d.hours) ? '가장 많이 오는 시간은 ' + peakH + '시~' + (peakH + 1) + '시예요.' : '아직 기록이 없어요.';
      // categories and the time sale comparison, from every story's views and taps
      const per = {};
      d.perStory.forEach((x) => { per[x.storyId] = x; });
      lastPer = per;
      const head = '<div class="crow h"><span></span><span>조회</span><span>클릭</span><span>클릭률</span></div>';
      const row = (name, v, c) => '<div class="crow"><b>' + name + '</b><span>' + fmt(v) + '</span><span>' + fmt(c) + '</span><span>' + rate(c, v) + '</span></div>';
      const sumOf = (list) => list.reduce((a, s) => { const x = per[s.id]; if (x) { a.v += x.views; a.c += x.clicks; } return a; }, { v: 0, c: 0 });
      $('cats').innerHTML = head + CATS.map((c) => { const t = sumOf(stories.filter((s) => s.category === c[0])); return row(c[1], t.v, t.c); }).join('');
      const on = sumOf(stories.filter((s) => s.timeSale));
      const off = sumOf(stories.filter((s) => !s.timeSale));
      $('sale').innerHTML = head + row('타임세일', on.v, on.c) + row('일반', off.v, off.c);
      if (view === 'stories') render();
      $('statsMsg').textContent = '';
    } catch (err) {
      $('statsMsg').textContent = err.message;
    }
  }
  setView('stories');

  if (token) login();
})();
