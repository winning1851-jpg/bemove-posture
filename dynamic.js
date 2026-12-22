// 동작 분석: 오버헤드 스쿼트 5회, 한발서기 10초 (영상 → 프레임별 자세 인식)
import { loadPoser, loadImg } from './analysis.js?v=21';

const deg = r => r * 180 / Math.PI;
const r1 = v => Math.round(v * 10) / 10;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const tiltDeg = (a, b) => deg(Math.atan2(Math.abs(a.y - b.y), Math.abs(a.x - b.x)));

// 기준: lo=정상 경계, hi=위험 경계, rev=값이 클수록 좋음
export const DYN = {
  ohsDepth: { name: '앉는 깊이', unit: '%', lo: 40, hi: 25, rev: true, how: '서 있을 때보다 골반이 내려간 거리 (다리 길이 대비). 허벅지가 바닥과 평행이면 약 45%' },
  ohsValA: { name: '무릎 안쪽 모임 ◀', unit: '°', lo: 8, hi: 15, how: '가장 깊이 앉았을 때 엉덩이-무릎-발목 선이 안쪽으로 꺾인 각도 (사진 왼쪽 다리)' },
  ohsValB: { name: '무릎 안쪽 모임 ▶', unit: '°', lo: 8, hi: 15, how: '가장 깊이 앉았을 때 엉덩이-무릎-발목 선이 안쪽으로 꺾인 각도 (사진 오른쪽 다리)' },
  ohsShift: { name: '무게중심 좌우 쏠림', unit: '%', lo: 8, hi: 15, how: '앉았을 때 골반 가운데가 두 발 가운데에서 옆으로 벗어난 거리 (발 너비 대비)' },
  ohsPelvis: { name: '앉을 때 골반 기울기', unit: '°', lo: 3, hi: 6, how: '앉았을 때 양쪽 골반을 이은 선이 수평선과 이루는 각도' },
  ohsTrunk: { name: '상체 숙임(정강이 대비)', unit: '°', lo: 10, hi: 20, how: '앉았을 때 상체 기울기에서 정강이 기울기를 뺀 값. 상체와 정강이가 나란하면 0°' },
  ohsArm: { name: '팔 앞으로 떨어짐', unit: '°', lo: 15, hi: 30, how: '앉았을 때 어깨-손목 선이 수직에서 앞으로 기운 각도' },
  ohsHeel: { name: '뒤꿈치 들림', unit: '%', lo: 2, hi: 4, how: '앉았을 때 뒤꿈치가 바닥에서 올라간 높이 (다리 길이 대비)' },
  slsTime: { name: '버틴 시간', unit: '초', lo: 10, hi: 5, rev: true, how: '한 발로 서서 들어 올린 발이 바닥에 닿기 전까지 시간 (10초 목표)' },
  slsSway: { name: '몸 흔들림', unit: '%', lo: 3, hi: 6, how: '버티는 동안 골반 가운데가 좌우로 움직인 폭 (다리 길이 대비)' },
  slsDrop: { name: '골반 처짐', unit: '°', lo: 3, hi: 6, how: '든 다리 쪽 골반이 수평선보다 내려간 최대 각도 (트렌델렌버그 징후)' },
  slsKnee: { name: '버티는 무릎 안쪽 모임', unit: '°', lo: 6, hi: 12, how: '버티는 다리의 엉덩이-무릎-발목 선이 안쪽으로 꺾인 최대 각도' },
  slsTrunk: { name: '상체 옆 기울기', unit: '°', lo: 4, hi: 8, how: '골반 가운데-어깨 가운데 선이 수직에서 옆으로 기운 최대 각도' }
};
export function dynStatus(k, v) { const d = DYN[k]; if (v == null) return 'ok'; return d.rev ? (v >= d.lo ? 'ok' : v >= d.hi ? 'warn' : 'bad') : (v < d.lo ? 'ok' : v < d.hi ? 'warn' : 'bad'); }

