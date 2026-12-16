// 비무브짐 천곡점 체형분석기
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const VIEWS = { front: '정면', side: '옆모습', back: '뒷모습' };
const VIEW_LR = { front: 'L · R', side: 'F · B', back: 'L · R' };
const PARTS = { neck: '목·머리', shoulder: '어깨·등', pelvis: '허리·골반', knee: '무릎·다리', foot: '발·발목' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function toast(msg, ms = 2600) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), ms); }

/* ---------------- 저장소 (IndexedDB, 실패 시 메모리) ---------------- */
const Store = {
  db: null, mem: new Map(),
  async open() {
    try {
      this.db = await new Promise((ok, no) => {
        const r = indexedDB.open('bemove-posture', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('members', { keyPath: 'id' });
        r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
      });
    } catch { this.db = null; toast('이 브라우저에서는 저장이 안 돼요. 창을 닫으면 기록이 사라집니다.', 5000); }
  },
  tx(mode) { return this.db.transaction('members', mode).objectStore('members'); },
  async all() {
    if (!this.db) return [...this.mem.values()];
    return new Promise(ok => { const r = this.tx('readonly').getAll(); r.onsuccess = () => ok(r.result || []); r.onerror = () => ok([]); });
  },
  async get(id) {
    if (!this.db) return this.mem.get(id);
    return new Promise(ok => { const r = this.tx('readonly').get(id); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
  },
  async put(m) {
    if (!this.db) { this.mem.set(m.id, m); return; }
    return new Promise((ok, no) => { const r = this.tx('readwrite').put(m); r.onsuccess = ok; r.onerror = () => no(r.error); });
  },
  async del(id) {
    if (!this.db) { this.mem.delete(id); return; }
    return new Promise(ok => { const r = this.tx('readwrite').delete(id); r.onsuccess = ok; r.onerror = ok; });
  }
};
const settings = { get(k, d) { try { return localStorage.getItem('bm-' + k) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('bm-' + k, v); } catch { } } };

/* ---------------- AI 자세 인식 (MediaPipe Pose) ---------------- */
let poser = null, poserLoading = null;
const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
async function loadPoser(onProgress) {
  if (poser) return poser;
  if (poserLoading) return poserLoading;
  poserLoading = (async () => {
    let vision, base;
    try { vision = await import('./mp/vision_bundle.mjs'); base = new URL('./mp/wasm', location.href).href; }
    catch { vision = await import(CDN + '/vision_bundle.mjs'); base = CDN + '/wasm'; }
    let buf;
    const srcs = ['./mp/pose_model.js', 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task'];
    for (const u of srcs) {
      try {
        const res = await fetch(u); if (!res.ok) throw 0;
        const b64 = u.endsWith('.js');
        const total = +res.headers.get('content-length') || (b64 ? 12530948 : 9398198);
        const rd = res.body.getReader(); const chunks = []; let got = 0;
        for (; ;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; onProgress?.(Math.min(99, Math.round(got / total * 100))); }
        buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
        if (b64) { const tx = new TextDecoder().decode(buf); const bin = atob(tx.slice(tx.indexOf('"') + 1, tx.lastIndexOf('"'))); buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i); }
        break;
      } catch { }
    }
    if (!buf) throw new Error('model');
    const fileset = { wasmLoaderPath: base + '/vision_wasm_internal.js', wasmBinaryPath: base + '/vision_wasm_internal.wasm' };
    const mk = d => vision.PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetBuffer: buf, delegate: d }, runningMode: 'IMAGE', numPoses: 1, minPoseDetectionConfidence: 0.4 });
    try { poser = await mk('GPU'); } catch { poser = await mk('CPU'); }
    return poser;
  })();
  try { return await poserLoading; } catch (e) { poserLoading = null; throw e; }
}

// MediaPipe 결과 → 이름 붙은 점 (좌/우는 회원 기준)
const MP = { nose: 0, ear: [7, 8], sh: [11, 12], hip: [23, 24], knee: [25, 26], ank: [27, 28], heel: [29, 30], toe: [31, 32] };
function toPoints(lm, view) {
  const P = i => ({ x: lm[i].x, y: lm[i].y });
  const pts = {};
  const pair = (k, a, b) => {
    let p = [P(a), P(b)].sort((u, v) => u.x - v.x); // 화면 왼쪽부터
    // 정면: 회원 왼쪽 = 화면 오른쪽 / 뒷모습: 회원 왼쪽 = 화면 왼쪽
    if (view === 'front') { pts[k + 'L'] = p[1]; pts[k + 'R'] = p[0]; } else { pts[k + 'L'] = p[0]; pts[k + 'R'] = p[1]; }
  };
  const avg = (k, a, b) => {
    const va = lm[a].visibility ?? 1, vb = lm[b].visibility ?? 1, w = va + vb || 1;
    pts[k] = { x: (lm[a].x * va + lm[b].x * vb) / w, y: (lm[a].y * va + lm[b].y * vb) / w };
  };
  if (view === 'side') {
    pts.nose = P(0);
    for (const k of ['ear', 'sh', 'hip', 'knee', 'ank', 'heel', 'toe']) avg(k, ...MP[k]);
  } else {
    if (view === 'front') pts.nose = P(0);
    const keys = view === 'front' ? ['ear', 'sh', 'hip', 'knee', 'ank'] : ['ear', 'sh', 'hip', 'knee', 'ank', 'heel'];
    for (const k of keys) pair(k, ...MP[k]);
  }
  return pts;
}
const PT_LABEL = { nose: '코', ear: '귀', sh: '어깨', hip: '골반', knee: '무릎', ank: '발목', heel: '뒤꿈치', toe: '발끝' };
const ptLabel = k => { const b = k.replace(/[LR]$/, ''); const s = k.endsWith('L') && k !== b ? '왼' : k.endsWith('R') && k !== b ? '오' : ''; return (s ? s + ' ' : '') + (PT_LABEL[b] || k); };

/* ---------------- 지표 정의 ---------------- */
const ITEMS = {
  shoulder: { name: '어깨 높이', view: 'front', part: 'shoulder', unit: '°', t: [1.2, 2.5] },
  pelvis: { name: '골반 높이', view: 'front', part: 'pelvis', unit: '°', t: [1.2, 2.5] },
  head: { name: '머리 기울기', view: 'front', part: 'neck', unit: '°', t: [2, 4] },
  shift: { name: '몸 중심 쏠림', view: 'front', part: 'pelvis', unit: '%', t: [4, 8] },
  kneeL: { name: '왼쪽 무릎 정렬', view: 'front', part: 'knee', unit: '°', t: [4, 8] },
  kneeR: { name: '오른쪽 무릎 정렬', view: 'front', part: 'knee', unit: '°', t: [4, 8] },
  fhead: { name: '거북목(머리 앞 쏠림)', view: 'side', part: 'neck', unit: '°', t: [10, 18] },
  trunk: { name: '상체 앞뒤 기울기', view: 'side', part: 'shoulder', unit: '%', t: [6, 11], signed: true },
  pfwd: { name: '골반 앞 밀림', view: 'side', part: 'pelvis', unit: '%', t: [7, 12], signed: true },
  plumb: { name: '귀·발목 수직선', view: 'side', part: 'pelvis', unit: '°', t: [4, 7], signed: true },
  kflex: { name: '무릎 굽힘', view: 'side', part: 'knee', unit: '°', t: [5, 10], signed: true },
  scapB: { name: '견갑·어깨 높이(뒤)', view: 'back', part: 'shoulder', unit: '°', t: [1.2, 2.5] },
  pelvisB: { name: '골반 높이(뒤)', view: 'back', part: 'pelvis', unit: '°', t: [1.2, 2.5] },
  leanB: { name: '상체 좌우 기울기', view: 'back', part: 'pelvis', unit: '°', t: [2, 4] },
  heelL: { name: '왼쪽 발뒤꿈치 정렬', view: 'back', part: 'foot', unit: '°', t: [4, 8] },
  heelR: { name: '오른쪽 발뒤꿈치 정렬', view: 'back', part: 'foot', unit: '°', t: [4, 8] }
};
const deg = r => r * 180 / Math.PI;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const r1 = v => Math.round(v * 10) / 10;
function tilt(a, b) { return deg(Math.atan2(Math.abs(a.y - b.y), Math.abs(a.x - b.x))); }
// 무릎이 엉덩이-발목 선에서 벗어난 각도와 방향(+ : 화면 x 양의 방향)
function kneeDev(h, k, a) {
  const v1 = { x: h.x - k.x, y: h.y - k.y }, v2 = { x: a.x - k.x, y: a.y - k.y };
  const ang = deg(Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1)))));
  const t = (k.y - h.y) / ((a.y - h.y) || 1e-6); const lineX = h.x + (a.x - h.x) * t;
  return { a: 180 - ang, dir: Math.sign(k.x - lineX) };
}
// 점 좌표(0~1)를 픽셀로
const px = (pts, w, h) => Object.fromEntries(Object.entries(pts).map(([k, p]) => [k, { x: p.x * w, y: p.y * h }]));

