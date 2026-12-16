// 비무브짐 천곡점 체형분석기
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEWS = { front: '정면', side: '옆모습', back: '뒷모습' };
const VIEW_LR = { front: 'L · R', side: 'F · B', back: 'L · R' };
const PARTS = { neck: '목·머리', shoulder: '어깨·등', pelvis: '허리·골반', knee: '무릎·다리', foot: '발·발목' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
function toast(msg, ms = 2600) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), ms); }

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
    try { poser = await mk('CPU'); } catch { poser = await mk('GPU'); }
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
async function fileToData(file, max = 900) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url); const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .8);
  } finally { URL.revokeObjectURL(url); }
}


export { $, esc, VIEWS, VIEW_LR, PARTS, today, uid, toast, loadPoser, toPoints, ITEMS, computeView, status, itemScore, ST, grade, GRADE_TXT, GRADE_COL, strictScore, summarize, fmtV, PAT, bodySvg, muscleMarks, drawPose, loadImg, fileToData, r1 };