// 영상 → 프레임별 관절 좌표 (0~1). onProg(0~100)
export async function framesFromVideo(file, fps = 8, onProg) {
  const pl = await loadPoser();
  const url = URL.createObjectURL(file);
  const vid = document.createElement('video'); vid.muted = true; vid.playsInline = true; vid.preload = 'auto'; vid.src = url;
  try {
    await new Promise((ok, no) => { vid.onloadeddata = ok; vid.onerror = () => no(new Error('video')); setTimeout(() => no(new Error('timeout')), 20000); });
    const dur = Math.min(vid.duration || 0, 40); if (!dur) throw new Error('duration');
    const W = vid.videoWidth, H = vid.videoHeight, s = Math.min(1, 640 / Math.max(W, H));
    const cv = document.createElement('canvas'); cv.width = Math.round(W * s); cv.height = Math.round(H * s); const g = cv.getContext('2d');
    const out = []; let best = null;
    const seek = t => new Promise(ok => { const h = () => { vid.removeEventListener('seeked', h); ok(); }; vid.addEventListener('seeked', h); vid.currentTime = t; setTimeout(ok, 1500); });
    for (let t = 0; t < dur; t += 1 / fps) {
      await seek(t); g.drawImage(vid, 0, 0, cv.width, cv.height);
      let lm = null; try { lm = pl.detect(cv).landmarks?.[0] || null; } catch { }
      out.push({ t, lm: lm ? lm.map(p => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })) : null });
      onProg?.(Math.round(t / dur * 100));
    }
    return { frames: out, w: cv.width, h: cv.height, grab: async t => { await seek(t); g.drawImage(vid, 0, 0, cv.width, cv.height); const c2 = document.createElement('canvas'); c2.width = cv.width; c2.height = cv.height; c2.getContext('2d').drawImage(cv, 0, 0); return c2; } };
  } finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
}

// 좌표 정리: 사진 왼쪽/오른쪽 다리로 정렬 + 3프레임 이동평균
const PAIRS = { sh: [11, 12], wr: [15, 16], hip: [23, 24], knee: [25, 26], ank: [27, 28], heel: [29, 30], toe: [31, 32], ear: [7, 8] };
function frontPts(lm, W, H) {
  const P = i => ({ x: lm[i].x * W, y: lm[i].y * H });
  const o = { nose: P(0) };
  for (const [k, [a, b]] of Object.entries(PAIRS)) { const [A, B] = [P(a), P(b)].sort((u, v) => u.x - v.x); o[k + 'A'] = A; o[k + 'B'] = B; }
  return o;
}
function sidePts(lm, W, H) {
  const ks = ['sh', 'hip', 'knee', 'ank', 'heel', 'toe', 'ear', 'wr'];
  const vis = s => ks.reduce((t, k) => t + lm[PAIRS[k][s]].v, 0), s = vis(0) >= vis(1) ? 0 : 1;
  const o = { nose: { x: lm[0].x * W, y: lm[0].y * H } };
  for (const k of ks) { const i = PAIRS[k][s]; o[k] = { x: lm[i].x * W, y: lm[i].y * H }; }
  return o;
}
function smooth(list) {
  return list.map((f, i) => {
    if (!f.p) return f; const nb = [list[i - 1], f, list[i + 1]].filter(x => x?.p);
    const p = {}; for (const k of Object.keys(f.p)) p[k] = { x: nb.reduce((s, x) => s + x.p[k].x, 0) / nb.length, y: nb.reduce((s, x) => s + x.p[k].y, 0) / nb.length };
    return { ...f, p };
  });
}
// 무릎이 엉덩이-발목 선에서 몸 안쪽으로 꺾인 각도 (+ 안쪽)
function inwardKnee(h, k, a, centerX) {
  // 엉덩이-발목 선에서 무릎이 몸 가운데 쪽으로 들어간 각도(+), 바깥쪽이면 (-)
  const v1 = { x: h.x - k.x, y: h.y - k.y }, v2 = { x: a.x - k.x, y: a.y - k.y };
  const c = (v1.x * v2.x + v1.y * v2.y) / ((Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)) || 1);
  const ang = 180 - deg(Math.acos(Math.max(-1, Math.min(1, c))));
  const t = (k.y - h.y) / ((a.y - h.y) || 1e-6), lineX = h.x + (a.x - h.x) * t;
  if (Math.abs(k.x - lineX) < 1) return 0;
  return Math.sign(k.x - lineX) === Math.sign(centerX - lineX) ? ang : -ang;
}