function computeView(view, ptsN, w, h) {
  const p = px(ptsN, w, h), out = {};
  const side = s => s === 'L' ? '왼쪽' : '오른쪽';
  if (view === 'front') {
    const higher = (k) => p[k + 'L'].y < p[k + 'R'].y ? 'L' : 'R';
    let v = tilt(p.shL, p.shR), s = higher('sh');
    out.shoulder = { v, desc: `${side(s)} 어깨가 더 높습니다.`, pat: 'shoulderDiff', side: s };
    v = tilt(p.hipL, p.hipR); s = higher('hip');
    out.pelvis = { v, desc: `${side(s)} 골반이 더 높습니다.`, pat: 'pelvisDiff', side: s };
    v = tilt(p.earL, p.earR); s = p.earL.y > p.earR.y ? 'L' : 'R';
    out.head = { v, desc: v < ITEMS.head.t[0] ? '머리가 똑바로 서 있습니다.' : `머리가 ${side(s)}으로 기울어 있습니다.`, pat: 'headTilt', side: s };
    const sw = Math.abs(p.shL.x - p.shR.x) || 1, ms = mid(p.shL, p.shR), ma = mid(p.ankL, p.ankR);
    const d = (ms.x - ma.x) / sw * 100; s = d > 0 ? 'L' : 'R'; // 정면: 화면 오른쪽(+x) = 회원 왼쪽
    out.shift = { v: Math.abs(d), desc: `상체가 ${side(s)}으로 쏠려 있습니다(어깨 너비 대비).`, pat: 'shift', side: s };
    for (const S of ['L', 'R']) {
      const k = kneeDev(p['hip' + S], p['knee' + S], p['ank' + S]);
      const out_ = S === 'L' ? 1 : -1; // 정면에서 바깥쪽 방향
      const valgus = k.dir * out_ < 0;
      out['knee' + S] = { v: k.a, desc: k.a < ITEMS.kneeL.t[0] ? '엉덩이·무릎·발목이 거의 일직선입니다.' : valgus ? '무릎이 안쪽으로 모이는 경향(X다리)이 보입니다.' : '무릎이 바깥으로 벌어지는 경향(O다리)이 보입니다.', pat: valgus ? 'kneeValgus' : 'kneeVarus', side: S };
    }
  }
  if (view === 'side') {
    const dir = Math.sign(p.toe.x - p.heel.x) || Math.sign(p.nose.x - p.ear.x) || 1; // 앞쪽 방향
    const fa = deg(Math.atan2((p.ear.x - p.sh.x) * dir, p.sh.y - p.ear.y));
    out.fhead = { v: Math.max(0, fa), desc: fa < ITEMS.fhead.t[0] ? '귀가 어깨 위에 잘 놓여 있습니다.' : '귀가 어깨보다 앞으로 나와 있습니다. 목·어깨 부담이 커지기 쉬운 자세입니다.', pat: 'fhead' };
    const tr = (p.sh.x - p.hip.x) * dir / ((p.hip.y - p.sh.y) || 1) * 100;
    out.trunk = { v: tr, desc: Math.abs(tr) < ITEMS.trunk.t[0] ? '상체가 골반 위에 잘 쌓여 있습니다.' : tr < 0 ? '상체가 골반보다 뒤로 젖혀져 있습니다.' : '상체가 골반보다 앞으로 숙여져 있습니다.', pat: tr < 0 ? 'trunkBack' : 'trunkFwd' };
    const pf = (p.hip.x - p.ank.x) * dir / ((p.ank.y - p.hip.y) || 1) * 100;
    out.pfwd = { v: pf, desc: Math.abs(pf) < ITEMS.pfwd.t[0] ? '골반이 발목 위에 잘 놓여 있습니다.' : pf > 0 ? '골반이 발목보다 앞으로 밀려 있습니다.' : '골반이 발목보다 뒤로 빠져 있습니다.', pat: pf > 0 ? 'pelvisFwd' : 'pelvisBack' };
    const pl = deg(Math.atan2((p.ear.x - p.ank.x) * dir, p.ank.y - p.ear.y));
    out.plumb = { v: pl, desc: Math.abs(pl) < ITEMS.plumb.t[0] ? '귀와 발목이 거의 수직선 위에 있습니다.' : pl > 0 ? '몸 전체가 앞으로 기울어 있습니다.' : '몸 전체가 뒤로 기울어 있습니다.', pat: 'lean' };
    const k = kneeDev(p.hip, p.knee, p.ank); const flex = k.dir * dir > 0;
    out.kflex = { v: flex ? k.a : -k.a, desc: k.a < ITEMS.kflex.t[0] ? '서 있을 때 무릎이 잘 펴져 있습니다.' : flex ? '서 있을 때 무릎이 굽어 있습니다.' : '무릎이 뒤로 젖혀져(과신전) 있습니다.', pat: flex ? 'kneeFlex' : 'kneeHyper' };
  }
  if (view === 'back') {
    const higher = (k) => p[k + 'L'].y < p[k + 'R'].y ? 'L' : 'R';
    let v = tilt(p.shL, p.shR), s = higher('sh');
    out.scapB = { v, desc: `뒤에서 볼 때 ${side(s)} 어깨가 더 높습니다.`, pat: 'shoulderDiff', side: s };
    v = tilt(p.hipL, p.hipR); s = higher('hip');
    out.pelvisB = { v, desc: `뒤에서 볼 때 ${side(s)} 골반이 더 높습니다.`, pat: 'pelvisDiff', side: s };
    const ms = mid(p.shL, p.shR), mh = mid(p.hipL, p.hipR);
    const la = deg(Math.atan2(ms.x - mh.x, mh.y - ms.y)); s = la > 0 ? 'R' : 'L'; // 뒷모습: 화면 오른쪽 = 회원 오른쪽
    out.leanB = { v: Math.abs(la), desc: Math.abs(la) < ITEMS.leanB.t[0] ? '상체가 골반 위에 곧게 서 있습니다.' : `상체가 ${side(s)}으로 기울어 있습니다.`, pat: 'shift', side: s };
    for (const S of ['L', 'R']) {
      const a = p['ank' + S], hl = p['heel' + S];
      const dx = a.x - hl.x, ang = deg(Math.atan2(Math.abs(dx), (hl.y - a.y) || 1e-6));
      const toMid = S === 'L' ? 1 : -1; // 뒷모습: 왼발은 화면 왼쪽, 몸 중심은 +x
      const inward = dx * toMid > 0;
      out['heel' + S] = { v: ang, desc: ang < ITEMS.heelL.t[0] ? '뒤꿈치가 곧게 서 있습니다.' : inward ? '발뒤꿈치가 안쪽으로 무너지는 경향이 있습니다.' : '발뒤꿈치가 바깥으로 기우는 경향이 있습니다.', pat: inward ? 'heelIn' : 'heelOut', side: S };
    }
  }
  return out;
}

