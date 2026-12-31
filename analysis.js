// 비무브짐 천곡점 체형분석기
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const VIEWS = { front: '정면', side: '옆모습', back: '뒷모습', bend: '등굽힘' };
const VIEW_LR = { front: '', side: '', back: '', bend: '' };
const PARTS = { neck: '목·머리', shoulder: '어깨·등', spine: '척추', pelvis: '허리·골반', knee: '무릎·다리', foot: '발·발목' };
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
    // 옆모습: 카메라에 가까운 쪽(잘 보이는 쪽) 관절만 사용. 양쪽 평균은 가려진 쪽 추정값이 섞여 부정확함
    const ks = ['ear', 'sh', 'hip', 'knee', 'ank', 'heel', 'toe'];
    const vis = s => ks.reduce((t, k) => t + (lm[MP[k][s]].visibility ?? 0.5), 0);
    const s = vis(0) >= vis(1) ? 0 : 1;
    pts.nose = P(0);
    for (const k of ks) pts[k] = P(MP[k][s]);
  } else {
    if (view === 'front') pts.nose = P(0);
    const keys = view === 'front' ? ['ear', 'sh', 'hip', 'knee', 'ank'] : ['ear', 'sh', 'hip', 'knee', 'ank', 'heel'];
    for (const k of keys) pair(k, ...MP[k]);
  }
  return pts;
}
const PT_LABEL = { nose: '코', ear: '귀', sh: '어깨', hip: '골반', knee: '무릎', ank: '발목', heel: '뒤꿈치', toe: '발끝', b: '등 높은 점' };
const ptLabel = k => PT_LABEL[k.replace(/[LR]$/, '')] || k;
// 여러 번 인식한 결과를 평균 (이름 붙은 점 기준)
function avgPts(list) {
  const out = {};
  for (const k of Object.keys(list[0])) { const ps = list.map(p => p[k]).filter(Boolean); out[k] = { x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length }; }
  return out;
}
// 사진 바로 세우기: 어떻게 찍어도 머리가 위, 발이 아래인 세로 사진(3:4)으로 맞춤
function rotCanvas(src, quarter) { // quarter: 시계방향 90° 횟수
  const W = src.width, H = src.height, c = document.createElement('canvas');
  const q = ((quarter % 4) + 4) % 4; c.width = q % 2 ? H : W; c.height = q % 2 ? W : H;
  const g = c.getContext('2d'); g.translate(c.width / 2, c.height / 2); g.rotate(q * Math.PI / 2); g.drawImage(src, -W / 2, -H / 2); return c;
}
async function normalizePhoto(source, maxHi = 1600, auto = true) {
  let url = null, img;
  if (typeof source === 'string') img = await loadImg(source); else { url = URL.createObjectURL(source); img = await loadImg(url); }
  try {
    const s = Math.min(1, maxHi / Math.max(img.naturalWidth, img.naturalHeight));
    let c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    if (!auto) { const k = Math.min(1, 900 / Math.max(c.width, c.height)), st = document.createElement('canvas'); st.width = Math.round(c.width * k); st.height = Math.round(c.height * k); st.getContext('2d').drawImage(c, 0, 0, st.width, st.height); return { hi: c, dataUrl: st.toDataURL('image/jpeg', .82), rotated: 0 }; }
    let pl = null; try { pl = await loadPoser(); } catch { }
    let lm = null, rotated = 0;
    if (pl) {
      const small = q => { const r = rotCanvas(c, q), k = Math.min(1, 640 / Math.max(r.width, r.height)), t = document.createElement('canvas'); t.width = r.width * k; t.height = r.height * k; t.getContext('2d').drawImage(r, 0, 0, t.width, t.height); return t; };
      const det = q => { try { return pl.detect(small(q)).landmarks?.[0] || null; } catch { return null; } };
      lm = det(0);
      if (lm) {
        // 몸 방향(발목 가운데 → 코)이 위를 향하도록 90° 단위로 돌림
        const ft = mid(lm[27], lm[28]), hd = lm[0], W0 = c.width, H0 = c.height;
        const ang = Math.atan2((hd.x - ft.x) * W0, -(hd.y - ft.y) * H0) * 180 / Math.PI; // 0 = 위쪽
        rotated = ((Math.round(-ang / 90) % 4) + 4) % 4;
      } else { for (const q of [1, 3, 2]) { if ((lm = det(q))) { rotated = q; break; } } }
      if (rotated) { c = rotCanvas(c, rotated); lm = det(0); }
    }
    // 세로 3:4로 사람 가운데 맞춰 자르기 (모자라면 어두운 여백)
    const W = c.width, H = c.height;
    let cx = W / 2, top = 0, bot = H;
    // 인식이 믿을 만할 때만 사람 기준으로 자름 (머리·발목이 보이고 키가 사진의 40% 이상)
    if (lm && !((lm[0].visibility ?? 1) > 0.3 && Math.max(lm[27].visibility ?? 1, lm[28].visibility ?? 1) > 0.3 && Math.max(lm[27].y, lm[28].y) - lm[0].y > 0.4)) lm = null;
    if (lm) {
      const vis = lm.filter(p => (p.visibility ?? 1) > 0.3), xs = vis.map(p => p.x * W), ys = vis.map(p => p.y * H);
      const y0 = Math.min(...ys), y1 = Math.max(...ys), bh = y1 - y0;
      top = Math.max(0, y0 - bh * 0.14); bot = Math.min(H, y1 + bh * 0.07); cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    }
    let ch = bot - top, cw = ch * 3 / 4;
    if (!lm) { if (W / H > 3 / 4) { ch = H; cw = H * 3 / 4; top = 0; } else { cw = W; ch = W * 4 / 3; top = (H - ch) / 2; } }
    const out = document.createElement('canvas'); out.width = Math.round(cw); out.height = Math.round(ch);
    const g = out.getContext('2d'); g.fillStyle = '#1b1b1b'; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(c, -(cx - cw / 2), -top);
    const k = Math.min(1, 900 / Math.max(out.width, out.height)), st = document.createElement('canvas');
    st.width = Math.round(out.width * k); st.height = Math.round(out.height * k); st.getContext('2d').drawImage(out, 0, 0, st.width, st.height);
    return { hi: out, dataUrl: st.toDataURL('image/jpeg', .82), rotated };
  } finally { if (url) URL.revokeObjectURL(url); }
}
// 정확도 보완: ① 원본 해상도로 1차 인식 → ② 사람 주변만 잘라 크게 다시 인식 → ③ 좌우 뒤집어 한 번 더 인식해 평균
async function detectPose(src, view) {
  const pl = await loadPoser();
  const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
  const run = (cvs) => { const r = pl.detect(cvs); return r.landmarks?.[0] || null; };
  const canvasOf = (sx, sy, sw, sh, flip, maxS = 1280) => {
    const s = Math.min(1, maxS / Math.max(sw, sh)) || 1, c = document.createElement('canvas');
    c.width = Math.round(sw * s); c.height = Math.round(sh * s); const g = c.getContext('2d');
    if (flip) { g.translate(c.width, 0); g.scale(-1, 1); }
    g.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height); return c;
  };
  const first = run(canvasOf(0, 0, W, H, false));
  if (!first) return null;
  // 사람 영역 (잘 보이는 점 기준) + 여유
  const vis = first.filter(p => (p.visibility ?? 1) > 0.3);
  const xs = vis.map(p => p.x * W), ys = vis.map(p => p.y * H);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const bh = y1 - y0, bw = x1 - x0, padY = bh * 0.12, padX = Math.max(bw * 0.35, bh * 0.15);
  x0 = Math.max(0, x0 - padX); x1 = Math.min(W, x1 + padX); y0 = Math.max(0, y0 - padY * 1.3); y1 = Math.min(H, y1 + padY);
  const cw = x1 - x0, ch = y1 - y0;
  const sets = [toPoints(first, view)];
  const visScore = [first];
  if (cw > 20 && ch > 20) {
    for (const flip of [false, true]) {
      const lm = run(canvasOf(x0, y0, cw, ch, flip));
      if (!lm) continue;
      const back = lm.map(p => ({ ...p, x: (x0 + (flip ? 1 - p.x : p.x) * cw) / W, y: (y0 + p.y * ch) / H }));
      sets.push(toPoints(back, view)); visScore.push(back);
    }
  }
  // 1차(전체 사진) 결과는 잘라낸 결과가 있으면 제외
  const use = sets.length > 1 ? sets.slice(1) : sets;
  const pts = avgPts(use);
  // 어긋남(여러 번 인식한 점끼리의 차이)과 가시도 → 확인 필요한 점
  const spread = {};
  for (const k of Object.keys(pts)) spread[k] = Math.max(...use.map(p => Math.hypot((p[k].x - pts[k].x) * W, (p[k].y - pts[k].y) * H))) / H;
  // 옆모습은 반대쪽 관절이 몸에 가려지는 게 정상이므로 카메라 쪽(잘 보이는 쪽) 관절만 본다
  const pairs = [[11, 12], [23, 24], [25, 26], [27, 28]];
  const lowVis = Math.min(...visScore.map(lm => Math.min(...(view === 'side' ? pairs.map(([a, b]) => Math.max(lm[a].visibility ?? 1, lm[b].visibility ?? 1)) : pairs.flat().map(i => lm[i].visibility ?? 1)))));
  const check = Object.keys(pts).filter(k => spread[k] > 0.015);
  const cut = visScore.some(lm => [0, 27, 28].some(i => lm[i].y < 0 || lm[i].y > 1 || lm[i].x < 0 || lm[i].x > 1));
  return { pts, check, lowVis, cut };
}