/* ---------- 오버헤드 스쿼트 ---------- */
export async function analyzeOHS(file, view, onProg) {
  const V = await framesFromVideo(file, 8, onProg);
  const W = V.w, H = V.h;
  let fr = V.frames.map(f => ({ t: f.t, p: f.lm ? (view === 'side' ? sidePts(f.lm, W, H) : frontPts(f.lm, W, H)) : null }));
  fr = smooth(fr);
  const ok = fr.filter(f => f.p); if (ok.length < 8) throw new Error('사람을 충분히 찾지 못했어요');
  const hipY = f => view === 'side' ? f.p.hip.y : (f.p.hipA.y + f.p.hipB.y) / 2;
  const ankY = f => view === 'side' ? f.p.ank.y : (f.p.ankA.y + f.p.ankB.y) / 2;
  const ys = ok.map(hipY), base = median([...ys].sort((a, b) => a - b).slice(0, Math.max(3, Math.round(ys.length * .2))));
  const leg = median(ok.map(f => ankY(f) - hipY(f)).filter((_, i) => ys[i] - base < 0.05 * (ankY(ok[i]) - base))) || (median(ok.map(ankY)) - base);
  const depth = f => (hipY(f) - base) / leg;
  // 반복 찾기: 15% 이상 내려간 구간마다 가장 깊은 프레임
  const reps = []; let cur = null;
  for (const f of ok) { const d = depth(f); if (d > 0.15) { if (!cur || d > depth(cur)) cur = f; } else if (cur) { reps.push(cur); cur = null; } }
  if (cur) reps.push(cur);
  if (!reps.length) throw new Error('앉았다 일어나는 동작을 찾지 못했어요');
  const m = {}, per = [];
  const heel0 = view === 'side' ? median(ok.filter(f => depth(f) < 0.05).map(f => f.p.heel.y)) : 0;
  for (const f of reps) {
    const p = f.p, r = { t: f.t, depth: depth(f) * 100 };
    if (view === 'side') {
      const dir = Math.sign(p.toe.x - p.heel.x) || 1;
      const trunk = deg(Math.atan2((p.sh.x - p.hip.x) * dir, p.hip.y - p.sh.y)), tibia = deg(Math.atan2((p.knee.x - p.ank.x) * dir, p.ank.y - p.knee.y));
      r.trunk = trunk - tibia; r.arm = Math.max(0, deg(Math.atan2((p.wr.x - p.sh.x) * dir, p.sh.y - p.wr.y)));
      r.heel = Math.max(0, (heel0 - p.heel.y) / leg * 100);
    } else {
      const cx = (p.hipA.x + p.hipB.x) / 2;
      r.valA = inwardKnee(p.hipA, p.kneeA, p.ankA, cx); r.valB = inwardKnee(p.hipB, p.kneeB, p.ankB, cx);
      const aw = Math.abs(p.ankB.x - p.ankA.x) || 1; r.shift = (cx - (p.ankA.x + p.ankB.x) / 2) / aw * 100;
      r.pelvis = tiltDeg(p.hipA, p.hipB);
    }
    per.push(r);
  }
  const maxAbs = k => per.reduce((b, r) => Math.abs(r[k]) > Math.abs(b) ? r[k] : b, 0);
  m.ohsDepth = r1(median(per.map(r => r.depth)));
  if (view === 'side') { m.ohsTrunk = r1(Math.max(0, median(per.map(r => r.trunk)))); m.ohsArm = r1(median(per.map(r => r.arm))); m.ohsHeel = r1(median(per.map(r => r.heel))); }
  else { m.ohsValA = r1(Math.max(0, maxAbs('valA'))); m.ohsValB = r1(Math.max(0, maxAbs('valB'))); const sh = maxAbs('shift'); m.ohsShift = r1(Math.abs(sh)); m.ohsShiftDir = Math.sign(sh); m.ohsPelvis = r1(Math.max(...per.map(r => r.pelvis))); }
  // 가장 깊은 반복 장면 + 깊이 그래프
  const worst = reps.reduce((b, f) => depth(f) > depth(b) ? f : b, reps[0]);
  const snap = await snapshot(V, worst, view);
  const curve = fr.map(f => f.p ? r1(depth(f) * 100) : null);
  return { type: 'ohs', view, reps: reps.length, m, snap, curve, repT: reps.map(f => f.t), dur: r1(fr[fr.length - 1].t) };
}