function status(key, v) { const t = ITEMS[key].t, a = Math.abs(v); return a < t[0] ? 'ok' : a < t[1] ? 'warn' : 'bad'; }
function itemScore(key, v) {
  const [t1, t2] = ITEMS[key].t, a = Math.abs(v);
  if (a <= t1) return 100 - 10 * a / t1;
  if (a <= t2) return 90 - 30 * (a - t1) / (t2 - t1);
  return Math.max(15, 60 - 45 * Math.min(1, (a - t2) / t2));
}
const ST = { ok: ['정상', 't-ok', 'var(--ok)'], warn: ['주의', 't-warn', 'var(--warn)'], bad: ['위험', 't-bad', 'var(--bad)'] };
function grade(s) { return s >= 90 ? 'A' : s >= 78 ? 'B' : s >= 62 ? 'C' : 'D'; }
const GRADE_TXT = { A: '바른 자세 · 지금처럼 유지', B: '가벼운 불균형 · 관리 시작', C: '불균형 뚜렷 · 집중 관리 필요', D: '불균형 심함 · 집중 관리와 전문 상담 권장' };
const GRADE_COL = { A: 'var(--ok)', B: '#9bd35a', C: 'var(--warn)', D: 'var(--bad)' };
function strictScore(list) {
  if (!list.length) return null;
  const avg = list.reduce((s, i) => s + i.score, 0) / list.length;
  const pen = list.reduce((s, i) => s + (i.st === 'warn' ? 3 : i.st === 'bad' ? 6 : 0), 0);
  return Math.max(0, Math.min(100, Math.round(avg - pen)));
}
function summarize(test) {
  const list = [];
  for (const v of Object.keys(VIEWS)) {
    const d = test.views[v]; if (!d) continue;
    const r = computeView(v, d.pts, d.w, d.h);
    for (const [k, o] of Object.entries(r)) list.push({ key: k, ...ITEMS[k], ...o, st: status(k, o.v), score: itemScore(k, o.v) });
  }
  const total = strictScore(list);
  const byView = Object.fromEntries(Object.keys(VIEWS).map(v => { const l = list.filter(i => i.view === v); const p = l.reduce((s, i) => s + (i.st === 'warn' ? 2 : i.st === 'bad' ? 5 : 0), 0); return [v, l.length ? Math.max(0, Math.round(l.reduce((s, i) => s + i.score, 0) / l.length - p)) : null]; }));
  const counts = { ok: 0, warn: 0, bad: 0 }; list.forEach(i => counts[i.st]++);
  const prio = list.filter(i => i.st !== 'ok').map(i => ({ ...i, pct: Math.min(99, Math.round(Math.abs(i.v) / (i.t[1] * 1.3) * 100)) })).sort((a, b) => b.pct - a.pct).slice(0, 3);
  // 자세 패턴 (같은 패턴은 더 나쁜 상태로 묶음)
  const pats = new Map();
  for (const i of list) if (i.st !== 'ok') { const cur = pats.get(i.pat); if (!cur || (cur.st === 'warn' && i.st === 'bad')) pats.set(i.pat, { key: i.pat, st: i.st }); }
  const patterns = [...pats.values()].filter(p => PAT[p.key]).sort((a, b) => (b.st === 'bad') - (a.st === 'bad'));
  return { list, total, grade: total == null ? '-' : grade(total), byView, counts, prio, patterns };
}
const fmtV = i => (i.signed && i.v > 0 ? '+' : '') + r1(i.v) + i.unit;

/* ---------------- 자세 패턴: 근육·운동 ---------------- */
const PAT = {
  heelIn: { t: '발뒤꿈치가 안쪽으로 무너지는 경향', tight: ['비복근', '비골근'], weak: ['후경골근', '발 아치 근육'], eff: '발목이 안쪽으로 꺾이면서 무릎과 골반까지 안쪽으로 돌아가는 연쇄 부담이 생깁니다.', risk: ['족저근막염', '평발 진행', '아킬레스건 부담', '무릎 안쪽 부담'], rel: ['종아리 스트레칭'], str: ['숏풋(발 아치 세우기) 10초 × 10회', '카프 레이즈 15회 × 3세트(발목 정렬 유지)'], hab: ['쿠션·지지력 있는 신발'] },
  heelOut: { t: '발뒤꿈치가 바깥으로 기우는 경향', tight: ['후경골근', '비복근'], weak: ['비골근'], eff: '체중이 발 바깥쪽으로 실려 발목을 자주 접질릴 수 있습니다.', risk: ['발목 염좌 반복', '발 바깥쪽 통증', 'O다리 경향'], rel: ['종아리·발바닥 마사지볼 1분'], str: ['밴드 발목 바깥으로 밀기 15회 × 3세트', '한 발 서기 30초 × 3세트'], hab: ['신발 바깥쪽 닳음 확인'] },
  shift: { t: '몸이 한쪽으로 쏠린 자세', tight: ['쏠린 쪽 요방형근'], weak: ['중둔근'], eff: '한쪽 다리로 버티는 습관이 굳어 좌우 근력 차이가 점점 커집니다.', risk: ['한쪽 허리·골반 통증', '한쪽 무릎·발목 부담'], rel: ['옆구리 스트레칭 30초'], str: ['스플릿 스쿼트(약한 쪽 먼저, 같은 횟수)', '한 다리 서기 30초'], hab: ['양발에 체중 고르게 싣고 서기'] },
  kneeFlex: { t: '서 있을 때 무릎이 굽는 경향', tight: ['햄스트링', '종아리'], weak: ['대퇴사두근', '대둔근'], eff: '무릎 앞쪽에 계속 하중이 걸려 허벅지 앞이 쉽게 지칩니다.', risk: ['무릎 앞쪽 통증', '슬개골 부담', '허리 보상 굽힘'], rel: ['햄스트링·종아리 스트레칭'], str: ['레그 익스텐션 12회 × 3세트', '박스 스쿼트 12회 × 3세트'], hab: ['서 있을 때 무릎 끝까지 펴는 것 의식하기'] },
  kneeHyper: { t: '무릎이 뒤로 젖혀지는 경향(과신전)', tight: ['대퇴사두근', '비복근'], weak: ['햄스트링', '슬와근'], eff: '무릎 인대와 관절 뒤쪽에 스트레스가 쌓입니다.', risk: ['무릎 뒤쪽 통증', '십자인대 부담', '골반 앞 기울기'], rel: ['허벅지 앞 폼롤러 1분'], str: ['햄스트링 컬 12회 × 3세트', '루마니안 데드리프트 10회 × 3세트'], hab: ['무릎을 잠그고 서지 않기'] },
  kneeVarus: { t: '무릎 사이가 벌어지는 경향(O다리)', tight: ['대퇴근막장근', '장경인대 주변'], weak: ['내전근'], eff: '체중이 무릎 안쪽 연골에 더 실립니다.', risk: ['무릎 안쪽 관절 부담', '발목 바깥 불안정'], rel: ['허벅지 바깥 폼롤러'], str: ['볼 끼우고 브릿지 15회 × 3세트', '와이드 스쿼트 12회 × 3세트'], hab: ['통증이 있으면 전문 의료진 확인'] },
  kneeValgus: { t: '무릎이 안쪽으로 모이는 경향(X다리)', tight: ['내전근', '대퇴근막장근'], weak: ['중둔근', '대둔근'], eff: '무릎이 안쪽으로 꺾이며 인대와 슬개골에 비틀림 부담이 생깁니다.', risk: ['무릎 안쪽 통증', '슬개골 통증', '전방십자인대 부상 위험'], rel: ['내전근 스트레칭'], str: ['밴드 클램쉘 15회 × 3세트', '밴드 몬스터 워크 10걸음 × 3세트'], hab: ['스쿼트할 때 무릎이 발끝 방향을 향하게'] },
  shoulderDiff: { t: '좌우 어깨 높이 차이', tight: ['높은 쪽 상부 승모근', '견갑거근'], weak: ['낮은 쪽 하부 승모근', '전거근'], eff: '한쪽 목·어깨 근육만 계속 긴장해 좌우 피로가 다르게 쌓입니다.', risk: ['한쪽 목·어깨 결림', '긴장성 두통', '차이가 계속되면 척추측만 여부 확인 필요'], rel: ['높은 쪽 목·어깨 옆 스트레칭'], str: ['원암 덤벨 로우 12회 × 3세트(약한 쪽 먼저)', '벽 슬라이드 12회 × 2세트'], hab: ['가방을 한쪽으로만 메지 않기'] },
  pelvisDiff: { t: '좌우 골반 높이 차이', tight: ['높은 쪽 요방형근'], weak: ['반대쪽 중둔근'], eff: '한쪽 다리와 허리에 체중이 더 실려 좌우 길이와 힘이 달라집니다.', risk: ['허리 통증', '고관절 불편', '한쪽 무릎·발목 부담', '차이가 계속되면 척추측만·다리 길이 차이 확인 필요'], rel: ['옆구리(요방형근) 스트레칭'], str: ['사이드 플랭크 좌우 30초 × 3세트', '밴드 사이드 워크 10걸음 × 3세트', '스텝업 좌우 10회 × 3세트'], hab: ['짝다리·다리 꼬기 줄이기', '차이가 크면 전문 의료진 확인'] },
  headTilt: { t: '머리가 한쪽으로 기운 자세', tight: ['기운 쪽 흉쇄유돌근', '상부 승모근'], weak: ['반대쪽 목 옆 근육'], eff: '목 옆 근육이 한쪽만 계속 긴장합니다.', risk: ['목 결림', '턱관절 불편', '두통'], rel: ['반대쪽 목 옆 스트레칭 30초'], str: ['턱 당기기(친 턱) 10회 × 3세트'], hab: ['모니터를 정면에 두기'] },
  fhead: { t: '머리가 앞으로 나온 자세(거북목)', tight: ['후두하근', '흉쇄유돌근', '상부 승모근'], weak: ['심부 목굴곡근', '하부 승모근'], eff: '머리 무게가 앞으로 실려 목 뒤 근육이 계속 버팁니다.', risk: ['목·어깨 통증', '긴장성 두통', '일자목·목디스크 부담'], rel: ['목 뒤·옆 스트레칭 30초', '가슴 앞 스트레칭'], str: ['턱 당기기(친 턱) 10회 × 3세트', '폼롤러 흉추 신전 10회 × 2세트', 'Y-레이즈(하부 승모근) 12회 × 3세트'], hab: ['모니터는 눈높이, 휴대폰은 들어서 보기'] },
  trunkBack: { t: '상체가 뒤로 젖혀진 자세', tight: ['척추기립근'], weak: ['복직근', '복사근'], eff: '허리 뒤쪽 관절에 압박이 몰립니다.', risk: ['허리 통증', '척추 뒤쪽 관절 부담'], rel: ['무릎 당겨 허리 스트레칭'], str: ['데드버그 좌우 10회 × 3세트', '버드독 좌우 10회 × 3세트'], hab: ['갈비뼈를 골반 위에 쌓는 느낌으로 서기'] },
  trunkFwd: { t: '상체가 앞으로 숙여진 자세', tight: ['대흉근', '복직근'], weak: ['척추기립근', '중·하부 승모근'], eff: '등이 굽고 어깨가 말리기 쉽습니다.', risk: ['등 통증', '라운드숄더', '호흡이 얕아짐'], rel: ['가슴 스트레칭', '폼롤러 흉추 신전'], str: ['백 익스텐션 12회 × 3세트', '페이스 풀 15회 × 3세트'], hab: ['앉을 때 등받이에 등 붙이기'] },
  pelvisFwd: { t: '골반이 앞으로 밀린 자세', tight: ['햄스트링'], weak: ['대둔근', '복부 코어'], eff: '골반이 발보다 앞으로 나가며 허리 아래쪽과 고관절 앞에 부담이 갑니다.', risk: ['허리 통증', '고관절 앞쪽 불편', '무릎 과신전 경향'], rel: ['햄스트링 스트레칭'], str: ['힙 브릿지 15회 × 3세트', '플랭크 30~45초 × 3세트'], hab: ['골반을 내밀고 기대어 서지 않기'] },
  pelvisBack: { t: '골반이 뒤로 빠진 자세', tight: ['고관절 굴곡근'], weak: ['대둔근', '복부 코어'], eff: '엉덩이가 뒤로 빠지며 허리가 과하게 꺾일 수 있습니다.', risk: ['허리 통증', '골반 앞 기울기 경향'], rel: ['고관절 앞 스트레칭(런지 자세)'], str: ['힙 브릿지 15회 × 3세트', '데드버그 10회 × 3세트'], hab: ['엉덩이를 살짝 조이고 서기'] },
  lean: { t: '몸 전체가 앞뒤로 기운 자세', tight: [], weak: ['복부 코어'], eff: '균형을 잡느라 종아리와 허리가 계속 긴장합니다.', risk: ['종아리 피로', '허리 피로', '균형 저하'], rel: [], str: ['플랭크 30~45초 × 3세트'], hab: ['벽에 기대 바르게 서기 1분 × 3회'] }
};