/* ---------------- 지표 정의 ---------------- */
const ITEMS = {
  // t: [정상 상한, 주의 상한]. 이름 뒤 ◀ ▶ 는 사진에서 그 다리가 있는 쪽
  shoulder: { name: '어깨 높이', view: 'front', part: 'shoulder', unit: '°', t: [1.5, 3], how: '양쪽 어깨 점을 이은 선이 수평선과 이루는 각도' },
  pelvis: { name: '골반 높이', view: 'front', part: 'pelvis', unit: '°', t: [1.5, 3], how: '양쪽 골반(고관절) 점을 이은 선이 수평선과 이루는 각도' },
  head: { name: '머리 기울기', view: 'front', part: 'neck', unit: '°', t: [2, 4], how: '양쪽 귀를 이은 선이 수평선과 이루는 각도' },
  shift: { name: '몸 중심 쏠림', view: 'front', part: 'pelvis', unit: '%', t: [4, 8], how: '어깨 가운데가 두 발목 가운데에서 옆으로 벗어난 거리 (어깨 너비 대비 %)' },
  kneeL: { name: '무릎 정렬 ▶', view: 'front', part: 'knee', unit: '°', t: [5, 9], how: '엉덩이-무릎-발목이 일직선(180°)에서 꺾인 각도' },
  kneeR: { name: '무릎 정렬 ◀', view: 'front', part: 'knee', unit: '°', t: [5, 9], how: '엉덩이-무릎-발목이 일직선(180°)에서 꺾인 각도' },
  fhead: { name: '거북목(머리 앞 쏠림)', view: 'side', part: 'neck', unit: '°', t: [10, 18], how: '어깨에서 세운 수직선과 어깨-귀 선 사이의 각도 (귀가 앞으로 나온 만큼)' },
  trunk: { name: '상체 앞뒤 기울기', view: 'side', part: 'shoulder', unit: '%', t: [6, 11], signed: true, how: '어깨가 골반 수직선에서 앞(+)·뒤(-)로 벗어난 거리 (몸통 길이 대비 %)' },
  pfwd: { name: '골반 앞 밀림', view: 'side', part: 'pelvis', unit: '%', t: [7, 12], signed: true, how: '골반이 발목 수직선에서 앞(+)·뒤(-)로 벗어난 거리 (다리 길이 대비 %)' },
  plumb: { name: '귀·발목 수직선', view: 'side', part: 'pelvis', unit: '°', t: [4, 7], signed: true, how: '발목에서 세운 수직선과 발목-귀 선 사이의 각도 (+ 앞, - 뒤)' },
  kflex: { name: '무릎 굽힘', view: 'side', part: 'knee', unit: '°', t: [5, 10], signed: true, how: '엉덩이-무릎-발목이 일직선(180°)에서 꺾인 각도 (+ 굽힘, - 뒤로 젖힘)' },
  scapB: { name: '어깨 높이(뒤)', view: 'back', part: 'shoulder', unit: '°', t: [1.5, 3], how: '뒤에서 양쪽 어깨 점을 이은 선이 수평선과 이루는 각도' },
  pelvisB: { name: '골반 높이(뒤)', view: 'back', part: 'pelvis', unit: '°', t: [1.5, 3], how: '뒤에서 양쪽 골반 점을 이은 선이 수평선과 이루는 각도' },
  leanB: { name: '상체 좌우 기울기', view: 'back', part: 'pelvis', unit: '°', t: [2, 4], how: '골반 가운데에서 세운 수직선과 골반-어깨 가운데 선 사이의 각도' },
  bkneeL: { name: '무릎 정렬(뒤) ◀', view: 'back', part: 'knee', unit: '°', t: [5, 10], how: '' },
  bkneeR: { name: '무릎 정렬(뒤) ▶', view: 'back', part: 'knee', unit: '°', t: [5, 10], how: '' },
  heelL: { name: '발뒤꿈치 정렬 ◀', view: 'back', part: 'foot', unit: '°', t: [5, 9], how: '종아리 선(무릎-발목)과 뒤꿈치 선(발목-뒤꿈치) 사이의 각도' },
  heelR: { name: '발뒤꿈치 정렬 ▶', view: 'back', part: 'foot', unit: '°', t: [5, 9], how: '종아리 선(무릎-발목)과 뒤꿈치 선(발목-뒤꿈치) 사이의 각도' },
  adams: { name: '등 좌우 높이(등굽힘 검사)', view: 'bend', part: 'spine', unit: '°', t: [5, 7], how: '허리를 앞으로 숙였을 때 등 양쪽 가장 높은 점을 이은 선이 수평선과 이루는 각도. 7° 이상이면 척추측만 확인을 위해 전문의 진료 권장 (스콜리오미터 기준)' }
};
// 키(cm)로 사진 속 길이를 cm로 환산: 귀~발목 높이 ≈ 키의 88%
function cmPerPx(view, p, heightCm) {
  if (!heightCm) return 0;
  let dy = 0;
  if (view === 'side' && p.ear && p.ank) dy = p.ank.y - p.ear.y;
  else if (p.earL && p.ankL) dy = (p.ankL.y + p.ankR.y) / 2 - (p.earL.y + p.earR.y) / 2;
  return dy > 10 ? heightCm * 0.88 / dy : 0;
}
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