/* ---------- 한발서기 ---------- */
export async function analyzeSLS(file, onProg) {
  const V = await framesFromVideo(file, 10, onProg);
  const W = V.w, H = V.h;
  let fr = smooth(V.frames.map(f => ({ t: f.t, p: f.lm ? frontPts(f.lm, W, H) : null })));
  const ok = fr.filter(f => f.p); if (ok.length < 10) throw new Error('사람을 충분히 찾지 못했어요');
  const leg = median(ok.map(f => (f.p.ankA.y + f.p.ankB.y) / 2 - (f.p.hipA.y + f.p.hipB.y) / 2)) || 1;
  // 들어 올린 발: 두 발목 높이 차이가 다리 길이의 6% 이상
  const lifted = f => { const d = f.p.ankA.y - f.p.ankB.y; return Math.abs(d) > 0.06 * leg ? (d < 0 ? 'A' : 'B') : null; };
  const segs = []; let s = null, gap = 0;
  for (const f of fr) {
    const l = f.p ? lifted(f) : (s ? s.side : null);
    if (l && s && l === s.side) { s.fs.push(f); gap = 0; }
    else if (s && gap < 3 && !l) { gap++; }
    else { if (s) segs.push(s); s = l ? { side: l, fs: [f] } : null; gap = 0; }
  }
  if (s) segs.push(s);
  const good = segs.filter(x => x.fs.length && x.fs[x.fs.length - 1].t - x.fs[0].t >= 1).map(x => ({ ...x, fs: x.fs.filter(f => f.p) }));
  if (!good.length) throw new Error('한 발로 선 구간을 찾지 못했어요');
  const res = {};
  for (const sg of good) {
    const stance = sg.side === 'A' ? 'B' : 'A'; // 버티는 다리 (사진 기준 A=왼쪽, B=오른쪽)
    const key = stance === 'A' ? 'L' : 'R';
    if (res[key] && res[key].m.slsTime >= sg.fs[sg.fs.length - 1].t - sg.fs[0].t) continue;
    const t0 = sg.fs[0].t, time = Math.min(10, sg.fs[sg.fs.length - 1].t - t0);
    const steady = sg.fs.filter(f => f.t - t0 >= 0.5);
    const hx = steady.map(f => (f.p.hipA.x + f.p.hipB.x) / 2);
    const sway = hx.length ? (Math.max(...hx) - Math.min(...hx)) / leg * 100 : 0;
    let drop = 0, knee = 0, trunk = 0;
    for (const f of steady) {
      const p = f.p, liftHip = p['hip' + sg.side], stHip = p['hip' + stance];
      const d = deg(Math.atan2(liftHip.y - stHip.y, Math.abs(liftHip.x - stHip.x))); drop = Math.max(drop, d);
      const cx = (p.hipA.x + p.hipB.x) / 2; knee = Math.max(knee, inwardKnee(p['hip' + stance], p['knee' + stance], p['ank' + stance], cx));
      const ms = mid(p.shA, p.shB), mh = mid(p.hipA, p.hipB); trunk = Math.max(trunk, Math.abs(deg(Math.atan2(ms.x - mh.x, mh.y - ms.y))));
    }
    const path = steady.map(f => { const h = mid(f.p.hipA, f.p.hipB); return { x: h.x / leg, y: h.y / leg }; });
    const snapF = steady[Math.floor(steady.length / 2)] || sg.fs[0];
    res[key] = { m: { slsTime: r1(time), slsSway: r1(sway), slsDrop: r1(Math.max(0, drop)), slsKnee: r1(Math.max(0, knee)), slsTrunk: r1(trunk) }, path, snap: await snapshot(V, snapF, 'front'), arrow: stance === 'A' ? '◀' : '▶' };
  }
  return { type: 'sls', sides: res };
}

// 대표 장면에 뼈대를 그려 작은 jpeg로
async function snapshot(V, f, view) {
  const c = await V.grab(f.t), g = c.getContext('2d'), p = f.p, lw = Math.max(2, c.width / 200);
  g.strokeStyle = '#ffd23f'; g.lineWidth = lw * 1.4; g.lineCap = 'round';
  const L = (a, b) => { if (!p[a] || !p[b]) return; g.beginPath(); g.moveTo(p[a].x, p[a].y); g.lineTo(p[b].x, p[b].y); g.stroke(); };
  if (view === 'side') { L('ear', 'sh'); L('sh', 'hip'); L('hip', 'knee'); L('knee', 'ank'); L('ank', 'heel'); L('heel', 'toe'); L('sh', 'wr'); }
  else { for (const s of ['A', 'B']) { L('sh' + s, 'hip' + s); L('hip' + s, 'knee' + s); L('knee' + s, 'ank' + s); L('sh' + s, 'wr' + s); } L('shA', 'shB'); L('hipA', 'hipB'); }
  g.fillStyle = '#f26a2e'; for (const q of Object.values(p)) { g.beginPath(); g.arc(q.x, q.y, lw * 1.6, 0, Math.PI * 2); g.fill(); }
  const k = Math.min(1, 420 / Math.max(c.width, c.height)), o = document.createElement('canvas'); o.width = Math.round(c.width * k); o.height = Math.round(c.height * k);
  o.getContext('2d').drawImage(c, 0, 0, o.width, o.height); return o.toDataURL('image/jpeg', .7);
}