/* ---------------- 근육 그림 ---------------- */
const REG = {
  front: { neckF: [[60, 44, 6, 4]], chest: [[48, 62, 10, 7], [72, 62, 10, 7]], abs: [[60, 92, 9, 17]], hipF: [[47, 116, 6, 6], [73, 116, 6, 6]], quad: [[47, 148, 7, 20], [73, 148, 7, 20]], adduct: [[55, 142, 3, 13], [65, 142, 3, 13]], shin: [[48, 205, 5, 16], [72, 205, 5, 16]] },
  back: { trapU: [[47, 46, 10, 5], [73, 46, 10, 5]], trapM: [[51, 70, 7, 10], [69, 70, 7, 10]], erector: [[56, 98, 3.5, 15], [64, 98, 3.5, 15]], glute: [[50, 124, 10, 9], [70, 124, 10, 9]], ham: [[48, 155, 8, 18], [72, 155, 8, 18]], calf: [[48, 202, 7, 14], [72, 202, 7, 14]] }
};
const MUS_REG = [['neckF', ['흉쇄유돌근', '심부 목굴곡근', '목 옆']], ['chest', ['대흉근']], ['abs', ['복직근', '복사근', '복부 코어']], ['hipF', ['고관절 굴곡근', '대퇴근막장근', '장경인대']], ['quad', ['대퇴사두근']], ['adduct', ['내전근']], ['shin', ['후경골근', '비골근', '발 아치']], ['trapU', ['상부 승모근', '견갑거근', '후두하근']], ['trapM', ['하부 승모근', '중·하부 승모근', '전거근']], ['erector', ['척추기립근', '요방형근']], ['glute', ['대둔근', '중둔근']], ['ham', ['햄스트링', '슬와근']], ['calf', ['비복근', '종아리']]];
function bodySvg(side, marks) {
  const body = `<circle cx="60" cy="20" r="12"/><rect x="55" y="30" width="10" height="10" rx="3"/><path d="M36 44 Q60 36 84 44 L82 128 Q60 134 38 128 Z"/><rect x="22" y="46" width="12" height="70" rx="6" transform="rotate(8 28 46)"/><rect x="86" y="46" width="12" height="70" rx="6" transform="rotate(-8 92 46)"/><rect x="39" y="124" width="18" height="108" rx="8"/><rect x="63" y="124" width="18" height="108" rx="8"/>`;
  const els = Object.entries(REG[side]).map(([k, es]) => marks[k] ? es.map(([x, y, rx, ry]) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${marks[k] === 'tight' ? '#ef5b5b' : '#5b8def'}" opacity=".9"/>`).join('') : '').join('');
  return `<svg viewBox="0 0 120 240" width="100%" style="max-width:110px"><g fill="#4a4a4a">${body}</g>${els}</svg>`;
}
function muscleMarks(patterns) {
  const m = {};
  for (const p of patterns) for (const [kind, arr] of [['weak', PAT[p.key].weak], ['tight', PAT[p.key].tight]])
    for (const mu of arr) for (const [reg, kws] of MUS_REG) if (kws.some(k => mu.includes(k))) m[reg] = m[reg] === 'tight' ? 'tight' : kind;
  return m;
}

/* ---------------- 그리기 ---------------- */
const BONES = {
  front: [['earL', 'earR'], ['shL', 'shR'], ['shL', 'hipL'], ['shR', 'hipR'], ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankL'], ['hipR', 'kneeR'], ['kneeR', 'ankR']],
  side: [['ear', 'sh'], ['sh', 'hip'], ['hip', 'knee'], ['knee', 'ank'], ['ank', 'heel'], ['heel', 'toe'], ['ank', 'toe']],
  back: [['shL', 'shR'], ['shL', 'hipL'], ['shR', 'hipR'], ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankL'], ['hipR', 'kneeR'], ['kneeR', 'ankR'], ['ankL', 'heelL'], ['ankR', 'heelR']]
};
function drawPose(cv, img, view, pts, opt = {}) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d'); c.drawImage(img, 0, 0, W, H);
  if (!pts) return;
  const P = k => ({ x: pts[k].x * W, y: pts[k].y * H });
  const lw = Math.max(2, W / 260);
  // 기준 수직선
  let base;
  if (view === 'side') base = P('ank'); else base = mid(P('ankL'), P('ankR'));
  c.setLineDash([lw * 4, lw * 3]); c.strokeStyle = '#4fd1ff'; c.lineWidth = lw;
  c.beginPath(); c.moveTo(base.x, 0); c.lineTo(base.x, H); c.stroke();
  // 수평 기준선 (어깨/골반)
  if (view !== 'side') {
    c.strokeStyle = '#ffffff55';
    for (const k of ['sh', 'hip']) { const y = Math.min(P(k + 'L').y, P(k + 'R').y); c.beginPath(); c.moveTo(Math.min(P(k + 'L').x, P(k + 'R').x) - W * .06, y); c.lineTo(Math.max(P(k + 'L').x, P(k + 'R').x) + W * .06, y); c.stroke(); }
  }
  c.setLineDash([]);
  c.strokeStyle = '#ffd23f'; c.lineWidth = lw * 1.3; c.lineCap = 'round';
  for (const [a, b] of BONES[view]) { if (!pts[a] || !pts[b]) continue; const A = P(a), B = P(b); c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y); c.stroke(); }
  const r = Math.max(4, W / 110) * (opt.edit ? 1.6 : 1);
  for (const k of Object.keys(pts)) {
    if (k === 'nose' && view !== 'side' && !opt.edit) continue;
    const p = P(k); c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2);
    c.fillStyle = k === opt.active ? '#fff' : /L$/.test(k) ? '#f26a2e' : /R$/.test(k) ? '#4cc38a' : '#f26a2e'; c.fill();
    c.lineWidth = lw * .8; c.strokeStyle = '#000a'; c.stroke();
    if (opt.edit) { c.font = `600 ${Math.round(r * 2)}px Pretendard,sans-serif`; c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = r * .5; const t = ptLabel(k); c.strokeText(t, p.x + r * 1.4, p.y - r); c.fillText(t, p.x + r * 1.4, p.y - r); }
  }
}
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
async function fileToData(file, max = 1100) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url); const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .85);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------------- 화면: 처음 ---------------- */
let route = { name: 'home' };
function go(r) { route = r; render(); window.scrollTo(0, 0); }
async function render() {
  if (route.name === 'home') return viewHome();
  if (route.name === 'member') return viewMember(route.id);
  if (route.name === 'capture') return viewCapture(route.id);
  if (route.name === 'result') return viewResult(route.id, route.tid);
}
function memberLine(m) { return `${m.gender === 'M' ? '남' : '여'} · ${m.age}세 · ${m.height}cm`; }