function computeView(view, ptsN, w, h, heightCm) {
  const p = px(ptsN, w, h), out = {};
  const k = cmPerPx(view, p, heightCm), cmTxt = (d, pre = '높이 차이') => k ? ` (${pre} 약 ${r1(Math.abs(d) * k)}cm)` : '';
  // 화살표: 사진 기준 방향 (낮은 쪽, 기운 쪽)
  const AR = d => d > 0 ? '→' : '←';
  if (view === 'front') {
    const lowDir = (a, b) => Math.sign((a.y > b.y ? a.x : b.x) - (a.y > b.y ? b.x : a.x)); // 낮은 끝이 있는 쪽
    let v = tilt(p.shL, p.shR), s = lowDir(p.shL, p.shR);
    out.shoulder = { v, desc: v < ITEMS.shoulder.t[0] ? '어깨선이 거의 수평입니다.' : `어깨선이 수평에서 ${r1(v)}° 기울어 ${AR(s)} 방향이 낮습니다.` + cmTxt(p.shL.y - p.shR.y), pat: 'shoulderDiff', dir: s, line: ['shL', 'shR'], cm: k ? r1(Math.abs(p.shL.y - p.shR.y) * k) : null };
    v = tilt(p.hipL, p.hipR); s = lowDir(p.hipL, p.hipR);
    out.pelvis = { v, desc: v < ITEMS.pelvis.t[0] ? '골반선이 거의 수평입니다.' : `골반선이 수평에서 ${r1(v)}° 기울어 ${AR(s)} 방향이 낮습니다.` + cmTxt(p.hipL.y - p.hipR.y), pat: 'pelvisDiff', dir: s, line: ['hipL', 'hipR'], cm: k ? r1(Math.abs(p.hipL.y - p.hipR.y) * k) : null };
    v = tilt(p.earL, p.earR); s = lowDir(p.earL, p.earR);
    out.head = { v, desc: v < ITEMS.head.t[0] ? '머리가 똑바로 서 있습니다.' : `머리가 ${r1(v)}° ${AR(s)} 방향으로 기울어 있습니다.`, pat: 'headTilt', dir: s, line: ['earL', 'earR'] };
    const sw = Math.abs(p.shL.x - p.shR.x) || 1, ms = mid(p.shL, p.shR), ma = mid(p.ankL, p.ankR);
    const d = (ms.x - ma.x) / sw * 100; s = Math.sign(d) || 1;
    out.shift = { v: Math.abs(d), desc: Math.abs(d) < ITEMS.shift.t[0] ? '상체가 두 발 가운데에 잘 놓여 있습니다.' : `상체 중심이 발 중심에서 ${AR(s)} 방향으로 어깨 너비의 ${r1(Math.abs(d))}%만큼 쏠려 있습니다.`, pat: 'shift', dir: s };
    for (const S of ['L', 'R']) {
      const k = kneeDev(p['hip' + S], p['knee' + S], p['ank' + S]);
      const out_ = S === 'L' ? 1 : -1; // 정면: 회원 왼쪽 = 사진 오른쪽(+x)이 바깥
      const valgus = k.dir * out_ < 0;
      out['knee' + S] = { v: k.a, desc: k.a < ITEMS.kneeL.t[0] ? `엉덩이·무릎·발목이 거의 일직선입니다 (${r1(180 - k.a)}°).` : `다리 선이 ${r1(180 - k.a)}°로 꺾여 ${valgus ? '무릎이 안쪽으로 모이는 경향(X다리)' : '무릎이 바깥으로 벌어지는 경향(O다리)'}이 보입니다.`, pat: valgus ? 'kneeValgus' : 'kneeVarus', side: S, at: 'knee' + S };
    }
  }
  if (view === 'side') {
    const dir = Math.sign(p.toe.x - p.heel.x) || Math.sign(p.nose.x - p.ear.x) || 1; // 앞쪽 방향
    const fa = deg(Math.atan2((p.ear.x - p.sh.x) * dir, p.sh.y - p.ear.y));
    out.fhead = { v: Math.max(0, fa), desc: fa < ITEMS.fhead.t[0] ? `귀가 어깨 수직선 가까이 있습니다 (${r1(Math.max(0, fa))}°).` : `귀가 어깨 수직선보다 ${r1(fa)}° 앞으로 나와 있습니다${k ? ` (약 ${r1(Math.abs(p.ear.x - p.sh.x) * k)}cm)` : ''}. 목·어깨 부담이 커지기 쉬운 자세입니다.`, pat: 'fhead', at: 'sh', cm: k ? r1(Math.abs(p.ear.x - p.sh.x) * k) : null };
    const tr = (p.sh.x - p.hip.x) * dir / ((p.hip.y - p.sh.y) || 1) * 100;
    out.trunk = { v: tr, desc: Math.abs(tr) < ITEMS.trunk.t[0] ? '상체가 골반 위에 잘 쌓여 있습니다.' : tr < 0 ? '상체가 골반보다 뒤로 젖혀져 있습니다.' : '상체가 골반보다 앞으로 숙여져 있습니다.', pat: tr < 0 ? 'trunkBack' : 'trunkFwd' };
    const pf = (p.hip.x - p.ank.x) * dir / ((p.ank.y - p.hip.y) || 1) * 100;
    out.pfwd = { v: pf, desc: Math.abs(pf) < ITEMS.pfwd.t[0] ? '골반이 발목 위에 잘 놓여 있습니다.' : pf > 0 ? '골반이 발목보다 앞으로 밀려 있습니다.' : '골반이 발목보다 뒤로 빠져 있습니다.', pat: pf > 0 ? 'pelvisFwd' : 'pelvisBack' };
    const pl = deg(Math.atan2((p.ear.x - p.ank.x) * dir, p.ank.y - p.ear.y));
    out.plumb = { v: pl, desc: Math.abs(pl) < ITEMS.plumb.t[0] ? '귀와 발목이 거의 수직선 위에 있습니다.' : pl > 0 ? '몸 전체가 앞으로 기울어 있습니다.' : '몸 전체가 뒤로 기울어 있습니다.', pat: 'lean' };
    const kd = kneeDev(p.hip, p.knee, p.ank); const flex = kd.dir * dir > 0;
    out.kflex = { v: flex ? kd.a : -kd.a, desc: kd.a < ITEMS.kflex.t[0] ? `서 있을 때 무릎이 잘 펴져 있습니다 (${r1(180 - kd.a)}°).` : flex ? `무릎이 ${r1(180 - kd.a)}°로 굽어 있습니다.` : `무릎이 일직선보다 ${r1(kd.a)}° 뒤로 젖혀져(과신전) 있습니다.`, pat: flex ? 'kneeFlex' : 'kneeHyper', at: 'knee' };
  }
  if (view === 'back') {
    const lowDir = (a, b) => Math.sign((a.y > b.y ? a.x : b.x) - (a.y > b.y ? b.x : a.x));
    let v = tilt(p.shL, p.shR), s = lowDir(p.shL, p.shR);
    out.scapB = { v, desc: v < ITEMS.scapB.t[0] ? '어깨선이 거의 수평입니다.' : `어깨선이 수평에서 ${r1(v)}° 기울어 ${AR(s)} 방향이 낮습니다.` + cmTxt(p.shL.y - p.shR.y), pat: 'shoulderDiff', dir: s, line: ['shL', 'shR'], cm: k ? r1(Math.abs(p.shL.y - p.shR.y) * k) : null };
    v = tilt(p.hipL, p.hipR); s = lowDir(p.hipL, p.hipR);
    out.pelvisB = { v, desc: v < ITEMS.pelvisB.t[0] ? '골반선이 거의 수평입니다.' : `골반선이 수평에서 ${r1(v)}° 기울어 ${AR(s)} 방향이 낮습니다.` + cmTxt(p.hipL.y - p.hipR.y), pat: 'pelvisDiff', dir: s, line: ['hipL', 'hipR'], cm: k ? r1(Math.abs(p.hipL.y - p.hipR.y) * k) : null };
    const ms = mid(p.shL, p.shR), mh = mid(p.hipL, p.hipR);
    const la = deg(Math.atan2(ms.x - mh.x, mh.y - ms.y)); s = Math.sign(la) || 1;
    out.leanB = { v: Math.abs(la), desc: Math.abs(la) < ITEMS.leanB.t[0] ? '상체가 골반 위에 곧게 서 있습니다.' : `상체가 수직에서 ${r1(Math.abs(la))}° ${AR(s)} 방향으로 기울어 있습니다.`, pat: 'shift', dir: s };
    for (const S of ['L', 'R']) { // 뒤: 회원 왼쪽 = 사진 왼쪽, 바깥 = -x
      const kd = kneeDev(p['hip' + S], p['knee' + S], p['ank' + S]), valgus = kd.dir * (S === 'L' ? -1 : 1) < 0;
      out['bknee' + S] = { v: kd.a, desc: '', pat: valgus ? 'kneeValgus' : 'kneeVarus', side: S, at: 'knee' + S };
    }
    for (const S of ['L', 'R']) {
      const k = p['knee' + S], a = p['ank' + S], hl = p['heel' + S];
      // 종아리 방향(무릎→발목)과 뒤꿈치 방향(발목→뒤꿈치) 사이 각도
      const a1 = Math.atan2(a.x - k.x, a.y - k.y), a2 = Math.atan2(hl.x - a.x, (hl.y - a.y) || 1e-6);
      let dA = deg(a2 - a1); if (dA > 180) dA -= 360; if (dA < -180) dA += 360;
      const ang = Math.abs(dA);
      const toMid = S === 'L' ? 1 : -1; // 뒷모습: 회원 왼발은 사진 왼쪽, 몸 가운데는 +x 방향
      // 뒤꿈치 끝이 종아리 연장선보다 몸 바깥으로 나가면 = 뒤꿈치가 안쪽으로 무너짐(외반)
      const lineX = a.x + (a.x - k.x) / ((a.y - k.y) || 1e-6) * (hl.y - a.y);
      const inward = (hl.x - lineX) * toMid < 0;
      out['heel' + S] = { v: ang, desc: ang < ITEMS.heelL.t[0] ? `뒤꿈치가 종아리와 거의 일직선입니다 (${r1(ang)}°).` : `뒤꿈치가 종아리 선에서 ${r1(ang)}° 꺾여 ${inward ? '안쪽으로 무너지는 경향' : '바깥으로 기우는 경향'}이 있습니다.`, pat: inward ? 'heelIn' : 'heelOut', side: S, at: 'ank' + S };
    }
  }
  if (view === 'bend' && p.bL && p.bR) {
    const v = tilt(p.bL, p.bR), s = Math.sign((p.bL.y > p.bR.y ? p.bL.x : p.bR.x) - (p.bL.y > p.bR.y ? p.bR.x : p.bL.x));
    out.adams = { v, desc: v < ITEMS.adams.t[0] ? `등 양쪽 높이가 거의 같습니다 (${r1(v)}°).` : `등 한쪽이 ${r1(v)}° 더 솟아 있고 ${AR(s)} 방향이 낮습니다.${v >= ITEMS.adams.t[1] ? ' 척추측만 확인을 위해 정형외과 X-ray 검사를 권합니다.' : ' 정기적으로 다시 재 보세요.'}`, pat: 'scolio', dir: s, line: ['bL', 'bR'] };
  }
  return out;
}