/* ---------- 결과 그리기 (HTML) ---------- */
const ST2 = { ok: ['정상', 't-ok', '#4cc38a'], warn: ['주의', 't-warn', '#f2b632'], bad: ['위험', 't-bad', '#ef5b5b'] };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function metricRows(m) {
  return Object.entries(m).filter(([k]) => DYN[k]).map(([k, v]) => {
    const d = DYN[k], st = dynStatus(k, v), rng = d.rev ? `정상 ${d.lo}${d.unit} 이상` : `정상 ${d.lo}${d.unit} 미만`;
    const dirTxt = k === 'ohsShift' && v >= DYN.ohsShift.lo ? (m.ohsShiftDir > 0 ? ' →' : ' ←') : '';
    return `<div class="dm"><div><b>${esc(d.name)}</b><div class="mute" style="font-size:11.5px">${esc(d.how)}</div></div><div style="text-align:right;white-space:nowrap"><b style="font-size:18px">${v}${d.unit}${dirTxt}</b><div><span class="mute" style="font-size:11.5px">${rng}</span> <span class="tag ${ST2[st][1]}">${ST2[st][0]}</span></div></div></div>`;
  }).join('');
}
function curveSvg(curve, repT, dur) {
  const n = curve.length; if (!n) return '';
  const mx = Math.max(50, ...curve.filter(v => v != null));
  const pts = curve.map((v, i) => v == null ? null : `${(i / (n - 1) * 300).toFixed(1)},${(90 - v / mx * 80).toFixed(1)}`).filter(Boolean).join(' ');
  return `<svg viewBox="0 0 300 100" style="width:100%;max-width:460px;height:auto;background:#1a1a1a;border-radius:10px;display:block"><line x1="0" x2="300" y1="${90 - 40 / mx * 80}" y2="${90 - 40 / mx * 80}" stroke="#4cc38a55" stroke-dasharray="4 4"/><polyline points="${pts}" fill="none" stroke="#f26a2e" stroke-width="2"/>${repT.map(t => `<circle cx="${(t / (dur || 1) * 300).toFixed(1)}" cy="8" r="3" fill="#ffd23f"/>`).join('')}<text x="4" y="98" font-size="9" fill="#888">앉는 깊이 변화 (초록 점선 = 정상 깊이 40%)</text></svg>`;
}
function pathSvg(path) {
  if (!path?.length) return '';
  const xs = path.map(p => p.x), ys = path.map(p => p.y), cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2, S = 900; // 다리 길이 1 = 900px 기준 확대
  const pts = path.map(p => `${(60 + (p.x - cx) * S).toFixed(1)},${(60 + (p.y - cy) * S).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 120 120" style="width:120px;height:120px;background:#1a1a1a;border-radius:10px"><circle cx="60" cy="60" r="27" fill="none" stroke="#4cc38a55" stroke-dasharray="3 3"/><polyline points="${pts}" fill="none" stroke="#f26a2e" stroke-width="1.5"/><text x="60" y="114" font-size="9" fill="#888" text-anchor="middle">골반 흔들림 궤적</text></svg>`;
}
export function dynHtml(dyn) {
  if (!dyn) return '';
  let h = '';
  if (dyn.ohs) {
    const o = dyn.ohs;
    h += `<div class="dyn"><div class="dyn-h"><b>오버헤드 스쿼트</b><span class="mute">${o.view === 'side' ? '옆에서' : '정면에서'} · ${o.reps}회 인식</span></div>
      <div class="dyn-b"><img src="${o.snap}" alt="가장 깊이 앉은 장면"><div style="display:grid;gap:8px">${curveSvg(o.curve, o.repT, o.dur)}${metricRows(o.m)}</div></div></div>`;
  }
  if (dyn.sls) {
    h += `<div class="dyn"><div class="dyn-h"><b>한발서기 10초</b><span class="mute">◀ ▶ 는 사진에서 버티는 다리 쪽</span></div><div class="sls">${['L', 'R'].filter(k => dyn.sls.sides[k]).map(k => { const s = dyn.sls.sides[k]; return `<div class="sls-c"><b>${s.arrow} 다리로 서기</b><div class="sls-top"><img src="${s.snap}" alt="한발서기 장면">${pathSvg(s.path)}</div><div>${metricRows(s.m)}</div></div>`; }).join('')}</div></div>`;
  }
  return h;
}
export function dynSummary(dyn) {
  const c = { ok: 0, warn: 0, bad: 0 };
  const add = m => Object.entries(m).forEach(([k, v]) => { if (DYN[k]) c[dynStatus(k, v)]++; });
  if (dyn?.ohs) add(dyn.ohs.m); if (dyn?.sls) Object.values(dyn.sls.sides).forEach(s => add(s.m));
  return c;
}