async function viewHome() {
  const ms = (await Store.all()).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  app.innerHTML = `
  <div class="grid2" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));align-items:start">
    <section class="panel">
      <h2>새 회원 검사</h2>
      <form id="newm" class="row" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
        <label style="grid-column:1/-1">이름<input name="name" required maxlength="20" placeholder="회원 이름"></label>
        <label>성별<select name="gender"><option value="F">여</option><option value="M">남</option></select></label>
        <label>나이<input name="age" type="number" min="5" max="100" required inputmode="numeric"></label>
        <label>키(cm)<input name="height" type="number" min="100" max="220" required inputmode="numeric"></label>
        <label>연락처 뒷자리(선택)<input name="phone" maxlength="4" inputmode="numeric"></label>
        <button class="pri" style="grid-column:1/-1">등록하고 사진 찍기</button>
      </form>
      <p class="mute" style="font-size:13px;margin:12px 0 0">정면·옆모습·뒷모습 사진 3장을 올리면 AI가 관절 위치를 찾고 자세 점수를 계산합니다. 점 위치는 손으로 고칠 수 있어요.</p>
    </section>
    <section class="panel">
      <div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">회원 목록 <span class="mute" style="font-size:14px">${ms.length}명</span></h2></div>
      <input id="q" placeholder="이름으로 찾기" style="margin-bottom:8px">
      <div class="memlist" id="ml"></div>
    </section>
  </div>`;
  const draw = q => {
    const f = ms.filter(m => !q || m.name.includes(q));
    $('#ml').innerHTML = f.length ? f.map(m => {
      const last = m.tests?.[m.tests.length - 1]; const g = last ? summarize(last) : null;
      return `<div class="m" data-id="${esc(m.id)}" tabindex="0">${g ? `<span class="gbadge g${g.grade}">${g.grade}</span>` : '<span class="gbadge mute">-</span>'}<div style="flex:1"><b>${esc(m.name)}</b> <span class="mute" style="font-size:13px">${esc(memberLine(m))}${m.phone ? ' · ' + esc(m.phone) : ''}</span><div class="mute" style="font-size:12.5px">${last ? `최근 검사 ${esc(last.date)} · ${g.total}점 · 검사 ${m.tests.length}회` : '검사 기록 없음'}</div></div><span class="mute">›</span></div>`;
    }).join('') : `<p class="mute">${q ? '찾는 회원이 없어요.' : '아직 등록된 회원이 없어요. 왼쪽에서 첫 회원을 등록하세요.'}</p>`;
  };
  draw('');
  $('#q').oninput = e => draw(e.target.value.trim());
  $('#ml').onclick = e => { const d = e.target.closest('.m'); if (d) go({ name: 'member', id: d.dataset.id }); };
  $('#ml').onkeydown = e => { if (e.key === 'Enter') { const d = e.target.closest('.m'); if (d) go({ name: 'member', id: d.dataset.id }); } };
  $('#newm').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    const m = { id: uid(), name: f.get('name').trim(), gender: f.get('gender'), age: +f.get('age'), height: +f.get('height'), phone: f.get('phone').trim(), tests: [], updated: Date.now() };
    await Store.put(m); go({ name: 'capture', id: m.id });
  };
}