/* ---------------- 판정 (정상 / 편위 / 판단 어려움) ----------------
   사진 속 관절점에는 오차가 있으므로 두 경계를 둠: ok 미만이면 정상 범위, dev 이상이면 편위 관찰, 그 사이는 '사진만으로 판단 어려움'.
   경계값은 내부 분류용이며 화면에 정상 각도처럼 보여주지 않음. */
const TH = {
  head: [2, 5], shoulder: [1.5, 3.5], pelvis: [1.5, 3.5], shift: [5, 10], kneeL: [5, 10], kneeR: [5, 10],
  fhead: [12, 22], plumb: [4, 8], pfwd: [8, 14], trunk: [7, 13],
  scapB: [1.5, 3.5], pelvisB: [1.5, 3.5], leanB: [2, 4], bkneeL: [5, 10], bkneeR: [5, 10], heelL: [6, 12], heelR: [6, 12], adams: [5, 7]
};
function clsOf(key, v) {
  if (v == null || !isFinite(v)) return 'hard';
  if (key === 'kflex') { const t = v < 0 ? [3, 7] : [6, 12], a = Math.abs(v); return a < t[0] ? 'ok' : a >= t[1] ? 'dev' : 'hard'; }
  const t = TH[key]; if (!t) return 'hard'; const a = Math.abs(v);
  return a < t[0] ? 'ok' : a >= t[1] ? 'dev' : 'hard';
}
// 촬영 품질 검사: 분석해도 되는 사진인지. ai = 인식 당시 가시도 정보
function quality(view, ptsN, w, h, ai) {
  const R = [];
  if (!ptsN) return { ok: false, reasons: ['관절점을 찾지 못했어요'] };
  if (view === 'bend') return { ok: !!(ptsN.bL && ptsN.bR), reasons: ptsN.bL ? [] : ['등 높은 점 두 개를 찍어 주세요'] };
  const need = view === 'side' ? ['ear', 'sh', 'hip', 'knee', 'ank'] : ['earL', 'earR', 'shL', 'shR', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankL', 'ankR'];
  if (need.some(k => !ptsN[k])) return { ok: false, reasons: ['관절점이 빠져 있어요'] };
  const p = px(ptsN, w, h);
  const Y = k => view === 'side' ? p[k].y : (p[k + 'L'].y + p[k + 'R'].y) / 2, X = k => view === 'side' ? p[k].x : (p[k + 'L'].x + p[k + 'R'].x) / 2;
  const bh = Y('ank') - Y('ear');
  const order = ['ear', 'sh', 'hip', 'knee', 'ank'].every((k, i, a) => i === 0 || Y(k) - Y(a[i - 1]) > Math.abs(bh) * 0.03);
  if (!order || bh <= 0) R.push('머리가 위, 발이 아래로 서 있는 사진이 아니에요 (사진이 돌아갔거나 인식이 틀렸어요)');
  else {
    if (bh < h * 0.45) R.push('몸이 너무 작게 찍혔어요. 전신이 화면 세로를 거의 채우게 찍어 주세요');
    const ax = deg(Math.atan2(Math.abs(X('ear') - X('ank')), bh));
    if (ax > (view === 'side' ? 20 : 12)) R.push('몸이 기울어 찍혔어요. 카메라를 수평으로 들고 똑바로 선 자세로 찍어 주세요');
    if (view !== 'side') {
      const sw = Math.abs(p.shL.x - p.shR.x);
      if (sw < bh * 0.12) R.push(`몸이 옆으로 돌아가 있어요. ${view === 'front' ? '정면' : '뒤'}을 보고 서 주세요`);
      if (tilt(p.shL, p.shR) > 12 || tilt(p.hipL, p.hipR) > 12) R.push('어깨·골반 점 인식이 어긋났어요. 다시 찍어 주세요');
    }
  }
  const edge = Object.entries(ptsN).some(([k, q]) => k !== 'nose' && (q.x < 0.005 || q.x > 0.995 || q.y < 0.005 || q.y > 0.995));
  if (edge || ai?.cut) R.push('머리나 발이 사진 밖으로 잘렸어요. 전신이 다 나오게 찍어 주세요');
  if (ai?.none) R.push('AI가 사람을 찾지 못했어요. 밝은 곳에서 전신이 나오게 다시 찍어 주세요');
  else if (ai && ai.lowVis != null && ai.lowVis < (view === 'side' ? 0.2 : 0.35) && (view !== 'side' || ai.sv)) R.push('가려진 관절이 있어요 (팔·옷·물건). 팔을 몸에서 살짝 떼고 몸에 붙는 옷으로 찍어 주세요');
  return { ok: !R.length, reasons: R };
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
    const r = computeView(v, d.pts, d.w, d.h, test.height);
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
  scolio: { t: '등 좌우 높이 차이(척추측만 의심)', tight: ['솟은 쪽 척추기립근', '요방형근'], weak: ['반대쪽 척추기립근', '복사근'], eff: '척추가 옆으로 휘거나 돌아가 있으면 등 한쪽 근육만 계속 긴장합니다.', risk: ['척추측만증 가능성', '등·허리 통증', '어깨·골반 높이 차이 악화'], rel: ['솟은 쪽 옆구리 스트레칭 30초'], str: ['버드독 좌우 10회 × 3세트', '사이드 플랭크(약한 쪽 더) 30초 × 3세트', '데드버그 10회 × 3세트'], hab: ['7° 이상이면 정형외과 X-ray(척추 전장) 확인', '한쪽으로만 가방 메기·다리 꼬기 줄이기'] },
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
  bend: [['bL', 'bR']],
  back: [['shL', 'shR'], ['shL', 'hipL'], ['shR', 'hipR'], ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankL'], ['hipR', 'kneeR'], ['kneeR', 'ankR'], ['ankL', 'heelL'], ['ankR', 'heelR']]
};
function drawPose(cv, img, view, pts, opt = {}) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  cv.width = W; cv.height = H;
  const c = cv.getContext('2d'); c.drawImage(img, 0, 0, W, H);
  if (!pts) return;
  if (opt.bad) { c.fillStyle = '#000000a8'; c.fillRect(0, 0, W, H); const f2 = Math.round(W / 14); c.font = `800 ${f2}px Pretendard,sans-serif`; c.fillStyle = '#ff8a3d'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('재촬영 필요', W / 2, H / 2 - f2 * .7); c.font = `600 ${Math.round(f2 * .55)}px Pretendard,sans-serif`; c.fillStyle = '#fff'; c.fillText('이 사진은 분석하지 않았어요', W / 2, H / 2 + f2 * .4); c.textAlign = 'left'; c.textBaseline = 'alphabetic'; if (!opt.edit) return; }
  const P = k => ({ x: pts[k].x * W, y: pts[k].y * H });
  const lw = Math.max(2, W / 260), COL = { ok: '#4cc38a', warn: '#f2b632', bad: '#ef5b5b' };
  const res = opt.res || computeView(view, pts, W, H, opt.height);
  const CL = opt.cls || {}, COL2 = { ok: '#4cc38a', dev: '#ff8a3d', hard: '#9aa3ad' }, ck = k => CL[k] || clsOf(k, res[k].v), stc = k => COL2[ck(k)];
  // 기준 수직선
  const base = view === 'side' ? P('ank') : view === 'bend' ? mid(P('bL'), P('bR')) : mid(P('ankL'), P('ankR'));
  c.setLineDash([lw * 4, lw * 3]); c.strokeStyle = '#4fd1ffaa'; c.lineWidth = lw;
  c.beginPath(); c.moveTo(base.x, 0); c.lineTo(base.x, H); c.stroke(); c.setLineDash([]);
  // 바른 자세 기준 위치(흰 빈 원)와 실제 위치 비교
  if (!opt.edit && view !== 'bend') {
    const k = cmPerPx(view, Object.fromEntries(Object.keys(pts).map(q => [q, P(q)])), opt.height);
    const ghost = (ix, iy, ax, ay, label) => {
      c.setLineDash([lw * 2, lw * 2]); c.strokeStyle = '#ffffffcc'; c.lineWidth = lw * .8;
      c.beginPath(); c.arc(ix, iy, Math.max(5, W / 90), 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
      if (Math.hypot(ax - ix, ay - iy) > W / 80) { c.strokeStyle = '#ffffff99'; c.beginPath(); c.moveTo(ix, iy); c.lineTo(ax, ay); c.stroke(); if (label) { c.font = `700 ${Math.max(11, Math.round(W / 32))}px Pretendard,sans-serif`; c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 3; c.textAlign = 'center'; c.strokeText(label, (ix + ax) / 2, iy - W / 60); c.fillText(label, (ix + ax) / 2, iy - W / 60); c.textAlign = 'left'; } }
    };
    if (view === 'side') {
      for (const q of ['ear', 'sh', 'hip', 'knee']) if (pts[q]) { const A = P(q), d = A.x - base.x; ghost(base.x, A.y, A.x, A.y, ''); }
    } else {
      const sgnL = view === 'front' ? 1 : -1;
      for (const q of ['ear', 'sh', 'hip', 'knee']) if (pts[q + 'L'] && pts[q + 'R']) {
        const A = P(q + 'L'), B = P(q + 'R'), y = (A.y + B.y) / 2, half = Math.abs(A.x - B.x) / 2;
        ghost(base.x + sgnL * half, y, A.x, A.y); ghost(base.x - sgnL * half, y, B.x, B.y);
      }
    }
  }
  // 뼈대
  c.strokeStyle = '#ffd23fcc'; c.lineWidth = lw * 1.2; c.lineCap = 'round';
  for (const [a, b] of BONES[view]) { if (!pts[a] || !pts[b]) continue; const A = P(a), B = P(b); c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y); c.stroke(); }
  // 각도 표시
  const fs = Math.max(14, Math.round(W / (opt.edit ? 24 : 17)));
  const tag = (x, y, txt, col, align = 'center') => {
    c.font = `800 ${fs}px Pretendard,sans-serif`; const tw = c.measureText(txt).width, pd = fs * .35, bw = tw + pd * 2, bh = fs * 1.35;
    let bx = align === 'left' ? x : align === 'right' ? x - bw : x - bw / 2; bx = Math.max(2, Math.min(W - bw - 2, bx)); const by = Math.max(2, Math.min(H - bh - 2, y - bh / 2));
    c.fillStyle = '#000000c0'; c.beginPath(); c.roundRect ? c.roundRect(bx, by, bw, bh, fs * .3) : c.rect(bx, by, bw, bh); c.fill();
    c.strokeStyle = col; c.lineWidth = Math.max(1.5, lw * .7); c.stroke();
    c.fillStyle = col; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText(txt, bx + pd, by + bh / 2 + fs * .04);
  };
  const tri = (x, y, col, down = true) => { const s = fs * .45; c.fillStyle = col; c.beginPath(); c.moveTo(x - s, y + (down ? -s : s)); c.lineTo(x + s, y + (down ? -s : s)); c.lineTo(x, y + (down ? s : -s)); c.closePath(); c.fill(); };
  const val = k => { const it = ITEMS[k]; return (it.signed && res[k].v > 0 ? '+' : '') + r1(res[k].v) + it.unit; };
  if (!opt.edit || opt.angles) {
    for (const [k, r] of Object.entries(res)) {
      const col = stc(k);
      if (r.line) { // 좌우 높이: 실제 선 + 수평 기준선 + 낮은 쪽 표시
        let A = P(r.line[0]), B = P(r.line[1]); if (A.x > B.x) [A, B] = [B, A];
        const ext = (B.x - A.x) * .18, hiY = Math.min(A.y, B.y);
        c.setLineDash([lw * 3, lw * 2]); c.strokeStyle = '#ffffffaa'; c.lineWidth = lw * .8;
        c.beginPath(); c.moveTo(A.x - ext, hiY); c.lineTo(B.x + ext, hiY); c.stroke(); c.setLineDash([]);
        const dx = B.x - A.x, dy = B.y - A.y; c.strokeStyle = col; c.lineWidth = lw * 1.6;
        c.beginPath(); c.moveTo(A.x - dx * .18, A.y - dy * .18); c.lineTo(B.x + dx * .18, B.y + dy * .18); c.stroke();
        if (ck(k) === 'dev') { const low = A.y > B.y ? A : B; tri(low.x, low.y + fs * .9, col); }
      }
      if (r.at && pts[r.at] && ck(k) !== 'ok') { const q = P(r.at); c.strokeStyle = col; c.lineWidth = lw * 1.4; c.beginPath(); c.arc(q.x, q.y, fs * .75, 0, Math.PI * 2); c.stroke(); }
    }
    if (view === 'side' && pts.sh && pts.ear) { // 거북목: 어깨 수직선과 귀
      const S = P('sh'), E = P('ear'); c.setLineDash([lw * 3, lw * 2]); c.strokeStyle = '#ffffffaa'; c.lineWidth = lw * .8;
      c.beginPath(); c.moveTo(S.x, S.y); c.lineTo(S.x, E.y - fs); c.stroke(); c.setLineDash([]);
      c.strokeStyle = stc('fhead'); c.lineWidth = lw * 1.6; c.beginPath(); c.moveTo(S.x, S.y); c.lineTo(E.x, E.y); c.stroke();
    }
    if (view === 'back' && res.leanB) { const ms = mid(P('shL'), P('shR')), mh = mid(P('hipL'), P('hipR')); c.strokeStyle = stc('leanB'); c.lineWidth = lw * 1.4; c.beginPath(); c.moveTo(mh.x, mh.y); c.lineTo(ms.x, ms.y); c.stroke(); }
  }
  // 점
  const r = Math.max(4, W / 110) * (opt.edit ? 1.5 : 1);
  for (const k of Object.keys(pts)) {
    if (k === 'nose' && view !== 'side' && !opt.edit) continue;
    const p = P(k); c.beginPath(); c.arc(p.x, p.y, r, 0, Math.PI * 2);
    c.fillStyle = k === opt.active ? '#fff' : (opt.check || []).includes(k) ? '#ff3b3b' : '#f26a2e'; c.fill();
    c.lineWidth = lw * .8; c.strokeStyle = '#000a'; c.stroke();
    if (opt.edit) { c.font = `600 ${Math.round(r * 1.8)}px Pretendard,sans-serif`; c.textBaseline = 'alphabetic'; c.textAlign = 'left'; c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = r * .5; const t = ptLabel(k); c.strokeText(t, p.x + r * 1.4, p.y - r); c.fillText(t, p.x + r * 1.4, p.y - r); }
  }
  // 돋보기: 점을 끌 때 손가락에 가려지지 않게 확대해서 보여줌
  if (opt.edit && opt.active && pts[opt.active]) {
    const p = P(opt.active), R = W * .17, Z = 2.6, cx = p.x < W / 2 ? W - R - 8 : R + 8, cy = R + 8;
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.clip();
    c.drawImage(img, p.x - R / Z, p.y - R / Z, 2 * R / Z, 2 * R / Z, cx - R, cy - R, 2 * R, 2 * R);
    c.strokeStyle = '#ff3b3b'; c.lineWidth = 2; c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.moveTo(cx, cy - R); c.lineTo(cx, cy + R); c.stroke();
    c.restore(); c.strokeStyle = '#fff'; c.lineWidth = 3; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.font = `700 ${Math.round(R * .18)}px Pretendard,sans-serif`; c.fillStyle = '#fff'; c.textAlign = 'center'; c.fillText(ptLabel(opt.active), cx, cy + R + R * .2); c.textAlign = 'left';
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


export { TH, clsOf, quality, detectPose, normalizePhoto, $, esc, VIEWS, VIEW_LR, PARTS, today, uid, toast, loadPoser, toPoints, ITEMS, computeView, status, itemScore, ST, grade, GRADE_TXT, GRADE_COL, strictScore, summarize, fmtV, PAT, bodySvg, muscleMarks, drawPose, loadImg, fileToData, r1 };