/* ---------------- 화면: 회원 이력 ---------------- */
async function viewMember(id) {
  const m = await Store.get(id); if (!m) return go({ name: 'home' });
  const rows = m.tests.map((t, i) => ({ t, s: summarize(t), i })).reverse();
  app.innerHTML = `
  <section class="panel">
    <div class="row" style="justify-content:space-between;margin-bottom:14px">
      <div><h2 style="margin:0">${esc(m.name)} 님</h2><div class="mute" style="font-size:13px">${esc(memberLine(m))} · 검사 ${m.tests.length}회</div></div>
      <div class="row"><button class="ghost sm" id="edm">정보 수정</button><button class="pri" id="re">${m.tests.length ? '이 회원 재검사' : '첫 검사 시작'}</button></div>
    </div>
    ${rows.length ? `<div style="overflow-x:auto"><table><thead><tr><th>검사일</th><th>등급</th><th>점수</th><th>변화</th><th>주요 항목</th><th></th></tr></thead><tbody>
    ${rows.map(({ t, s, i }) => {
      const prev = m.tests[i - 1] ? summarize(m.tests[i - 1]).total : null; const ch = prev == null ? '-' : (s.total - prev > 0 ? '+' : '') + (s.total - prev);
      return `<tr><td>${esc(t.date)}</td><td><span class="gbadge g${s.grade}">${s.grade}</span></td><td><b>${s.total}</b>점</td><td style="color:${prev == null ? 'inherit' : s.total >= prev ? 'var(--ok)' : 'var(--bad)'}">${ch}</td><td>${esc(s.prio.map(p => p.name).slice(0, 2).join(', ') || '특이사항 없음')}</td><td style="text-align:right;white-space:nowrap"><button class="sm" data-r="${esc(t.id)}">결과지 보기</button> <button class="sm ghost" data-d="${esc(t.id)}" aria-label="검사 삭제">삭제</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="mute">아직 검사 기록이 없어요.</p>'}
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="ghost sm" id="delm" style="color:var(--bad)">회원 삭제</button></div>
  </section>`;
  $('#re').onclick = () => go({ name: 'capture', id });
  app.onclick = null;
  $('table')?.addEventListener('click', async e => {
    const r = e.target.closest('[data-r]'), d = e.target.closest('[data-d]');
    if (r) go({ name: 'result', id, tid: r.dataset.r });
    if (d && await ask('이 검사 기록을 삭제할까요? 되돌릴 수 없어요.')) { m.tests = m.tests.filter(t => t.id !== d.dataset.d); await Store.put(m); render(); }
  });
  $('#delm').onclick = async () => { if (await ask(`${m.name} 님의 모든 기록을 삭제할까요? 되돌릴 수 없어요.`)) { await Store.del(id); go({ name: 'home' }); } };
  $('#edm').onclick = () => editMember(m);
}
function ask(msg) {
  return new Promise(ok => {
    const d = document.createElement('div'); d.className = 'modal';
    d.innerHTML = `<div><p style="margin-top:0">${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="ghost" data-v="0">취소</button><button class="pri" data-v="1">확인</button></div></div>`;
    d.onclick = e => { const b = e.target.closest('[data-v]'); if (b || e.target === d) { d.remove(); ok(b?.dataset.v === '1'); } };
    document.body.append(d); d.querySelector('[data-v="1"]').focus();
  });
}
function editMember(m) {
  const d = document.createElement('div'); d.className = 'modal';
  d.innerHTML = `<div><h2>회원 정보 수정</h2><form style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <label style="grid-column:1/-1">이름<input name="name" value="${esc(m.name)}" required></label>
    <label>성별<select name="gender"><option value="F" ${m.gender === 'F' ? 'selected' : ''}>여</option><option value="M" ${m.gender === 'M' ? 'selected' : ''}>남</option></select></label>
    <label>나이<input name="age" type="number" value="${esc(m.age)}" required></label>
    <label>키(cm)<input name="height" type="number" value="${esc(m.height)}" required></label>
    <label>연락처 뒷자리<input name="phone" value="${esc(m.phone || '')}" maxlength="4"></label>
    <div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="ghost" id="cx">취소</button><button class="pri">저장</button></div></form></div>`;
  document.body.append(d);
  d.querySelector('#cx').onclick = () => d.remove();
  d.querySelector('form').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); Object.assign(m, { name: f.get('name').trim(), gender: f.get('gender'), age: +f.get('age'), height: +f.get('height'), phone: f.get('phone').trim() }); await Store.put(m); d.remove(); render(); };
}

/* ---------------- 화면: 촬영·분석 ---------------- */
async function viewCapture(id) {
  const m = await Store.get(id); if (!m) return go({ name: 'home' });
  const draft = { views: {} };
  app.innerHTML = `
  <section class="panel">
    <div class="row" style="justify-content:space-between;margin-bottom:6px">
      <div><h2 style="margin:0">${esc(m.name)} 님 사진 검사</h2><div class="mute" style="font-size:13px">${esc(memberLine(m))}</div></div>
      <div class="row"><label style="flex-direction:row">검사일<input type="date" id="dt" value="${today()}" style="width:auto"></label></div>
    </div>
    <p class="mute" style="font-size:13px;margin:4px 0 14px">촬영 팁: 몸 전체가 나오게, 카메라는 배꼽 높이에서 수평으로. 몸에 붙는 옷, 맨발, 양발은 골반 너비로 편하게. 사진을 올린 뒤 점이 어긋나 있으면 끌어서 맞춰 주세요.</p>
    <div id="ai" class="mute" style="font-size:13px;margin-bottom:10px">AI 자세 인식 준비 중…</div>
    <div class="slots">${Object.entries(VIEWS).map(([v, n]) => `
      <div class="slot" data-v="${v}">
        <div class="row" style="justify-content:space-between"><b>${n}</b><span class="mute" style="font-size:12px">${v === 'side' ? '회원 오른쪽 옆에서' : v === 'front' ? '정면에서' : '뒤에서'}</span></div>
        <div class="cv"><div class="ph">사진을 올려 주세요</div></div>
        <div class="row"><label class="btnlike" style="flex:1"><input type="file" accept="image/*" hidden><span class="pseudo">사진 올리기</span></label><button class="sm cam">카메라</button><button class="sm ghost redo" disabled>다시 인식</button></div>
        <div class="mini"></div>
      </div>`).join('')}</div>
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="ghost" id="cancel">취소</button><button class="pri" id="save" disabled>분석 완료 · 결과지 보기</button></div>
  </section>`;
  // 업로드 버튼 스타일
  app.querySelectorAll('.pseudo').forEach(s => Object.assign(s.style, { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '32px', border: '1px solid var(--or)', color: 'var(--or)', borderRadius: '8px', fontWeight: 700, fontSize: '13px', cursor: 'pointer' }));
  const ai = $('#ai');
  loadPoser(p => ai.textContent = `AI 자세 인식 준비 중… ${p}%`).then(() => ai.textContent = 'AI 자세 인식 준비 완료').catch(() => ai.innerHTML = '<span style="color:var(--bad)">AI 모델을 불러오지 못했어요. 인터넷 연결을 확인해 주세요. 점을 직접 찍어서 분석할 수는 있어요.</span>');
  $('#cancel').onclick = () => go({ name: m.tests.length ? 'member' : 'home', id });
  const refreshSave = () => { $('#save').disabled = !Object.keys(draft.views).length; };

  for (const slot of app.querySelectorAll('.slot')) {
    const v = slot.dataset.v, box = slot.querySelector('.cv'), mini = slot.querySelector('.mini');
    let img = null, cv = null, drag = null;
    const updMini = () => {
      const d = draft.views[v]; if (!d) { mini.innerHTML = ''; return; }
      const r = computeView(v, d.pts, d.w, d.h);
      mini.innerHTML = Object.entries(r).map(([k, o]) => { const st = status(k, o.v); return `<div><span>${ITEMS[k].name}</span><span><b>${fmtV({ ...ITEMS[k], v: o.v })}</b> <span class="tag ${ST[st][1]}">${ST[st][0]}</span></span></div>`; }).join('');
    };
    const redraw = (active) => { if (img && cv) drawPose(cv, img, v, draft.views[v]?.pts, { edit: true, active }); };
    const detect = async () => {
      slot.querySelector('.redo').disabled = false;
      let pts = null;
      try {
        const pl = await loadPoser(); const res = pl.detect(img);
        if (res.landmarks?.[0]) pts = toPoints(res.landmarks[0], v);
      } catch { }
      if (!pts) { pts = defaultPts(v); toast(`${VIEWS[v]}: 사람을 찾지 못했어요. 점을 직접 끌어서 맞춰 주세요.`, 4000); }
      draft.views[v] = { img: img.src, w: img.naturalWidth, h: img.naturalHeight, pts };
      redraw(); updMini(); refreshSave();
    };
    const setImage = async (dataUrl) => {
      img = await loadImg(dataUrl);
      box.innerHTML = ''; cv = document.createElement('canvas'); box.append(cv);
      drawPose(cv, img, v, null); box.insertAdjacentHTML('beforeend', '<div class="ph" style="position:absolute;inset:auto 0 8px;background:#000a">자세 인식 중…</div>');
      await detect(); box.querySelector('.ph')?.remove();
      // 점 끌기
      const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, sc: r.width }; };
      cv.onpointerdown = e => {
        const d = draft.views[v]; if (!d) return; const p = pos(e); let best = null, bd = 1e9;
        for (const [k, q] of Object.entries(d.pts)) { const dd = Math.hypot((q.x - p.x) * p.sc, (q.y - p.y) * p.sc * d.h / d.w); if (dd < bd) { bd = dd; best = k; } }
        if (bd < 30) { drag = best; cv.setPointerCapture(e.pointerId); redraw(drag); e.preventDefault(); }
      };
      cv.onpointermove = e => { if (!drag) return; const p = pos(e); draft.views[v].pts[drag] = { x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }; redraw(drag); };
      cv.onpointerup = cv.onpointercancel = () => { if (drag) { drag = null; redraw(); updMini(); } };
    };
    slot.querySelector('input[type=file]').onchange = async e => { const f = e.target.files[0]; if (f) await setImage(await fileToData(f)); e.target.value = ''; };
    slot.querySelector('.redo').onclick = () => img && detect();
    slot.querySelector('.cam').onclick = () => camera(async d => setImage(d));
  }
  $('#save').onclick = async () => {
    const t = { id: uid(), date: $('#dt').value || today(), views: draft.views, memo: '' };
    m.tests.push(t); m.tests.sort((a, b) => a.date.localeCompare(b.date)); m.updated = Date.now();
    try { await Store.put(m); } catch { toast('저장 공간이 부족해요. 오래된 검사를 지워 주세요.', 4000); return; }
    go({ name: 'result', id, tid: t.id });
  };
}
function defaultPts(v) {
  if (v === 'side') return { nose: { x: .55, y: .1 }, ear: { x: .5, y: .1 }, sh: { x: .5, y: .22 }, hip: { x: .5, y: .5 }, knee: { x: .5, y: .72 }, ank: { x: .5, y: .92 }, heel: { x: .46, y: .95 }, toe: { x: .6, y: .95 } };
  const L = v === 'front' ? .58 : .42, R = v === 'front' ? .42 : .58, f = (x, y) => ({ x, y });
  const p = { earL: f(L - .05 * Math.sign(L - .5) * -1, .1), earR: f(R, .1), shL: f(L + (L - .5) * .6, .22), shR: f(R + (R - .5) * .6, .22), hipL: f(L, .5), hipR: f(R, .5), kneeL: f(L, .72), kneeR: f(R, .72), ankL: f(L, .92), ankR: f(R, .92) };
  p.earL = f(.5 + (L - .5) * .5, .1); p.earR = f(.5 + (R - .5) * .5, .1);
  if (v === 'front') p.nose = f(.5, .11);
  if (v === 'back') { p.heelL = f(L, .96); p.heelR = f(R, .96); }
  return p;
}
async function camera(onShot) {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false }); }
  catch { toast('이 화면에서는 카메라를 쓸 수 없어요. 휴대폰·태블릿에서는 "사진 올리기"를 누르면 바로 촬영할 수 있어요.', 5000); return; }
  const d = document.createElement('div'); d.className = 'modal';
  d.innerHTML = `<div style="width:min(720px,100%)"><video autoplay playsinline muted style="width:100%;border-radius:8px;background:#000"></video><div class="row" style="justify-content:space-between;margin-top:10px"><span class="mute" id="cd"></span><div class="row"><button class="ghost" id="cx">닫기</button><button id="t5">5초 후 촬영</button><button class="pri" id="sh">촬영</button></div></div></div>`;
  document.body.append(d); const vid = d.querySelector('video'); vid.srcObject = stream;
  const close = () => { stream.getTracks().forEach(t => t.stop()); d.remove(); };
  const shot = () => { const c = document.createElement('canvas'); const s = Math.min(1, 1100 / Math.max(vid.videoWidth, vid.videoHeight)); c.width = vid.videoWidth * s; c.height = vid.videoHeight * s; c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height); const u = c.toDataURL('image/jpeg', .85); close(); onShot(u); };
  d.querySelector('#cx').onclick = close; d.querySelector('#sh').onclick = shot;
  d.querySelector('#t5').onclick = () => { let n = 5; const cd = d.querySelector('#cd'); const it = setInterval(() => { cd.textContent = `${n}초 뒤 촬영`; if (n-- <= 0) { clearInterval(it); shot(); } }, 1000); };
}

/* ---------------- 화면: 결과지 ---------------- */
async function viewResult(id, tid) {
  const m = await Store.get(id); const ti = m?.tests.findIndex(t => t.id === tid); if (!m || ti < 0) return go({ name: 'home' });
  const t = m.tests[ti], S = summarize(t), prevT = m.tests[ti - 1], P = prevT ? summarize(prevT) : null;
  const G = S.grade, gc = GRADE_COL[G] || 'var(--mute)';
  const ringPct = (S.total || 0) / 100, C = 2 * Math.PI * 52;
  const partsHtml = Object.entries(PARTS).map(([pk, pn]) => {
    const l = S.list.filter(i => i.part === pk); if (!l.length) return '';
    const sc = strictScore(l), col = sc >= 78 ? 'var(--ok)' : sc >= 55 ? 'var(--warn)' : 'var(--bad)';
    const risks = [...new Set(l.filter(i => i.st !== 'ok').flatMap(i => PAT[i.pat]?.risk || []))].slice(0, 4);
    return `<div class="part" style="border-top-color:${col}"><div class="row" style="justify-content:space-between"><b>${pn}</b><span><b style="font-size:20px">${sc}</b><span class="mute">점</span></span></div>
      <div class="bar" style="margin:6px 0 10px"><i style="width:${sc}%;background:${col}"></i></div>
      ${l.map(i => `<div class="it"><span class="tag ${ST[i.st][1]}">${ST[i.st][0]}</span>${esc(i.name)}</div>`).join('')}
      <p class="mute" style="font-size:12.5px;margin:8px 0 0">주의할 질환·불편: ${esc(risks.join(', ') || '현재 특별한 소견 없음')}</p></div>`;
  }).join('');
  const marks = muscleMarks(S.patterns);
  app.innerHTML = `
  <div class="noprint row" style="justify-content:space-between;margin-bottom:12px">
    <button class="ghost sm" id="back">‹ ${esc(m.name)} 님 이력</button>
    <div class="row"><button class="sm" id="edit">사진·점 다시 보기</button><button class="sm" id="prt">인쇄 / PDF</button><button class="pri sm" id="re">재검사</button></div>
  </div>
  <div class="rhead"><div><div class="eyebrow">BE:MOVE GYM 체형분석 결과지</div><h2 style="margin:2px 0 0;font-size:26px">${esc(m.name)} 님</h2></div><div class="mute" style="font-size:13px">검사일 ${esc(t.date)} · ${esc(memberLine(m))}</div></div>
  <div class="rtop">
    <div class="photos">${Object.entries(VIEWS).map(([v, n]) => `<div class="photo"><div class="cap"><span>${n}</span><span>${VIEW_LR[v]}</span></div>${t.views[v] ? `<canvas data-v="${v}"></canvas>` : '<div class="mute" style="aspect-ratio:3/4;display:grid;place-items:center;font-size:13px">사진 없음</div>'}<div class="foot"><b>${n}</b>${S.byView[v] != null ? `<span class="row" style="gap:8px"><span class="mute" style="font-size:13px">${S.byView[v]}점</span><span class="gbadge g${grade(S.byView[v])}">${grade(S.byView[v])}</span></span>` : ''}</div></div>`).join('')}</div>
    <div class="side">
      <div class="panel ring"><b>종합 자세 등급</b>
        <svg viewBox="0 0 120 120" width="150" style="margin:8px 0"><circle cx="60" cy="60" r="52" fill="none" stroke="#1d1d1d" stroke-width="10"/><circle cx="60" cy="60" r="52" fill="none" stroke="${gc}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C * ringPct} ${C}" transform="rotate(-90 60 60)"/><text x="60" y="66" text-anchor="middle" font-size="40" font-weight="900" fill="${gc}" font-family="Pretendard,sans-serif">${G}</text><text x="60" y="88" text-anchor="middle" font-size="11" fill="#aaa">${S.total ?? '-'} / 100</text></svg>
        <b style="font-size:14px">${GRADE_TXT[G] || ''}</b><span class="mute" style="font-size:12.5px">정상 ${S.counts.ok} · 주의 ${S.counts.warn} · 위험 ${S.counts.bad}${P ? ` · 지난 검사 ${P.total}점 → <b style="color:${S.total >= P.total ? 'var(--ok)' : 'var(--bad)'}">${S.total - P.total >= 0 ? '+' : ''}${S.total - P.total}</b>` : ''}</span>
      </div>
      <div class="panel"><b>우선 관리 항목</b>
        ${S.prio.length ? S.prio.map(i => `<div style="margin-top:10px"><div class="row" style="justify-content:space-between;font-size:13.5px"><span>${esc(i.name)}</span><b>${i.pct}%</b></div><div class="bar"><i style="width:${i.pct}%;background:${ST[i.st][2]}"></i></div></div>`).join('') + '<p class="mute" style="font-size:12px;margin:10px 0 0">%는 기준에서 벗어난 정도(센터 자체 기준)</p>' : '<p class="mute">모든 항목이 정상 범위예요.</p>'}
      </div>
      <div class="panel" style="font-size:13px"><b>등급 기준</b>
        ${Object.entries(GRADE_TXT).map(([g, tx]) => `<div><b style="color:${GRADE_COL[g]}">${g}</b> ${tx}</div>`).join('')}
        <p class="mute" style="font-size:12px;margin:6px 0 0">A 90점 이상 · B 78점 이상 · C 62점 이상 · D 그 아래. 주의·위험 항목마다 점수를 더 깎는 엄격 기준입니다.</p>
      </div>
    </div>
  </div>

  <section class="panel sec"><h2>부위별 상태</h2><div class="parts">${partsHtml}</div></section>

  <section class="panel sec"><div class="row" style="justify-content:space-between;margin-bottom:12px"><h2 style="margin:0">항목별 자세 분석</h2><div class="tabs noprint" id="tabs"><button class="on" data-f="all">전체</button>${Object.entries(VIEWS).map(([v, n]) => `<button data-f="${v}">${n}</button>`).join('')}</div></div>
    <div class="items" id="items"></div></section>

  ${P ? `<section class="panel sec"><h2>지난 검사와 비교 <span class="mute" style="font-size:13px">${esc(prevT.date)} → ${esc(t.date)}</span></h2><div style="overflow-x:auto"><table class="cmp"><thead><tr><th>항목</th><th>지난 검사</th><th>이번 검사</th><th>변화</th></tr></thead><tbody>
    ${S.list.map(i => { const o = P.list.find(x => x.key === i.key); if (!o) return ''; const d = Math.abs(i.v) - Math.abs(o.v); const better = d < -0.05, worse = d > 0.05; return `<tr><td>${esc(i.name)}</td><td>${fmtV(o)} <span class="tag ${ST[o.st][1]}">${ST[o.st][0]}</span></td><td>${fmtV(i)} <span class="tag ${ST[i.st][1]}">${ST[i.st][0]}</span></td><td class="${better ? 'up' : worse ? 'down' : ''}">${better ? '좋아짐' : worse ? '나빠짐' : '비슷함'}</td></tr>`; }).join('')}</tbody></table></div></section>` : ''}

  <section class="panel sec"><h2>근육 상태 예상</h2>
    ${S.patterns.length ? `<div class="musc"><div class="panel" style="background:var(--card);display:grid;grid-template-columns:1fr 1fr;gap:6px;text-align:center;align-content:start"><div>${bodySvg('front', marks)}<div class="mute" style="font-size:12px">앞</div></div><div>${bodySvg('back', marks)}<div class="mute" style="font-size:12px">뒤</div></div><div style="grid-column:1/-1;font-size:12px" class="mute"><span style="color:#ef5b5b">●</span> 짧아지기 쉬운 근육 <span style="color:#5b8def">●</span> 약해지기 쉬운 근육</div></div>
      <div style="display:grid;gap:8px">${S.patterns.map(p => { const d = PAT[p.key]; return `<div class="pat"><b>${esc(d.t)}</b><div class="tg">${d.tight.map(x => `<span class="tag t-tight">짧아짐 · ${esc(x)}</span>`).join('')}${d.weak.map(x => `<span class="tag t-weak">약해짐 · ${esc(x)}</span>`).join('')}</div></div>`; }).join('')}
      <p class="mute" style="font-size:12.5px;margin:0">이런 자세에서 흔히 보이는 근육 패턴입니다. 실제 근육 상태는 움직임 검사로 함께 확인하세요.</p></div></div>` : '<p class="mute">눈에 띄는 불균형 패턴이 없어요.</p>'}
  </section>

  <section class="panel sec"><h2>맞춤 운동 처방</h2>
    ${S.patterns.length ? `<div class="rx">${S.patterns.map(p => { const d = PAT[p.key]; return `<div class="c"><div class="row" style="justify-content:space-between;align-items:start;flex-wrap:nowrap"><h4>${esc(d.t)}</h4><span class="tag ${ST[p.st][1]}">${ST[p.st][0]}</span></div>
      ${d.rel.length ? `<div class="k">풀어 주기</div><ul>${d.rel.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${d.str.length ? `<div class="k">강화하기</div><ul>${d.str.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${d.hab.length ? `<div class="k">생활 습관</div><ul>${d.hab.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`; }).join('')}</div>` : '<p class="mute">지금 자세를 유지하는 전신 운동을 이어 가세요.</p>'}
  </section>

  <section class="panel sec"><h2>트레이너 메모</h2><textarea id="memo" rows="3" placeholder="상담 내용, 통증 부위, 다음 목표 등을 적어 두세요.">${esc(t.memo || '')}</textarea><div class="row noprint" style="justify-content:flex-end;margin-top:8px"><span class="mute" id="ms" style="font-size:12.5px"></span></div></section>
  <p class="mute" style="font-size:12px;margin-top:14px">이 결과지는 사진 속 관절 위치로 계산한 운동 지도용 참고 자료이며 의학적 진단이 아닙니다. 통증이 있거나 차이가 크면 전문 의료진과 상담하세요.</p>`;

  // 사진
  for (const c of app.querySelectorAll('.photo canvas')) { const v = c.dataset.v, d = t.views[v]; loadImg(d.img).then(img => drawPose(c, img, v, d.pts)); }
  // 항목 카드
  const drawItems = f => {
    $('#items').innerHTML = S.list.filter(i => f === 'all' || i.view === f).map(i => {
      const [t1, t2] = i.t, max = t2 * 1.6, a = Math.min(Math.abs(i.v), max), pat = PAT[i.pat];
      return `<div class="item" style="border-left-color:${ST[i.st][2]}">
        <div class="row" style="justify-content:space-between;align-items:start;flex-wrap:nowrap"><div><b>${esc(i.name)}</b> <span class="tag ${ST[i.st][1]}">${ST[i.st][0]}</span><div class="mute" style="font-size:12px">${VIEWS[i.view]} · ${PARTS[i.part]}</div></div><span class="val">${fmtV(i)}</span></div>
        <div><div class="gauge"><span style="width:${t1 / max * 100}%;background:var(--ok)"></span><span style="width:${(t2 - t1) / max * 100}%;background:var(--warn)"></span><span style="flex:1;background:var(--bad)"></span><em style="left:${a / max * 100}%"></em></div>
        <div class="glab" style="margin-top:4px"><span>정상</span><span>${t1}${i.unit}</span><span>주의</span><span>${t2}${i.unit}</span><span>위험</span></div></div>
        <div style="font-size:13.5px">${esc(i.desc)}</div>
        ${i.st === 'ok' ? `<div style="font-size:13px;border-top:1px solid #444;padding-top:8px">정상 기준 ${t1}${i.unit} 미만 · 지금 상태를 유지하세요.</div>` : pat ? `<div style="font-size:13px;border-top:1px solid #444;padding-top:8px"><b>몸에 주는 영향</b><div class="mute">${esc(pat.eff)}</div><b style="display:block;margin-top:6px">이 상태가 이어지면 생길 수 있는 문제</b><div class="tg" style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px">${pat.risk.map(x => `<span class="tag t-bad">${esc(x)}</span>`).join('')}</div></div>` : ''}
      </div>`;
    }).join('');
  };
  drawItems('all');
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#tabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); drawItems(b.dataset.f); };
  $('#back').onclick = () => go({ name: 'member', id });
  $('#re').onclick = () => go({ name: 'capture', id });
  $('#prt').onclick = () => { try { window.print(); } catch { toast('이 화면에서는 인쇄가 막혀 있어요. 앱을 브라우저에서 직접 열면 인쇄할 수 있어요.'); } };
  $('#edit').onclick = () => editTest(m, t);
  let tm; $('#memo').oninput = e => { clearTimeout(tm); $('#ms').textContent = '저장 중…'; tm = setTimeout(async () => { t.memo = e.target.value; await Store.put(m); $('#ms').textContent = '저장됨'; }, 600); };
}
// 저장된 검사의 점 위치 고치기
function editTest(m, t) {
  const d = document.createElement('div'); d.className = 'modal';
  const vs = Object.keys(t.views);
  d.innerHTML = `<div style="width:min(980px,100%)"><h2>점 위치 고치기</h2><p class="mute" style="font-size:13px;margin-top:0">점을 끌어서 관절 위치를 맞추면 점수가 다시 계산돼요.</p><div class="slots">${vs.map(v => `<div class="slot" data-v="${v}"><b>${VIEWS[v]}</b><div class="cv"></div></div>`).join('')}</div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="ghost" id="cx">취소</button><button class="pri" id="ok">저장</button></div></div>`;
  document.body.append(d);
  const copy = JSON.parse(JSON.stringify(Object.fromEntries(vs.map(v => [v, t.views[v].pts]))));
  for (const slot of d.querySelectorAll('.slot')) {
    const v = slot.dataset.v, cv = document.createElement('canvas'); slot.querySelector('.cv').append(cv); let img, drag = null;
    const vd = t.views[v];
    loadImg(vd.img).then(i => { img = i; drawPose(cv, img, v, copy[v], { edit: true }); });
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, sc: r.width }; };
    cv.onpointerdown = e => { const p = pos(e); let best, bd = 1e9; for (const [k, q] of Object.entries(copy[v])) { const dd = Math.hypot((q.x - p.x) * p.sc, (q.y - p.y) * p.sc * vd.h / vd.w); if (dd < bd) { bd = dd; best = k; } } if (bd < 30) { drag = best; cv.setPointerCapture(e.pointerId); } };
    cv.onpointermove = e => { if (!drag) return; const p = pos(e); copy[v][drag] = { x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }; drawPose(cv, img, v, copy[v], { edit: true, active: drag }); };
    cv.onpointerup = cv.onpointercancel = () => { drag = null; img && drawPose(cv, img, v, copy[v], { edit: true }); };
  }
  d.querySelector('#cx').onclick = () => d.remove();
  d.querySelector('#ok').onclick = async () => { for (const v of vs) t.views[v].pts = copy[v]; await Store.put(m); d.remove(); render(); };
}

/* ---------------- 잠금 ---------------- */
function lock() {
  let pin = settings.get('pin', null); let typed = '', first = null;
  const d = document.createElement('div'); d.id = 'lock';
  const paint = msg => {
    d.innerHTML = `<div style="text-align:center"><h2>${msg}</h2><div class="dots">${[0, 1, 2, 3].map(i => `<i class="${i < typed.length ? 'f' : ''}"></i>`).join('')}</div><div class="pin">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '←'].map(k => k === '' ? '<span></span>' : `<button data-k="${k}">${k}</button>`).join('')}</div></div>`;
  };
  let title = pin ? '비밀번호 4자리를 입력하세요' : '잠금 비밀번호 4자리를 정하세요';
  paint(title);
  const press = async k => {
    if (k === '←') typed = typed.slice(0, -1); else if (typed.length < 4) typed += k;
    paint(title);
    if (typed.length < 4) return;
    if (!pin) {
      if (!first) { first = typed; typed = ''; title = '한 번 더 입력하세요'; paint(title); return; }
      if (first === typed) { settings.set('pin', typed); pin = typed; settings.set('locked', '1'); typed = ''; title = '잠겼어요. 비밀번호를 입력하면 열려요'; paint(title); return; }
      first = null; typed = ''; title = '서로 달라요. 다시 정해 주세요'; paint(title); return;
    }
    if (typed === pin) { d.remove(); settings.set('locked', '0'); document.removeEventListener('keydown', kd); return; }
    typed = ''; title = '비밀번호가 달라요'; paint(title);
  };
  d.onclick = e => { const b = e.target.closest('[data-k]'); if (b) press(b.dataset.k); };
  const kd = e => { if (/^\d$/.test(e.key)) press(e.key); if (e.key === 'Backspace') press('←'); };
  document.addEventListener('keydown', kd);
  document.body.append(d);
  if (pin) settings.set('locked', '1');
}

/* ---------------- 시작 ---------------- */
$('#homeBtn').onclick = () => go({ name: 'home' });
$('#lockBtn').onclick = lock;
await Store.open();
if (settings.get('locked', '0') === '1') lock();
render();
loadPoser().catch(() => { });
