// 비무브짐 천곡점 체형분석기 · 로그인/클라우드 버전
import { detectPose, normalizePhoto, $, esc, VIEWS, today, uid, toast, loadPoser, quality, drawPose, loadImg } from './analysis.js?v=24';
import { assess, drawCls, CLS, PATS, MUS, FIND, anatomyPair } from './assess.js?v=24';
import { analyzeOHS, analyzeSLS, dynHtml } from './dynamic.js?v=24';
import * as F from './mp/fb.js';
import { firebaseConfig } from './firebase-config.js?v=24';
import { HERO_SVG } from './hero.js?v=24';
import { LOGO_MARK, LOGO_FULL, PUSH_BEYOND } from './logo.js?v=24';

const app = $('#app');
const EMU = new URLSearchParams(location.search).has('emu'); // 로컬 테스트용
let fbApp, auth, db, me = null, trainers = [];

/* ---------------- Firebase ---------------- */
function initFirebase() {
  const cfg = EMU ? { apiKey: 'demo', authDomain: 'demo-bemove.firebaseapp.com', projectId: 'demo-bemove', appId: 'demo' } : firebaseConfig;
  if (!cfg || !cfg.apiKey) return false;
  fbApp = F.initializeApp(cfg);
  auth = F.getAuth(fbApp);
  try { db = F.initializeFirestore(fbApp, { localCache: F.persistentLocalCache({ tabManager: F.persistentSingleTabManager() }) }); }
  catch { db = F.getFirestore(fbApp); }
  if (EMU) { F.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); F.connectFirestoreEmulator(db, '127.0.0.1', 8080); }
  return true;
}
const D = (...p) => F.doc(db, ...p);
const isAdmin = () => me?.role === 'admin';

/* ---------------- 데이터 ---------------- */
async function loadTrainers() {
  if (!isAdmin()) { trainers = [me]; return; }
  const s = await F.getDocs(F.collection(db, 'users'));
  trainers = s.docs.map(d => ({ uid: d.id, ...d.data() })).sort((a, b) => (a.role === 'admin' ? -1 : 0) - (b.role === 'admin' ? -1 : 0) || a.name.localeCompare(b.name));
}
const trainerName = id => trainers.find(t => t.uid === id)?.name || '미지정';
async function listMembers() {
  const c = F.collection(db, 'members');
  const s = await F.getDocs(isAdmin() ? c : F.query(c, F.where('trainerId', '==', me.uid)));
  return s.docs.map(d => ({ ...d.data(), id: d.id }));
}
async function loadMember(id) {
  try {
    const s = await F.getDoc(D('members', id)); if (!s.exists()) return null;
    const ts = await F.getDocs(F.collection(db, 'members', id, 'tests'));
    const tests = ts.docs.map(d => ({ height: s.data().height, ...d.data(), id: d.id })).sort((a, b) => a.date.localeCompare(b.date) || (a.created || 0) - (b.created || 0));
    return { ...s.data(), id, tests };
  } catch (e) { console.error(e); toast('회원 정보를 볼 권한이 없거나 연결이 끊겼어요.'); return null; }
}
function memberData(m) { const { id, tests, ...rest } = m; return rest; }
async function saveMemberInfo(m) { m.updated = Date.now(); await F.setDoc(D('members', m.id), memberData(m)); }
async function refreshSummary(m) {
  const last = m.tests[m.tests.length - 1], s = last ? assess(last) : null;
  Object.assign(m, { testCount: m.tests.length, lastDate: last?.date || '', lastScore: null, lastGrade: '', lastDev: s ? s.counts.dev : null, lastPrio: s ? s.top.map(i => PATS[i.pat].t).slice(0, 2) : [], updated: Date.now() });
  await F.setDoc(D('members', m.id), memberData(m));
}
async function addTest(m, t) {
  t.created = Date.now();
  const { id: _i, ...body } = t; await F.setDoc(D('members', m.id, 'tests', t.id), body);
  m.tests.push(t); m.tests.sort((a, b) => a.date.localeCompare(b.date) || (a.created || 0) - (b.created || 0));
  await refreshSummary(m);
}
async function updateTest(m, t) { const { id, ...rest } = t; await F.setDoc(D('members', m.id, 'tests', t.id), rest); }
async function deleteTest(m, tid) { await F.deleteDoc(D('members', m.id, 'tests', tid)); m.tests = m.tests.filter(t => t.id !== tid); await refreshSummary(m); }
async function deleteMember(m) { for (const t of m.tests) await F.deleteDoc(D('members', m.id, 'tests', t.id)); await F.deleteDoc(D('members', m.id)); }

/* ---------------- 공통 ---------------- */
let route = { name: 'home' };
function go(r) { route = r; render(); window.scrollTo(0, 0); }
async function render() {
  if (!me) return;
  if (isMember()) return route.name === 'result' ? viewResult(me.memberId, route.tid) : viewMyTests();
  if (route.name === 'home') return viewHome();
  if (route.name === 'member') return viewMember(route.id);
  if (route.name === 'capture') return viewCapture(route.id);
  if (route.name === 'result') return viewResult(route.id, route.tid);
  if (route.name === 'trainers' && isAdmin()) return viewTrainers();
  return viewHome();
}
function memberLine(m) { return `${m.gender === 'M' ? '남' : '여'} · ${m.age}세 · ${m.height}cm`; }
function ask(msg) {
  return new Promise(ok => {
    const d = document.createElement('div'); d.className = 'modal';
    d.innerHTML = `<div><p style="margin-top:0">${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="ghost" data-v="0">취소</button><button class="pri" data-v="1">확인</button></div></div>`;
    d.onclick = e => { const b = e.target.closest('[data-v]'); if (b || e.target === d) { d.remove(); ok(b?.dataset.v === '1'); } };
    document.body.append(d); d.querySelector('[data-v="1"]').focus();
  });
}
const trainerOptions = sel => trainers.filter(t => t.active !== false).map(t => `<option value="${esc(t.uid)}" ${t.uid === sel ? 'selected' : ''}>${esc(t.name)}${t.role === 'admin' ? ' (관리자)' : ''}</option>`).join('');
const AUTH_ERR = { 'auth/invalid-credential': '이메일이나 비밀번호가 맞지 않아요.', 'auth/wrong-password': '비밀번호가 맞지 않아요.', 'auth/user-not-found': '등록되지 않은 이메일이에요.', 'auth/email-already-in-use': '이미 쓰고 있는 이메일이에요.', 'auth/weak-password': '비밀번호는 6자 이상이어야 해요.', 'auth/invalid-email': '이메일 형식이 맞지 않아요.', 'auth/too-many-requests': '시도가 너무 많아요. 잠시 뒤 다시 해 주세요.', 'auth/network-request-failed': '인터넷 연결을 확인해 주세요.', 'auth/requires-recent-login': '보안을 위해 다시 로그인한 뒤 바꿔 주세요.' };
const authMsg = e => AUTH_ERR[e?.code] || '문제가 생겼어요: ' + (e?.code || e?.message || '');

/* ---------------- 로그인 (이름 + 연락처 + PIN) ---------------- */
const digits = s => String(s || '').replace(/\D/g, '');
const fmtPhone = d => { d = digits(d); return d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d; };
const phoneEmail = k => `${String(k).replace(/[^0-9r]/g, '')}@staff.bemove-posture.app`;
const pinPw = p => `bm${p}pc`;
const MEMBER_DOMAIN = '@member.bemove-posture.app';
const memberEmail = k => `m${String(k).replace(/[^0-9r]/g, '')}${MEMBER_DOMAIN}`;
const isMemberUser = u => (u?.email || '').endsWith(MEMBER_DOMAIN);
const isMember = () => me?.role === 'member';
const fmtDT = ms => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtD = s => String(s || '').replace(/-/g, '.');
// ?mode=member 로 열면 회원 로그인 탭부터 보여요 (천곡점 앱 개인 PT 페이지의 "체형분석 보기" 버튼)
const URL_MODE = new URLSearchParams(location.search).get('mode');
// 처음 기본 탭: 휴대폰은 회원, 아이패드·컴퓨터는 직원
const isPhone = () => Math.min(screen.width, screen.height) < 600 && matchMedia('(pointer:coarse)').matches;
let loginMode = (URL_MODE === 'member' || URL_MODE === 'staff') ? URL_MODE : (localStorage.getItem('bm-login-mode') || (isPhone() ? 'member' : 'staff'));
if (URL_MODE === 'member' || URL_MODE === 'staff') localStorage.setItem('bm-login-mode', URL_MODE);
const normName = s => String(s || '').replace(/\s/g, '');
// 회원 이름 비교: 센터 기록의 "홍길동PT", "홍길동님", "홍길동(오전)" 도 회원 앱 이름 "홍길동"과 같게 봐요
const memName = s => normName(s).replace(/\(.*?\)/g, '').replace(/(PT|님)+$/i, '');
const validPhone = d => /^01\d{8,9}$/.test(digits(d));
const validPin = p => /^\d{4,6}$/.test(p);
let pendingName = null;

function renderHeader() {
  $('#who').innerHTML = me ? `<span class="mute" style="font-size:13px">${esc(me.name)} · ${isAdmin() ? '관리자' : isMember() ? '회원' : '트레이너'}</span>` : '';
  $('#homeBtn').hidden = !me; $('#acctBtn').hidden = !me; $('#trBtn').hidden = !isAdmin();
  document.querySelector('header').hidden = !me;
  document.body.classList.toggle('out', !me);
}
function installGuide() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '';
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), and = /Android/.test(ua);
  const share = '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-2px" aria-label="공유"><path d="M12 3v12M8 7l4-4 4 4M6 11v9h12v-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const items = [
    ['ios', '아이폰 · 아이패드', `<b>Safari</b>로 열고 공유 버튼 ${share} → <b>홈 화면에 추가</b>. 홈 화면 아이콘으로 바로 열려요.`],
    ['and', '안드로이드', `<b>Chrome</b>으로 열고 오른쪽 위 ⋮ 메뉴 → <b>홈 화면에 추가</b> (또는 앱 설치).`],
    ['pc', '컴퓨터 (윈도우 · 맥)', `Chrome · Edge 주소창 오른쪽의 설치 아이콘(또는 메뉴 → 앱 설치)을 누르면 따로 창이 뜨는 앱이 돼요.`]];
  const mine = ios ? 'ios' : and ? 'and' : 'pc';
  items.sort((x, y) => (y[0] === mine) - (x[0] === mine));
  return `<details class="lg-install" ${ios || and ? 'open' : ''}><summary>📲 휴대폰에 앱으로 설치하기</summary>
    ${items.map(([k, t, d]) => `<div class="li ${k === mine ? 'on' : ''}"><b>${t}${k === mine ? ' <span class="tag t-warn">내 기기</span>' : ''}</b><p>${d}</p></div>`).join('')}
    <p class="mute" style="font-size:12px;margin:6px 0 0">카카오톡에서 열었다면 오른쪽 아래 ⋯ → 다른 브라우저로 열기를 먼저 눌러 주세요.</p></details>`;
}
function loginShell(inner) {
  window.__booted = true;
  const ecg = flip => `<svg class="ecg" viewBox="0 0 120 24" aria-hidden="true"${flip ? ' style="transform:scaleX(-1)"' : ''}><path d="M0 12h52l6-9 7 18 6-14 4 5h45" fill="none" stroke="#ff7a2e" stroke-width="2" stroke-linejoin="round"/></svg>`;
  app.innerHTML = `<div class="lg">
    <section class="lg-hero">
      <div class="lg-push">${PUSH_BEYOND}</div>
      <div class="lg-badge">${ecg(0)}<span>비무브짐 자체 체형분석 시스템</span>${ecg(1)}</div>
      <div class="lg-fig">${HERO_SVG}</div>
      <h2 class="lg-copy">같은 운동을 해도<br>효과가 다른 이유,<br><em>내 체형<svg viewBox="0 0 200 18" preserveAspectRatio="none" aria-hidden="true"><path d="M3 12 C60 4 120 2 197 7" stroke="#ff6a1f" stroke-width="5" fill="none" stroke-linecap="round"/></svg></em>에 있을 수 있습니다.</h2>
      <p class="lg-points"><span>정면 · 옆모습 · 뒷모습 AI 분석</span><span>16개 항목 자세 점수</span><span>맞춤 운동 처방</span></p>
    </section>
    <section class="lg-card">
      <div class="lg-brand">${LOGO_FULL}<span>천곡점 · POSTURE LAB</span></div>
      ${inner}
      ${installGuide()}
      <p class="lg-foot">비무브짐 천곡점 회원 · 직원 전용</p>
    </section></div>`;
}
async function viewLogin(msg = '') {
  let hasAdmin = true;
  if (!viewLogin.known) try { hasAdmin = viewLogin.known = await Promise.race([F.getDoc(D('config', 'admin')).then(s => s.exists()), new Promise(r => setTimeout(() => r(true), 6000))]); } catch { }
  const mem = hasAdmin && loginMode === 'member';
  loginShell(`
    ${hasAdmin ? `<div class="lg-tabs" role="tablist"><button type="button" role="tab" data-mode="member" class="${mem ? 'on' : ''}">회원</button><button type="button" role="tab" data-mode="staff" class="${mem ? '' : 'on'}">직원</button></div>` : ''}
    <h1>${!hasAdmin ? '처음 설정' : mem ? '내 체형분석 보기' : '직원 로그인'}</h1>
    <p class="lg-sub">${!hasAdmin ? '여기서 만든 계정이 전체 관리자가 됩니다.' : mem ? '이름, 연락처, 센터에서 받은 PIN 번호를 넣어 주세요.' : '이름과 연락처, PIN 번호로 들어오세요.'}</p>
    <form id="lf" autocomplete="on">
      <label>이름<input name="name" required maxlength="20" autocomplete="name" placeholder="홍길동"></label>
      <label>연락처<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="010-1234-5678"></label>
      <label>PIN 번호 (숫자 4~6자리)<input name="pin" type="password" required inputmode="numeric" pattern="\\d{4,6}" maxlength="6" autocomplete="${hasAdmin ? 'current-password' : 'new-password'}" placeholder="••••"></label>
      ${hasAdmin ? '' : '<label>PIN 번호 확인<input name="pin2" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="••••"></label>'}
      <p id="le" class="lg-err">${esc(msg)}</p>
      <button class="pri lg-btn">${hasAdmin ? '로그인' : '관리자 계정 만들기'}</button>
    </form>
    ${!hasAdmin ? '' : mem ? '<p class="lg-help"><button class="lg-link" id="mfirst" type="button" style="font-size:14px">처음이신가요? 내 PIN 만들기</button><br>센터에 등록한 이름과 연락처로 직접 PIN 번호를 정할 수 있어요.</p>' : '<p class="lg-help"><button class="lg-link" id="first" type="button" style="font-size:14px">처음 로그인하시나요? PIN 만들기</button><br>PIN 번호를 잊었다면 관리자에게 문의하세요.<br><button class="lg-link" id="legacy" type="button">이메일 계정으로 로그인</button></p>'}`);
  $('#first') && ($('#first').onclick = () => firstPinView());
  $('#mfirst') && ($('#mfirst').onclick = () => memberFirstPinView());
  app.querySelectorAll('.lg-tabs button').forEach(b => b.onclick = () => { loginMode = b.dataset.mode; localStorage.setItem('bm-login-mode', loginMode); viewLogin(); });
  $('#lf').phone.oninput = e => { const d = digits(e.target.value).slice(0, 11); e.target.value = fmtPhone(d) || d; };
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('button'); $('#le').textContent = '';
    const name = f.get('name').trim(), ph = digits(f.get('phone')), pin = f.get('pin');
    if (!validPhone(ph)) { $('#le').textContent = '연락처를 010으로 시작하는 번호로 입력해 주세요.'; return; }
    if (!validPin(pin)) { $('#le').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    if (!hasAdmin && pin !== f.get('pin2')) { $('#le').textContent = 'PIN 번호 확인이 달라요.'; return; }
    b.disabled = true;
    try {
      if (mem) {
        const ml = await F.getDoc(D('mlogins', ph)).catch(() => null);
        if (!ml?.exists()) return memberFirstPinView({ name, ph, note: '아직 PIN 번호를 만들지 않으셨어요. 앞으로 쓸 PIN 번호를 정해 주세요.' });
        pendingName = name; await F.signInWithEmailAndPassword(auth, memberEmail(await loginKey(ph, 'mlogins')), pinPw(pin));
      }
      else if (hasAdmin) {
        pendingName = name;
        try { await F.signInWithEmailAndPassword(auth, phoneEmail(await loginKey(ph)), pinPw(pin)); }
        catch (err) { const inv = await getInvite(ph); if (inv && normName(inv.name) === normName(name)) { pendingName = null; return firstPinView({ name, ph, note: '아직 PIN을 만들지 않으셨어요. 사용할 PIN 번호를 정해 주세요.' }); } throw err; }
      }
      else {
        booting = true;
        const cr = await F.createUserWithEmailAndPassword(auth, phoneEmail(ph), pinPw(pin));
        await F.setDoc(D('config', 'admin'), { uid: cr.user.uid });
        await F.setDoc(D('users', cr.user.uid), { name, phone: ph, role: 'admin', active: true, created: Date.now() });
        booting = false; await onUser(cr.user);
      }
    } catch (err) {
      booting = false; pendingName = null; console.error(err);
      $('#le').textContent = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(err.code) ? '이름, 연락처, PIN 번호를 다시 확인해 주세요.' : err.code === 'auth/email-already-in-use' ? '이미 등록된 연락처예요.' : authMsg(err);
      b.disabled = false;
    }
  };
  $('#legacy') && ($('#legacy').onclick = () => legacyLogin());
}
async function getInvite(ph) { try { const s = await F.getDoc(D('invites', ph)); return s.exists() ? s.data() : null; } catch { return null; } }
// 관리자가 이름·연락처만 등록한 트레이너가 처음 들어와 본인 PIN 만들기
function firstPinView(pre = {}) {
  loginShell(`<h1>처음 로그인</h1><p class="lg-sub">${esc(pre.note || '관리자가 등록한 이름과 연락처를 넣고, 앞으로 쓸 PIN 번호를 정해 주세요.')}</p>
    <form id="lf" autocomplete="on">
      <label>이름<input name="name" required maxlength="20" autocomplete="name" placeholder="홍길동" value="${esc(pre.name || '')}"></label>
      <label>연락처<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="010-1234-5678" value="${esc(fmtPhone(pre.ph || ''))}"></label>
      <label>새 PIN 번호 (숫자 4~6자리)<input name="pin" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="••••"></label>
      <label>새 PIN 번호 확인<input name="pin2" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="••••"></label>
      <p id="le" class="lg-err"></p><button class="pri lg-btn">PIN 만들고 시작하기</button></form>
    <p class="lg-help"><button class="lg-link" id="back" type="button">로그인으로 돌아가기</button></p>`);
  $('#back').onclick = () => viewLogin();
  $('#lf').phone.oninput = e => { const d = digits(e.target.value).slice(0, 11); e.target.value = fmtPhone(d) || d; };
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('button'); $('#le').textContent = '';
    const name = f.get('name').trim(), ph = digits(f.get('phone')), pin = f.get('pin');
    if (!validPhone(ph)) { $('#le').textContent = '연락처를 010으로 시작하는 번호로 입력해 주세요.'; return; }
    if (!validPin(pin)) { $('#le').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    if (pin !== f.get('pin2')) { $('#le').textContent = 'PIN 번호 확인이 달라요.'; return; }
    b.disabled = true;
    const inv = await getInvite(ph);
    if (!inv || normName(inv.name) !== normName(name)) { $('#le').textContent = '등록된 정보가 없어요. 이름과 연락처를 확인하거나 관리자에게 등록을 요청하세요.'; b.disabled = false; return; }
    booting = true;
    try {
      const cr = await F.createUserWithEmailAndPassword(auth, phoneEmail(ph), pinPw(pin));
      await F.setDoc(D('users', cr.user.uid), { name: inv.name, phone: ph, role: 'trainer', active: true, created: Date.now() });
      await F.deleteDoc(D('invites', ph)).catch(() => { });
      booting = false; await onUser(cr.user); toast('PIN 번호를 만들었어요. 다음부터는 이 PIN으로 로그인하세요.');
    } catch (err) {
      booting = false; console.error(err);
      if (auth.currentUser) await F.signOut(auth).catch(() => { });
      $('#le').textContent = err.code === 'auth/email-already-in-use' ? '이미 PIN을 만든 연락처예요. 로그인 화면에서 들어오세요. PIN을 잊었다면 관리자에게 재발급을 요청하세요.' : authMsg(err);
      b.disabled = false;
    }
  };
}
// 회원이 직접 PIN 만들기: 센터에 등록된 이름·연락처와 맞으면 바로 연결
function memberFirstPinView(pre = {}) {
  loginShell(`<h1>내 PIN 만들기</h1><p class="lg-sub">${esc(pre.note || '센터에 등록한 이름과 연락처를 넣고, 앞으로 쓸 PIN 번호를 정해 주세요.')}</p>
    <form id="lf" autocomplete="on">
      <label>이름<input name="name" required maxlength="20" autocomplete="name" placeholder="홍길동" value="${esc(pre.name || '')}"></label>
      <label>연락처<input name="phone" required inputmode="tel" autocomplete="tel" placeholder="010-1234-5678" value="${esc(fmtPhone(pre.ph || ''))}"></label>
      <label>새 PIN 번호 (숫자 4~6자리)<input name="pin" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="••••"></label>
      <label>새 PIN 번호 확인<input name="pin2" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="••••"></label>
      <p id="le" class="lg-err"></p><button class="pri lg-btn">PIN 만들고 내 결과 보기</button></form>
    <p class="lg-help"><button class="lg-link" id="back" type="button">로그인으로 돌아가기</button></p>`);
  $('#back').onclick = () => viewLogin();
  $('#lf').phone.oninput = e => { const d = digits(e.target.value).slice(0, 11); e.target.value = fmtPhone(d) || d; };
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('button'); $('#le').textContent = '';
    const name = f.get('name').trim(), ph = digits(f.get('phone')), pin = f.get('pin');
    if (!validPhone(ph)) { $('#le').textContent = '연락처를 010으로 시작하는 번호로 입력해 주세요.'; return; }
    if (!validPin(pin)) { $('#le').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    if (pin !== f.get('pin2')) { $('#le').textContent = 'PIN 번호 확인이 달라요.'; return; }
    b.disabled = true; booting = true;
    let cr = null;
    const fail = async msg => { if (cr) await cr.user.delete().catch(() => F.signOut(auth).catch(() => { })); booting = false; $('#le').textContent = msg; b.disabled = false; };
    try {
      const ml = await F.getDoc(D('mlogins', ph)).catch(() => null);
      const n = ml?.exists() ? (ml.data().rev || 0) + 1 : 0;
      cr = await F.createUserWithEmailAndPassword(auth, memberEmail(n ? `${ph}r${n}` : ph), pinPw(pin));
      const found = (await F.getDocs(F.query(F.collection(db, 'members'), F.where('phone', '==', ph)))).docs.map(d => ({ ...d.data(), id: d.id })).filter(m => memName(m.name) === memName(name));
      if (!found.length) return fail('센터에 등록된 정보와 맞지 않아요. 이름과 연락처를 확인하거나 담당 트레이너에게 연락처 등록을 요청해 주세요.');
      const m = found.sort((x, y) => (y.updated || 0) - (x.updated || 0))[0];
      if (m.appUid) return fail('이미 PIN 번호를 만드셨어요. 로그인 화면에서 들어오세요. PIN을 잊으셨다면 담당 트레이너에게 말씀해 주세요.');
      await F.updateDoc(D('members', m.id), { appUid: cr.user.uid, appSet: Date.now() });
      await F.setDoc(D('mlogins', ph), { rev: n });
      booting = false; pendingName = null; await onMemberUser(cr.user); toast('PIN 번호를 만들었어요. 다음부터는 이 PIN으로 로그인하세요.');
    } catch (err) {
      console.error(err);
      fail(err.code === 'auth/email-already-in-use' ? '이미 PIN 번호를 만드셨어요. 로그인 화면에서 들어오세요.' : authMsg(err));
    }
  };
}
function legacyLogin() {
  loginShell(`<h1>이메일 로그인</h1><p class="lg-sub">처음에 이메일로 만든 관리자 계정용이에요. 들어오면 연락처 로그인으로 옮겨 드려요.</p>
    <form id="lf"><label>이메일<input name="email" type="email" required autocomplete="username"></label>
    <label>비밀번호<input name="pw" type="password" required autocomplete="current-password"></label>
    <p id="le" class="lg-err"></p><button class="pri lg-btn">로그인</button></form>
    <p class="lg-help"><button class="lg-link" id="back" type="button">이름·연락처 로그인으로 돌아가기</button></p>`);
  $('#back').onclick = () => viewLogin();
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await F.signInWithEmailAndPassword(auth, f.get('email').trim(), f.get('pw')); }
    catch (err) { $('#le').textContent = authMsg(err); }
  };
}
let booting = false, handling = null;
async function onUser(user) {
  if (!user) { me = null; renderHeader(); return linkInfo ? linkPinView() : viewLogin(); }
  if (isMemberUser(user)) return onMemberUser(user);
  let s;
  for (let i = 0; i < 3; i++) { try { s = await F.getDoc(D('users', user.uid)); if (s.exists()) break; } catch { } await new Promise(r => setTimeout(r, 600)); }
  const nm = pendingName; pendingName = null;
  if (!s?.exists() || s.data().active === false) {
    await F.signOut(auth); me = null; renderHeader();
    return viewLogin(s?.exists() ? '사용이 중지된 계정이에요. 관리자에게 문의하세요.' : '등록되지 않은 계정이에요. 관리자에게 계정을 받아 주세요.');
  }
  if (nm != null && normName(nm) !== normName(s.data().name)) {
    await F.signOut(auth); me = null; renderHeader();
    return viewLogin('이름, 연락처, PIN 번호를 다시 확인해 주세요.');
  }
  me = { uid: user.uid, email: user.email, ...s.data() };
  await loadTrainers().catch(() => { trainers = [me]; });
  renderHeader();
  if (!me.phone) return migrateAccount();
  route = { name: 'home' }; render();
  loadPoser().catch(() => { });
}
// 회원 로그인: 연결된 회원 기록 찾기
async function onMemberUser(user) {
  const nm = pendingName; pendingName = null;
  let found = [];
  try { found = (await F.getDocs(F.query(F.collection(db, 'members'), F.where('appUid', '==', user.uid)))).docs.map(d => ({ ...d.data(), id: d.id })); } catch (e) { console.error(e); }
  const m = found.sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
  if (!m || (nm != null && memName(nm) !== memName(m.name))) {
    await F.signOut(auth); me = null; renderHeader();
    if (!m && linkInfo) return linkNoRecordView();
    return viewLogin(m ? '이름, 연락처, PIN 번호를 다시 확인해 주세요.' : '연결된 회원 기록이 없어요. 담당 트레이너에게 문의해 주세요.');
  }
  me = { uid: user.uid, role: 'member', name: m.name, memberId: m.id };
  trainers = [];
  renderHeader(); route = { name: 'home' }; render();
}
// 새 계정(연락처 로그인)을 다른 앱 인스턴스로 만들어 관리자 로그인 상태를 유지
const createStaffAuth = (ph, pin) => createStaffAuthKey(digits(ph), pin);
// 회원 앱 계정 만들기 (PIN 재발급 시 새 계정을 만들고 순번을 올림)
async function createMemberAppAccount(m, ph, pin) {
  const s = await F.getDoc(D('mlogins', ph)).catch(() => null);
  let n = s?.exists() ? (s.data().rev || 0) + 1 : 0, nu;
  for (let i = 0; ; i++) {
    try { nu = await createAuthUser(memberEmail(n ? `${ph}r${n}` : ph), pin); break; }
    catch (e) { if (e.code !== 'auth/email-already-in-use' || i > 4) throw e; n++; }
  }
  await F.setDoc(D('mlogins', ph), { rev: n });
  return finishMemberApp(m, ph, nu);
}
async function finishMemberApp(m, ph, nu) { Object.assign(m, { phone: ph, appUid: nu, appSet: Date.now() }); await saveMemberInfo(m); }
async function loginKey(ph, col = 'logins') { try { const s = await F.getDoc(D(col, ph)); const r = s.exists() ? s.data().rev : 0; return r ? `${ph}r${r}` : ph; } catch { return ph; } }
const createStaffAuthKey = (key, pin) => createAuthUser(phoneEmail(key), pin);
async function createAuthUser(email, pin) {
  const sec = F.initializeApp(fbApp.options, 'sec' + Date.now());
  try {
    const sa = F.getAuth(sec);
    if (EMU) F.connectAuthEmulator(sa, 'http://127.0.0.1:9099', { disableWarnings: true });
    await F.setPersistence(sa, F.inMemoryPersistence);
    const cr = await F.createUserWithEmailAndPassword(sa, email, pinPw(pin));
    await F.signOut(sa); return cr.user.uid;
  } finally { F.deleteApp(sec).catch(() => { }); }
}
async function moveMembers(fromUid, toUid, toName) {
  const s = await F.getDocs(F.query(F.collection(db, 'members'), F.where('trainerId', '==', fromUid)));
  for (const d of s.docs) await F.updateDoc(d.ref, { trainerId: toUid, trainerName: toName });
}
// 이메일로 만든 기존 관리자 계정을 연락처 로그인으로 옮기기
function migrateAccount() {
  loginShell(`<h1>로그인 방식 바꾸기</h1><p class="lg-sub">${esc(me.name)} 님, 앞으로는 이름·연락처·PIN으로 로그인해요. 연락처와 PIN을 정해 주세요.</p>
    <form id="mf"><label>이름<input name="name" required maxlength="20" value="${esc(me.name)}"></label>
    <label>연락처<input name="phone" required inputmode="tel" placeholder="010-1234-5678"></label>
    <label>새 PIN 번호 (숫자 4~6자리)<input name="pin" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password"></label>
    <label>PIN 번호 확인<input name="pin2" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password"></label>
    <p id="le" class="lg-err"></p><button class="pri lg-btn">바꾸고 다시 로그인</button></form>`);
  $('#mf').phone.oninput = e => { const d = digits(e.target.value).slice(0, 11); e.target.value = fmtPhone(d) || d; };
  $('#mf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('button');
    const name = f.get('name').trim(), ph = digits(f.get('phone')), pin = f.get('pin');
    if (!validPhone(ph)) { $('#le').textContent = '연락처를 010으로 시작하는 번호로 입력해 주세요.'; return; }
    if (!validPin(pin) || pin !== f.get('pin2')) { $('#le').textContent = 'PIN 번호는 숫자 4~6자리이고, 두 번 똑같이 입력해야 해요.'; return; }
    b.disabled = true;
    try {
      const nu = await createStaffAuth(ph, pin);
      await F.setDoc(D('users', nu), { name, phone: ph, role: me.role, active: true, created: Date.now() });
      await moveMembers(me.uid, nu, name);
      await F.updateDoc(D('users', me.uid), { active: false, movedTo: nu });
      if (isAdmin()) await F.updateDoc(D('config', 'admin'), { uid: nu });
      await F.signOut(auth);
      pendingName = name; await F.signInWithEmailAndPassword(auth, phoneEmail(ph), pinPw(pin));
      toast('이제 이름·연락처·PIN으로 로그인하면 돼요.', 4000);
    } catch (err) { console.error(err); $('#le').textContent = err.code === 'auth/email-already-in-use' ? '이미 등록된 연락처예요.' : authMsg(err); b.disabled = false; }
  };
}
function accountMenu() {
  const d = document.createElement('div'); d.className = 'modal';
  if (isMember()) {
    d.innerHTML = `<div><h2>내 계정</h2><p class="mute" style="margin-top:0">${esc(me.name)} 님 · 회원</p><p class="mute" style="font-size:13px">PIN 번호를 바꾸고 싶으면 담당 트레이너에게 말씀해 주세요.</p><div class="row" style="justify-content:space-between;margin-top:16px"><button class="ghost" id="cx">닫기</button><button id="lo">로그아웃</button></div></div>`;
    document.body.append(d);
    d.querySelector('#cx').onclick = () => d.remove();
    d.querySelector('#lo').onclick = async () => { d.remove(); await F.signOut(auth); };
    return;
  }
  d.innerHTML = `<div><h2>내 계정</h2><p class="mute" style="margin-top:0">${esc(me.name)} · ${esc(fmtPhone(me.phone))} · ${isAdmin() ? '관리자' : '트레이너'}</p>
    <form id="pwf" style="display:grid;gap:10px"><b>PIN 번호 바꾸기</b>
      <label>지금 PIN<input name="old" type="password" required inputmode="numeric" maxlength="6" autocomplete="current-password"></label>
      <label>새 PIN (숫자 4~6자리)<input name="pin" type="password" required inputmode="numeric" maxlength="6" autocomplete="new-password"></label>
      <p id="pe" style="color:var(--bad);margin:0;font-size:13px"></p>
      <button class="pri">PIN 바꾸기</button></form>
    <div class="row" style="justify-content:space-between;margin-top:16px"><button class="ghost" id="cx">닫기</button><button id="lo">로그아웃</button></div></div>`;
  document.body.append(d);
  d.querySelector('#cx').onclick = () => d.remove();
  d.querySelector('#lo').onclick = async () => { d.remove(); await F.signOut(auth); };
  d.querySelector('#pwf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    if (!validPin(f.get('pin'))) { d.querySelector('#pe').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    try { await F.reauthenticateWithCredential(auth.currentUser, F.EmailAuthProvider.credential(auth.currentUser.email, pinPw(f.get('old')))); await F.updatePassword(auth.currentUser, pinPw(f.get('pin'))); d.remove(); toast('PIN 번호를 바꿨어요.'); }
    catch (err) { d.querySelector('#pe').textContent = ['auth/invalid-credential', 'auth/wrong-password'].includes(err.code) ? '지금 PIN 번호가 맞지 않아요.' : authMsg(err); }
  };
}

/* ---------------- 화면: 권한 (관리자) ---------------- */
async function viewTrainers() {
  await loadTrainers();
  const ms = await listMembers();
  const cnt = id => ms.filter(m => m.trainerId === id).length;
  const list = trainers.filter(t => !t.movedTo);
  let invites = [];
  try { invites = (await F.getDocs(F.collection(db, 'invites'))).docs.map(d => ({ phone: d.id, ...d.data() })); } catch (e) { console.error(e); }
  app.innerHTML = `
  <div class="trgrid">
    <section class="panel">
      <h2>트레이너 계정 추가</h2>
      <form id="tf" style="display:grid;gap:10px">
        <label>이름<input name="name" required maxlength="20"></label>
        <label>연락처<input name="phone" required inputmode="tel" placeholder="010-1234-5678" autocomplete="off"></label>
        <p id="te" style="color:var(--bad);margin:0;font-size:13px"></p>
        <button class="pri">트레이너 등록</button>
      </form>
      <p class="mute" style="font-size:13px;margin:12px 0 0">등록하면 트레이너가 앱의 <b>직원</b> 탭에서 "처음 로그인하시나요?"를 눌러 이름·연락처를 넣고 <b>본인 PIN 번호를 직접</b> 정해요. 그 뒤로는 본인 담당 회원만 보여요.</p>
    </section>
    <section class="panel">
      <h2>직원 목록 <span class="mute" style="font-size:14px">${list.length + invites.length}명</span></h2>
      <div style="overflow-x:auto"><table><thead><tr><th>이름</th><th>연락처</th><th>담당 회원</th><th>상태</th><th></th></tr></thead><tbody>
      ${invites.map(v => `<tr><td><b>${esc(v.name)}</b></td><td style="font-size:13px;white-space:nowrap">${esc(fmtPhone(v.phone))}</td><td>-</td><td><span class="tag t-warn">PIN 설정 대기</span></td><td><div class="row" style="justify-content:flex-end"><button class="sm ghost" data-iv="${esc(v.phone)}">등록 취소</button></div></td></tr>`).join('')}
      ${list.map(t => `<tr><td><b>${esc(t.name)}</b>${t.role === 'admin' ? ' <span class="tag t-warn">관리자</span>' : ''}</td><td style="font-size:13px;white-space:nowrap">${esc(fmtPhone(t.phone) || '-')}</td><td>${cnt(t.uid)}명</td><td>${t.active === false ? '<span class="tag t-bad">중지</span>' : '<span class="tag t-ok">사용 중</span>'}</td>
        <td>${t.role === 'admin' ? '' : `<div class="row" style="gap:6px;justify-content:flex-end"><button class="sm ghost" data-rn="${esc(t.uid)}">이름</button><button class="sm ghost" data-rp="${esc(t.uid)}">PIN 재발급</button><button class="sm" data-ac="${esc(t.uid)}">${t.active === false ? '다시 사용' : '사용 중지'}</button></div>`}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="mute" style="font-size:12.5px;margin:10px 0 0">퇴사한 트레이너는 "사용 중지"하면 로그인할 수 없어요. 담당 회원은 아래 회원 목록에서 다른 선생님에게 넘겨 주세요.</p>
    </section>
  </div>
  <section class="panel" style="margin-top:16px">
    <div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">회원 목록 <span class="mute" style="font-size:14px">${ms.length}명</span></h2><input id="mq" placeholder="이름 · 연락처 검색" style="width:min(260px,100%)"></div>
    <div style="overflow-x:auto"><table id="mtab"><thead><tr><th>이름</th><th>연락처</th><th>담당 선생님</th><th>검사</th><th>회원 앱</th><th></th></tr></thead><tbody id="mbody"></tbody></table></div>
  </section>`;
  const activeStaff = list.filter(t => t.active !== false);
  const drawMembers = () => {
    const q = $('#mq').value.trim(), qd = digits(q);
    const rows = ms.filter(m => !q || m.name.includes(q) || (qd && String(m.phone || '').includes(qd))).sort((x, y) => x.name.localeCompare(y.name));
    $('#mbody').innerHTML = rows.map(m => `<tr><td><b>${esc(m.name)}</b></td><td style="font-size:13px;white-space:nowrap">${esc(m.phone ? (String(m.phone).length >= 10 ? fmtPhone(m.phone) : '뒷자리 ' + m.phone) : '-')}</td>
      <td><select data-mt="${esc(m.id)}" style="width:auto;min-width:120px" aria-label="담당 선생님">${activeStaff.some(t => t.uid === m.trainerId) ? '' : `<option value="" selected>${esc(m.trainerName || '미지정')}</option>`}${activeStaff.map(t => `<option value="${esc(t.uid)}" ${t.uid === m.trainerId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></td>
      <td>${m.testCount || 0}회</td><td>${m.appUid ? '<span class="tag t-ok">켜짐</span>' : '<span class="mute" style="font-size:13px">-</span>'}</td>
      <td style="text-align:right"><button class="sm ghost" data-mv="${esc(m.id)}">보기</button></td></tr>`).join('') || '<tr><td colspan="6" class="mute">회원이 없어요.</td></tr>';
  };
  drawMembers();
  $('#mq').oninput = drawMembers;
  $('#mtab').onclick = e => { const v = e.target.closest('[data-mv]'); if (v) go({ name: 'member', id: v.dataset.mv }); };
  $('#mtab').onchange = async e => {
    const s = e.target.closest('[data-mt]'); if (!s || !s.value) return;
    const t = trainers.find(x => x.uid === s.value), m = ms.find(x => x.id === s.dataset.mt);
    try { await F.updateDoc(D('members', m.id), { trainerId: t.uid, trainerName: t.name, updated: Date.now() }); m.trainerId = t.uid; m.trainerName = t.name; toast(`${m.name} 님 담당을 ${t.name} 선생님으로 바꿨어요.`); }
    catch (err) { console.error(err); toast('바꾸지 못했어요. 인터넷 연결을 확인해 주세요.'); drawMembers(); }
  };
  $('#tf').phone.oninput = e => { const d = digits(e.target.value).slice(0, 11); e.target.value = fmtPhone(d) || d; };
  $('#tf').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('button'); $('#te').textContent = '';
    const name = f.get('name').trim(), ph = digits(f.get('phone'));
    if (!validPhone(ph)) { $('#te').textContent = '연락처를 010으로 시작하는 번호로 입력해 주세요.'; return; }
    if (trainers.some(t => t.phone === ph && !t.movedTo)) { $('#te').textContent = '이미 계정이 있는 연락처예요. PIN을 잊었다면 목록에서 "PIN 재발급"을 쓰세요.'; return; }
    b.disabled = true;
    try {
      await F.setDoc(D('invites', ph), { name, created: Date.now() });
      toast(`${name} 트레이너를 등록했어요. 본인이 PIN을 정하면 바로 쓸 수 있어요.`); viewTrainers();
    } catch (err) { console.error(err); $('#te').textContent = authMsg(err); b.disabled = false; }
  };
  app.querySelector('.trgrid table').onclick = async e => {
    const ac = e.target.closest('[data-ac]'), rp = e.target.closest('[data-rp]'), rn = e.target.closest('[data-rn]'), iv = e.target.closest('[data-iv]');
    if (iv && await ask('이 트레이너 등록을 취소할까요?')) { await F.deleteDoc(D('invites', iv.dataset.iv)); viewTrainers(); }
    if (ac) { const t = trainers.find(x => x.uid === ac.dataset.ac); const on = t.active === false; if (on || await ask(`${t.name} 트레이너의 사용을 중지할까요?`)) { await F.updateDoc(D('users', t.uid), { active: on }); viewTrainers(); } }
    if (rp) {
      const t = trainers.find(x => x.uid === rp.dataset.rp);
      const d = document.createElement('div'); d.className = 'modal';
      d.innerHTML = `<div><h2>PIN 재발급</h2><p class="mute" style="margin-top:0">${esc(t.name)} 트레이너의 새 PIN 번호를 정해 주세요. 담당 회원은 그대로 이어져요.</p><form style="display:grid;gap:10px"><input name="pin" required inputmode="numeric" maxlength="6" placeholder="숫자 4~6자리"><p class="err" style="color:var(--bad);margin:0;font-size:13px"></p><div class="row" style="justify-content:flex-end"><button type="button" class="ghost" id="cx">취소</button><button class="pri">재발급</button></div></form></div>`;
      document.body.append(d); d.querySelector('#cx').onclick = () => d.remove();
      d.querySelector('form').onsubmit = async ev => {
        ev.preventDefault(); const pin = d.querySelector('input').value.trim(); if (!validPin(pin)) { d.querySelector('.err').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
        try {
          // 같은 연락처로 새 로그인 계정을 만들 수 없어서 연락처 뒤에 순번을 붙인 계정으로 바꿔요
          const n = (t.rev || 0) + 1, key = `${t.phone}r${n}`;
          const nu = await createStaffAuthKey(key, pin);
          await F.setDoc(D('users', nu), { name: t.name, phone: t.phone, role: 'trainer', active: t.active !== false, created: Date.now(), rev: n });
          await F.setDoc(D('logins', t.phone), { rev: n });
          await moveMembers(t.uid, nu, t.name);
          await F.updateDoc(D('users', t.uid), { active: false, movedTo: nu });
          d.remove(); toast('새 PIN 번호를 발급했어요.'); viewTrainers();
        } catch (err) { console.error(err); d.querySelector('.err').textContent = authMsg(err); }
      };
    }
    if (rn) {
      const t = trainers.find(x => x.uid === rn.dataset.rn);
      const d = document.createElement('div'); d.className = 'modal';
      d.innerHTML = `<div><h2>이름 바꾸기</h2><form style="display:grid;gap:10px"><input name="n" value="${esc(t.name)}" required maxlength="20"><div class="row" style="justify-content:flex-end"><button type="button" class="ghost" id="cx">취소</button><button class="pri">저장</button></div></form></div>`;
      document.body.append(d); d.querySelector('#cx').onclick = () => d.remove();
      d.querySelector('form').onsubmit = async ev => { ev.preventDefault(); await F.updateDoc(D('users', t.uid), { name: d.querySelector('input').value.trim() }); d.remove(); viewTrainers(); };
    }
  };
}

/* ---------------- 화면: 처음 (회원 목록) ---------------- */
let filterTrainer = 'all';
const HEX_LOGO = LOGO_FULL;
async function viewHome() {
  window.__booted = true;
  app.innerHTML = '<p class="mute">불러오는 중…</p>';
  let ms = [];
  try { ms = await listMembers(); } catch (e) { console.error(e); app.innerHTML = '<p style="color:var(--bad)">회원 목록을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</p>'; return; }
  ms.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  app.innerHTML = `
  <div class="hm">
    <section class="hm-hero">
      <div class="hm-logo">${HEX_LOGO}</div>
      <h1>비무브짐 천곡점<br>체형분석기</h1>
      <p>정면·옆모습·뒷모습 사진 3장으로 자세 등급, 위험 항목, 짧아지고 약해지기 쉬운 근육, 맞춤 운동까지 결과지로 정리합니다.</p>
      <div class="hm-tags">${['거북목', '어깨·골반 높이', '라운드숄더', 'X·O다리', '무릎 과신전', '발뒤꿈치 정렬'].map(t => `<span>${t}</span>`).join('')}</div>
      <button class="pri hm-start" id="start">체형분석 시작</button>
    </section>
    <section class="panel hm-list">
      <div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">${isAdmin() ? '회원 결과지' : '내 회원 결과지'}</h2><span class="mute" style="font-size:13px" id="mc"></span></div>
      <div class="row" style="gap:8px;margin-bottom:10px;flex-wrap:nowrap"><input id="q" placeholder="회원 이름 검색" style="flex:1">
      ${isAdmin() ? `<select id="tfil" style="width:auto;max-width:42%"><option value="all">모든 트레이너</option>${trainers.filter(t => !t.movedTo).map(t => `<option value="${esc(t.uid)}">${esc(t.name)}</option>`).join('')}</select>` : ''}</div>
      <div class="hm-ml" id="ml"></div>
      <p class="mute" style="font-size:12.5px;margin:12px 0 0">결과지는 센터 서버에 저장돼요. 같은 계정으로 로그인하면 아이패드·휴대폰·PC 어디서나 같은 기록이 보여요.</p>
    </section>
  </div>
  <section class="panel hm-install">
    <h2>앱으로 설치하기</h2>
    <div class="hm-ins">
      <div><b>아이패드 · 아이폰</b><p>Safari로 열고 위쪽 공유 버튼 → <b>홈 화면에 추가</b>. 홈 화면 아이콘으로 바로 열립니다.</p></div>
      <div><b>안드로이드</b><p>Chrome으로 열고 오른쪽 위 ⋮ 메뉴 → <b>홈 화면에 추가</b>.</p></div>
      <div><b>컴퓨터 (윈도우 · 맥)</b><p>Chrome·Edge 주소창 오른쪽의 설치 아이콘(또는 메뉴 → 앱 설치)을 누르면 따로 창이 뜨는 앱이 됩니다.</p></div>
    </div>
  </section>`;
  const draw = () => {
    const q = $('#q').value.trim();
    const f = ms.filter(m => (!q || m.name.includes(q)) && (filterTrainer === 'all' || m.trainerId === filterTrainer));
    const tests = f.reduce((s, m) => s + (m.testCount || 0), 0);
    $('#mc').textContent = `${f.length}명 · 결과지 ${tests}장`;
    $('#ml').innerHTML = f.length ? f.map(m => `<div class="m" data-id="${esc(m.id)}" tabindex="0" role="button">
      <div style="flex:1"><b>${esc(m.name)}</b> <span class="mute">님</span><div class="mute" style="font-size:12.5px">${m.testCount ? `최근 검사 ${esc(m.lastDate)} · ${esc(m.testCount)}회` : '검사 기록 없음'}${isAdmin() ? ` · 담당 ${esc(trainerName(m.trainerId))}` : ''}</div></div>
      ${m.testCount ? (m.lastDev != null ? (m.lastDev ? `<span class="ctag c-dev">편위 관찰 ${esc(m.lastDev)}</span>` : '<span class="ctag c-ok">뚜렷한 편위 없음</span>') : '<span class="mute" style="font-size:12.5px">결과지 보기</span>') : '<span class="mute" style="font-size:12.5px">검사 전</span>'}</div>`).join('')
      : `<p class="mute">${q ? '찾는 회원이 없어요.' : '아직 결과지가 없어요. "체형분석 시작"을 눌러 첫 회원을 검사하세요.'}</p>`;
  };
  if ($('#tfil')) { $('#tfil').value = filterTrainer; $('#tfil').onchange = e => { filterTrainer = e.target.value; draw(); }; }
  draw();
  $('#q').oninput = draw;
  const open = e => { const d = e.target.closest('.m'); if (d) go({ name: 'member', id: d.dataset.id }); };
  $('#ml').onclick = open; $('#ml').onkeydown = e => { if (e.key === 'Enter') open(e); };
  $('#start').onclick = () => newMemberModal(ms);
}
function newMemberModal(ms) {
  const d = document.createElement('div'); d.className = 'modal';
  d.innerHTML = `<div><h2>체형분석 시작</h2><p class="mute" style="margin-top:0;font-size:13px">새 회원이면 정보를 적고, 이미 있는 회원이면 아래에서 고르세요.</p>
    <input id="pick" placeholder="기존 회원 이름으로 찾기" style="margin-bottom:6px"><div id="pl" class="hm-ml" style="max-height:160px;overflow:auto;margin-bottom:14px"></div>
    <form id="newm" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
      <b style="grid-column:1/-1">새 회원</b>
      <label style="grid-column:1/-1">이름<input name="name" required maxlength="20"></label>
      <label>성별<select name="gender"><option value="F">여</option><option value="M">남</option></select></label>
      <label>나이<input name="age" type="number" min="5" max="100" required inputmode="numeric"></label>
      <label>키(cm)<input name="height" type="number" min="100" max="220" required inputmode="numeric"></label>
      <label>연락처(선택)<input name="phone" maxlength="13" inputmode="tel" placeholder="010-1234-5678"></label>
      ${isAdmin() ? `<label style="grid-column:1/-1">담당 트레이너<select name="trainer">${trainerOptions(me.uid)}</select></label>` : ''}
      <div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="ghost" id="cx">닫기</button><button class="pri">등록하고 사진 찍기</button></div>
    </form></div>`;
  document.body.append(d);
  const pl = () => { const q = d.querySelector('#pick').value.trim(); const f = q ? ms.filter(m => m.name.includes(q)).slice(0, 8) : []; d.querySelector('#pl').innerHTML = f.map(m => `<div class="m" data-id="${esc(m.id)}" role="button" tabindex="0"><b>${esc(m.name)}</b><span class="mute" style="font-size:12.5px;flex:1">${esc(memberLine(m))}</span><span class="tag t-warn">재검사</span></div>`).join('') || (q ? '<p class="mute" style="font-size:13px">찾는 회원이 없어요.</p>' : ''); };
  d.querySelector('#pick').oninput = pl;
  d.querySelector('#pl').onclick = e => { const m = e.target.closest('.m'); if (m) { d.remove(); go({ name: 'capture', id: m.dataset.id }); } };
  d.querySelector('#cx').onclick = () => d.remove();
  d.querySelector('#newm').onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target); const btn = e.target.querySelector('button.pri'); btn.disabled = true;
    const tid = isAdmin() ? f.get('trainer') : me.uid;
    const m = { id: uid(), name: f.get('name').trim(), gender: f.get('gender'), age: +f.get('age'), height: +f.get('height'), phone: digits(f.get('phone')), trainerId: tid, trainerName: trainerName(tid), created: Date.now(), testCount: 0, tests: [] };
    try { await saveMemberInfo(m); d.remove(); go({ name: 'capture', id: m.id }); } catch (err) { console.error(err); toast('저장하지 못했어요. 인터넷 연결을 확인해 주세요.'); btn.disabled = false; }
  };
}

/* ---------------- 화면: 회원 본인 기록 ---------------- */
async function viewMyTests() {
  window.__booted = true;
  app.innerHTML = '<p class="mute">불러오는 중…</p>';
  const m = await loadMember(me.memberId);
  if (!m) { app.innerHTML = '<section class="panel"><p>기록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 열어 주세요.</p></section>'; return; }
  const rows = m.tests.map((t, i) => ({ t, s: assess(t), i })).reverse();
  app.innerHTML = `
  <section class="hm-hero my-hero"><div class="hm-logo">${LOGO_FULL}</div><div><div class="eyebrow">BE:MOVE GYM 체형분석</div><h2 style="margin:4px 0 2px;font-size:26px">${esc(m.name)} 님의 체형 기록</h2><p class="mute" style="margin:0;font-size:14px">검사 ${m.tests.length}회${rows[0] ? ` · 최근 ${esc(fmtD(rows[0].t.date))}` : ''}</p></div></section>
  ${rows.length ? `<div class="mylist">${rows.map(({ t, s, i }) => {
    return `<button class="mycard" data-r="${esc(t.id)}"><span class="mc-dev ${s.counts.dev ? 'on' : ''}"><b>${s.counts.dev}</b><small>편위</small></span>
      <span class="mc-body"><b>${esc(fmtD(t.date))} 촬영 · 분석</b><span class="mute">${t.created ? '분석 ' + esc(fmtDT(t.created)) + ' · ' : ''}${Object.keys(t.views || {}).map(v => VIEWS[v]).join(' · ')}</span><span class="mute">${esc(s.top.map(i => PATS[i.pat].t).slice(0, 2).join(', ') || '뚜렷한 편위 없음')}</span></span>
      <span class="mc-score" style="font-size:22px;color:var(--mute)">›</span></button>`;
  }).join('')}</div>` : '<section class="panel"><p class="mute">아직 검사 기록이 없어요. 센터에서 체형분석을 받으면 여기에 나타나요.</p></section>'}
  <p class="mute" style="font-size:12px;margin-top:14px">결과지는 운동 지도용 참고 자료이며 의학적 진단이 아닙니다.</p>`;
  app.querySelectorAll('[data-r]').forEach(b => b.onclick = () => go({ name: 'result', tid: b.dataset.r }));
}

/* ---------------- 화면: 회원 이력 ---------------- */
async function viewMember(id) {
  const m = await loadMember(id); if (!m) return go({ name: 'home' });
  const rows = m.tests.map((t, i) => ({ t, s: assess(t), i })).reverse();
  app.innerHTML = `
  <section class="panel">
    <div class="row" style="justify-content:space-between;margin-bottom:14px">
      <div><h2 style="margin:0">${esc(m.name)} 님</h2><div class="mute" style="font-size:13px">${esc(memberLine(m))} · 검사 ${m.tests.length}회 · 담당 ${esc(isAdmin() ? trainerName(m.trainerId) : me.name)}</div></div>
      <div class="row">${isAdmin() ? `<select id="trs" style="width:auto" aria-label="담당 트레이너">${trainerOptions(m.trainerId)}</select>` : ''}<button class="ghost sm" id="edm">정보 수정</button><button class="pri" id="re">${m.tests.length ? '이 회원 재검사' : '첫 검사 시작'}</button></div>
    </div>
    ${rows.length ? `<div style="overflow-x:auto"><table><thead><tr><th>검사일</th><th>편위 관찰</th><th>판단 어려움</th><th>주요 체형 특징</th><th></th></tr></thead><tbody>
    ${rows.map(({ t, s, i }) => {
      return `<tr><td>${esc(t.date)}</td><td>${s.counts.dev ? `<span class="ctag c-dev">${s.counts.dev}</span>` : '<span class="ctag c-ok">0</span>'}</td><td>${s.counts.hard}</td><td>${esc(s.top.map(i => PATS[i.pat].t).slice(0, 2).join(', ') || '뚜렷한 편위 없음')}</td><td style="text-align:right;white-space:nowrap"><button class="sm" data-r="${esc(t.id)}">결과지 보기</button> <button class="sm ghost" data-d="${esc(t.id)}" aria-label="검사 삭제">삭제</button></td></tr>`;
    }).join('')}</tbody></table></div>` : '<p class="mute">아직 검사 기록이 없어요.</p>'}
    <div class="appbox"><div><b>회원 앱 보기</b><div class="mute" style="font-size:13px">${m.appUid ? `켜짐 · 로그인 연락처 ${esc(fmtPhone(m.phone))}${m.appSet ? ' · ' + esc(fmtDT(m.appSet)) + ' 발급' : ''}` : '회원이 본인 휴대폰에서 결과지를 볼 수 있게 PIN 번호를 만들어 주세요.'}</div></div><button class="sm ${m.appUid ? '' : 'pri'}" id="appk">${m.appUid ? 'PIN 다시 만들기' : 'PIN 만들기'}</button></div>
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="ghost sm" id="delm" style="color:var(--bad)">회원 삭제</button></div>
  </section>`;
  $('#appk').onclick = () => memberAppModal(m);
  $('#re').onclick = () => go({ name: 'capture', id });
  $('table')?.addEventListener('click', async e => {
    const r = e.target.closest('[data-r]'), d = e.target.closest('[data-d]');
    if (r) go({ name: 'result', id, tid: r.dataset.r });
    if (d && await ask('이 검사 기록을 삭제할까요? 되돌릴 수 없어요.')) { await deleteTest(m, d.dataset.d); render(); }
  });
  $('#delm').onclick = async () => { if (await ask(`${m.name} 님의 모든 기록을 삭제할까요? 되돌릴 수 없어요.`)) { await deleteMember(m); go({ name: 'home' }); } };
  $('#edm').onclick = () => editMember(m);
  if ($('#trs')) $('#trs').onchange = async e => { m.trainerId = e.target.value; m.trainerName = trainerName(m.trainerId); await saveMemberInfo(m); toast(`담당을 ${m.trainerName} 트레이너로 바꿨어요.`); render(); };
}
function memberAppModal(m) {
  const d = document.createElement('div'); d.className = 'modal';
  const rnd = String(Math.floor(1000 + Math.random() * 9000));
  d.innerHTML = `<div><h2>회원 앱 PIN ${m.appUid ? '다시 ' : ''}만들기</h2><p class="mute" style="margin-top:0;font-size:13px">${esc(m.name)} 님이 앱의 <b>회원</b> 탭에서 이름 · 연락처 · PIN으로 들어오면 본인 검사 결과만 볼 수 있어요.${m.appUid ? ' 새로 만들면 예전 PIN은 더 이상 안 돼요.' : ''}</p>
    <form style="display:grid;gap:10px"><label>회원 연락처<input name="phone" required inputmode="tel" value="${esc(fmtPhone(m.phone || ''))}" placeholder="010-1234-5678"></label>
    <label>PIN 번호 (숫자 4~6자리)<input name="pin" required inputmode="numeric" maxlength="6" value="${rnd}"></label>
    <p class="mute" style="font-size:12.5px;margin:0">이 PIN을 회원에게 알려 주세요. 앱에는 다시 표시되지 않아요.</p>
    <p id="ae" style="color:var(--bad);margin:0;font-size:13px"></p>
    <div class="row" style="justify-content:flex-end"><button type="button" class="ghost" id="cx">취소</button><button class="pri">만들기</button></div></form></div>`;
  document.body.append(d);
  const fm = d.querySelector('form');
  fm.phone.oninput = e => { const x = digits(e.target.value).slice(0, 11); e.target.value = fmtPhone(x) || x; };
  d.querySelector('#cx').onclick = () => d.remove();
  fm.onsubmit = async e => {
    e.preventDefault(); const ph = digits(fm.phone.value), pin = fm.pin.value.trim(), b = fm.querySelector('.pri');
    if (!validPhone(ph)) { d.querySelector('#ae').textContent = '연락처를 010으로 시작하는 번호로 넣어 주세요.'; return; }
    if (!validPin(pin)) { d.querySelector('#ae').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    b.disabled = true;
    try {
      await createMemberAppAccount(m, ph, pin);
      d.querySelector('div').innerHTML = `<h2>만들었어요</h2><p>${esc(m.name)} 님에게 알려 주세요.</p><div class="panel" style="background:var(--card);font-size:15px;line-height:1.9">앱 주소: <b>winning1851-jpg.github.io/bemove-posture</b><br>로그인: <b>회원</b> 탭 → 이름 <b>${esc(m.name)}</b> · 연락처 <b>${esc(fmtPhone(ph))}</b><br>PIN 번호: <b style="font-size:22px;color:var(--or);letter-spacing:.1em">${esc(pin)}</b></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="pri" id="ok">확인</button></div>`;
      d.querySelector('#ok').onclick = () => { d.remove(); render(); };
    } catch (err) { console.error(err); d.querySelector('#ae').textContent = authMsg(err); b.disabled = false; }
  };
}
function editMember(m) {
  const d = document.createElement('div'); d.className = 'modal';
  d.innerHTML = `<div><h2>회원 정보 수정</h2><form style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
    <label style="grid-column:1/-1">이름<input name="name" value="${esc(m.name)}" required></label>
    <label>성별<select name="gender"><option value="F" ${m.gender === 'F' ? 'selected' : ''}>여</option><option value="M" ${m.gender === 'M' ? 'selected' : ''}>남</option></select></label>
    <label>나이<input name="age" type="number" value="${esc(m.age)}" required></label>
    <label>키(cm)<input name="height" type="number" value="${esc(m.height)}" required></label>
    <label>연락처<input name="phone" value="${esc(fmtPhone(m.phone || ''))}" maxlength="13" inputmode="tel" placeholder="010-1234-5678"></label>
    <div class="row" style="grid-column:1/-1;justify-content:flex-end"><button type="button" class="ghost" id="cx">취소</button><button class="pri">저장</button></div></form></div>`;
  document.body.append(d);
  d.querySelector('#cx').onclick = () => d.remove();
  d.querySelector('form').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); Object.assign(m, { name: f.get('name').trim(), gender: f.get('gender'), age: +f.get('age'), height: +f.get('height'), phone: digits(f.get('phone')) }); await saveMemberInfo(m); d.remove(); render(); };
}

/* ---------------- 화면: 촬영·분석 ---------------- */
async function viewCapture(id) {
  const m = await loadMember(id); if (!m) return go({ name: 'home' });
  const draft = { views: {} };
  app.innerHTML = `
  <section class="panel">
    <div class="row" style="justify-content:space-between;margin-bottom:6px">
      <div><h2 style="margin:0">${esc(m.name)} 님 사진 검사</h2><div class="mute" style="font-size:13px">${esc(memberLine(m))}</div></div>
      <div class="row"><label style="flex-direction:row">검사일<input type="date" id="dt" value="${today()}" style="width:auto"></label></div>
    </div>
    <div class="guide"><b>촬영 기준 (매번 똑같이)</b><ol>
      <li><b>발</b> 골반 너비로 벌리고 발끝은 정면 · 바닥 표시에 맞춰 서기</li>
      <li><b>체중</b> 양발에 똑같이 싣고, 힘 빼고 평소처럼 자연스럽게</li>
      <li><b>팔</b> 몸통에서 주먹 하나만큼 살짝 떼기</li>
      <li><b>카메라</b> 배꼽 높이 · 2.5m 거리 · 기울이지 말고 세로로 (매번 같은 자리)</li>
      <li><b>전신</b> 머리부터 발끝까지 다 나오게 · 몸에 붙는 옷 · 맨발 · 머리카락은 귀 뒤로</li>
    </ol><p>조건이 맞지 않거나 몸이 가려지면 그 사진은 분석하지 않고 재촬영을 안내해요.</p></div>
    <div id="ai" class="mute" style="font-size:13px;margin-bottom:10px">AI 자세 인식 준비 중…</div>
    <div class="slots">${Object.entries(VIEWS).map(([v, n]) => `
      <div class="slot" data-v="${v}">
        <div class="row" style="justify-content:space-between"><b>${n}</b><span class="mute" style="font-size:12px">${v === 'side' ? '몸 옆면이 카메라를 향하게, 시선은 정면' : v === 'front' ? '카메라를 보고 시선은 정면' : v === 'bend' ? '선택 · 허리 숙인 채 뒤에서' : '카메라에 등을 보이고 시선은 정면'}</span></div>
        <div class="cv"><div class="ph">사진을 올려 주세요</div></div>
        <div class="row"><label class="btnlike" style="flex:1"><input type="file" accept="image/*" hidden><span class="pseudo">사진 올리기</span></label><button class="sm cam">카메라</button><button class="sm ghost redo" disabled>다시 인식</button><button class="sm ghost rm" disabled>빼기</button></div>
        <div class="mini"></div>
      </div>`).join('')}</div>
    <div class="dynbox"><div class="row" style="justify-content:space-between"><b>동작 분석 <span class="mute" style="font-weight:400;font-size:12.5px">선택 · 영상</span></b><span class="mute" style="font-size:12px">휴대폰을 세워 고정하고 전신이 다 나오게 찍어 주세요</span></div>
      <div class="dyn-slots">
        <div class="dyn-slot" data-k="ohs"><b>오버헤드 스쿼트 5회</b><span class="mute" style="font-size:12.5px">팔을 머리 위로 쭉 뻗고 발은 골반 너비, 편하게 5번 앉았다 일어나기 (10~20초)</span>
          <div class="row ohsv"><span class="mute" style="font-size:13px">찍는 방향</span><label><input type="radio" name="ohsv" value="front" checked>정면</label><label><input type="radio" name="ohsv" value="side">옆</label></div>
          <label class="btnlike"><input type="file" accept="video/*" hidden><span class="pseudo">영상 촬영·올리기</span></label><div class="dyn-st mute" style="font-size:12.5px"></div></div>
        <div class="dyn-slot" data-k="sls"><b>한발서기 10초 (좌우)</b><span class="mute" style="font-size:12.5px">정면에서, 손은 허리에. 한 발 들고 10초 버티고 → 내려놓고 → 반대 발 10초. 한 영상에 이어서 찍어요 (25~30초)</span>
          <label class="btnlike"><input type="file" accept="video/*" hidden><span class="pseudo">영상 촬영·올리기</span></label><div class="dyn-st mute" style="font-size:12.5px"></div></div>
      </div></div>
    <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="ghost" id="cancel">취소</button><button class="pri" id="save" disabled>분석 완료 · 결과지 보기</button></div>
  </section>`;
  // 업로드 버튼 스타일
  app.querySelectorAll('.pseudo').forEach(s => Object.assign(s.style, { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '32px', border: '1px solid var(--or)', color: 'var(--or)', borderRadius: '8px', fontWeight: 700, fontSize: '13px', cursor: 'pointer' }));
  const ai = $('#ai');
  loadPoser(p => ai.textContent = `AI 자세 인식 준비 중… ${p}%`).then(() => ai.textContent = 'AI 자세 인식 준비 완료').catch(() => ai.innerHTML = '<span style="color:var(--bad)">AI 모델을 불러오지 못했어요. 인터넷 연결을 확인해 주세요. 점을 직접 찍어서 분석할 수는 있어요.</span>');
  $('#cancel').onclick = () => go({ name: m.tests.length ? 'member' : 'home', id });
  const refreshSave = () => { $('#save').disabled = !Object.keys(draft.views).length && !draft.dyn; };
  for (const ds of app.querySelectorAll('.dyn-slot')) {
    const k = ds.dataset.k, st = ds.querySelector('.dyn-st'), inp = ds.querySelector('input[type=file]');
    inp.onchange = async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      inp.disabled = true; st.style.color = ''; st.textContent = '영상 분석 중… 0%';
      const prog = p => st.textContent = `영상 분석 중… ${p}%`;
      try {
        const r = k === 'ohs' ? await analyzeOHS(f, ds.querySelector('input[name=ohsv]:checked').value, prog) : await analyzeSLS(f, prog);
        draft.dyn = { ...(draft.dyn || {}), [k]: r };
        st.innerHTML = k === 'ohs' ? `<b style="color:var(--ok)">완료</b> · ${r.reps}회 인식` : `<b style="color:var(--ok)">완료</b> · ${Object.values(r.sides).map(x => x.arrow + ' ' + x.m.slsTime + '초').join(' / ')}`;
      } catch (err) { console.error(err); st.style.color = 'var(--bad)'; st.textContent = (err.message && /[가-힣]/.test(err.message) ? err.message : '영상을 분석하지 못했어요') + '. 전신이 나오게 다시 찍어 주세요.'; }
      inp.disabled = false; refreshSave();
    };
  }

  for (const slot of app.querySelectorAll('.slot')) {
    const v = slot.dataset.v, box = slot.querySelector('.cv'), mini = slot.querySelector('.mini');
    let img = null, hi = null, cv = null, drag = null, check = [];
    const updMini = () => {
      const d = draft.views[v]; if (!d) { mini.innerHTML = ''; return; }
      d.chk = check.slice();
      const q = quality(v, d.pts, d.w, d.h, d.ai); d.qok = q.ok;
      if (!q.ok) { mini.innerHTML = `<div class="retake"><b>재촬영 필요</b> · 이 사진은 분석하지 않아요<ul>${q.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>`; return; }
      const A = assess({ views: { [v]: d }, height: m.height }), its = A.items.filter(i => i.view === v && i.src === 'ai');
      mini.innerHTML = `<div class="qok">✓ 분석 가능한 사진이에요${check.length ? ` · <span style="color:#ff6b6b">빨간 점 ${check.length}개는 위치를 확인해 주세요</span>` : ''}</div>` + its.map(i => `<div><span>${esc(i.name)}</span>${clsTag(i.cls, i.cls === 'dev' ? i.label : null)}</div>`).join('');
    };
    const redraw = (active) => { const d = draft.views[v]; if (img && cv) drawPose(cv, img, v, d?.pts, { edit: true, active, check, bad: d && v !== 'bend' && !quality(v, d.pts, d.w, d.h, d.ai).ok }); };
    const detect = async () => {
      slot.querySelector('.redo').disabled = false;
      let pts = null, ai = null; check = []; slot.querySelector('.rm').disabled = false;
      if (v === 'bend') { draft.views[v] = { img: img.src, w: img.naturalWidth, h: img.naturalHeight, pts: defaultPts(v) }; toast('등굽힘: 두 점을 등 양쪽에서 가장 높이 솟은 곳에 맞춰 주세요.', 5000); redraw(); updMini(); refreshSave(); return; }
      try {
        const r = await detectPose(hi || img, v);
        if (r) { pts = r.pts; check = r.check; ai = { lowVis: Math.round(r.lowVis * 100) / 100, cut: !!r.cut, sv: 1 }; }
      } catch (e) { console.error(e); }
      if (!pts) { pts = defaultPts(v); ai = { none: true }; }
      draft.views[v] = { img: img.src, w: img.naturalWidth, h: img.naturalHeight, pts, ...(ai ? { ai } : {}) };
      redraw(); updMini(); refreshSave();
    };
    const setImage = async (source) => {
      box.innerHTML = '<div class="ph">사진 바로 세우는 중…</div>';
      let n; try { n = await normalizePhoto(source, 1600, v !== 'bend'); } catch (e) { console.error(e); box.innerHTML = '<div class="ph">사진을 읽지 못했어요</div>'; return; }
      hi = n.hi; img = await loadImg(n.dataUrl);
      if (n.rotated) toast(`${VIEWS[v]}: 사진을 바로 세웠어요.`);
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
      cv.onpointermove = e => { if (!drag) return; const p = pos(e); draft.views[v].pts[drag] = { x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }; check = check.filter(k => k !== drag); redraw(drag); };
      cv.onpointerup = cv.onpointercancel = () => { if (drag) { drag = null; redraw(); updMini(); } };
    };
    slot.querySelector('input[type=file]').onchange = async e => { const f = e.target.files[0]; if (f) await setImage(f); e.target.value = ''; };
    slot.querySelector('.redo').onclick = () => img && detect();
    slot.querySelector('.rm').onclick = () => { delete draft.views[v]; img = hi = cv = null; check = []; box.innerHTML = '<div class="ph">사진을 올려 주세요</div>'; mini.innerHTML = ''; slot.querySelector('.rm').disabled = true; slot.querySelector('.redo').disabled = true; refreshSave(); };
    slot.querySelector('.cam').onclick = () => camera(async d => setImage(d));
  }
  $('#save').onclick = async () => {
    const t = { id: uid(), date: $('#dt').value || today(), views: draft.views, memo: '', height: m.height }; if (draft.dyn) t.dyn = draft.dyn;
    const bad = Object.entries(draft.views).filter(([v, d]) => !quality(v, d.pts, d.w, d.h, d.ai).ok);
    if (bad.length) { toast(`${bad.map(([v]) => VIEWS[v]).join(', ')} 사진은 재촬영이 필요해요. 다시 찍거나 '빼기'를 눌러 주세요.`, 5000); return; }
    for (const d of Object.values(draft.views)) delete d.qok;
    if (JSON.stringify(t).length > 950000) { toast('사진 용량이 너무 커요. 사진을 다시 올려 주세요.', 4000); return; }
    $('#save').disabled = true; $('#save').textContent = '저장 중…';
    try { await addTest(m, t); } catch (e) { console.error(e); toast('저장하지 못했어요. 인터넷 연결을 확인해 주세요.', 4000); $('#save').disabled = false; $('#save').textContent = '분석 완료 · 결과지 보기'; return; }
    go({ name: 'result', id, tid: t.id });
  };
}
function defaultPts(v) {
  if (v === 'bend') return { bL: { x: .38, y: .45 }, bR: { x: .62, y: .45 } };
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
  d.innerHTML = `<div style="width:min(720px,100%)"><div style="position:relative"><video autoplay playsinline muted style="width:100%;border-radius:8px;background:#000;display:block"></video><div class="camguide"><i class="cg-head"></i><i class="cg-feet"></i><i class="cg-mid"></i><span>머리는 위 선, 발은 아래 선에 맞춰 주세요</span></div></div><div class="row" style="justify-content:space-between;margin-top:10px"><span class="mute" id="cd"></span><div class="row"><button class="ghost" id="cx">닫기</button><button id="t5">5초 후 촬영</button><button class="pri" id="sh">촬영</button></div></div></div>`;
  document.body.append(d); const vid = d.querySelector('video'); vid.srcObject = stream;
  const close = () => { stream.getTracks().forEach(t => t.stop()); d.remove(); };
  const shot = () => { const c = document.createElement('canvas'); const s = Math.min(1, 1600 / Math.max(vid.videoWidth, vid.videoHeight)); c.width = vid.videoWidth * s; c.height = vid.videoHeight * s; c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height); const u = c.toDataURL('image/jpeg', .9); close(); onShot(u); };
  d.querySelector('#cx').onclick = close; d.querySelector('#sh').onclick = shot;
  d.querySelector('#t5').onclick = () => { let n = 5; const cd = d.querySelector('#cd'); const it = setInterval(() => { cd.textContent = `${n}초 뒤 촬영`; if (n-- <= 0) { clearInterval(it); shot(); } }, 1000); };
}

/* ---------------- 결과 이미지 (카톡·SNS 공유용) ---------------- */
async function shareResult(m, t, A) {
  toast('이미지를 만드는 중…');
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#2a1d15'); grd.addColorStop(.35, '#1d1d1d'); grd.addColorStop(1, '#151515'); g.fillStyle = grd; g.fillRect(0, 0, W, H);
  const F = (w, s) => `${w} ${s}px Pretendard,"Apple SD Gothic Neo",sans-serif`;
  try { const lg = await loadImg('img/logo-hex.png'); g.drawImage(lg, 60, 50, 110, 110 * lg.height / lg.width); } catch { }
  g.fillStyle = '#f26a2e'; g.font = F(800, 30); g.fillText('BE:MOVE GYM 체형분석 결과', 200, 92);
  g.fillStyle = '#fff'; g.font = F(900, 64); g.fillText(`${m.name} 님`, 200, 170);
  g.fillStyle = '#aaa'; g.font = F(500, 28); g.fillText(`${fmtD(t.date)} 촬영 · 정상 ${A.counts.ok} · 편위 ${A.counts.dev} · 판단 어려움 ${A.counts.hard}`, 200, 214);
  const vs = ['front', 'side', 'back'].filter(v => t.views[v]), pw = (W - 120 - (vs.length - 1) * 20) / Math.max(1, vs.length), ph = pw * 4 / 3, py = 260;
  for (let i = 0; i < vs.length; i++) {
    const v = vs[i], d = t.views[v], img = await loadImg(d.img), oc = document.createElement('canvas'); drawPose(oc, img, v, d.pts, { cls: drawCls(A, v), bad: !A.vq[v]?.ok });
    const x = 60 + i * (pw + 20), s = Math.min(pw / oc.width, ph / oc.height), dw = oc.width * s, dh = oc.height * s;
    g.fillStyle = '#000'; g.fillRect(x, py, pw, ph); g.drawImage(oc, x + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh);
    g.fillStyle = '#000000b0'; g.fillRect(x, py + ph - 44, pw, 44); g.fillStyle = '#fff'; g.font = F(700, 24); g.fillText(VIEWS[v], x + 14, py + ph - 14);
  }
  let y = py + ph + 64; g.fillStyle = '#fff'; g.font = F(800, 34); g.fillText('주요 체형 특징', 60, y); y += 14;
  for (const i of A.top.slice(0, 4)) { y += 54; g.fillStyle = '#2a2a2a'; g.fillRect(60, y - 38, W - 120, 46); g.fillStyle = '#ff8a3d'; g.fillRect(60, y - 38, 8, 46); g.fillStyle = '#fff'; g.font = F(700, 27); g.fillText(PATS[i.pat].t, 84, y - 6); }
  if (!A.top.length) { y += 54; g.fillStyle = '#4cc38a'; g.font = F(700, 30); g.fillText('뚜렷한 정렬 편위가 관찰되지 않았어요', 60, y); }
  const line = (label, arr, col) => { if (!arr.length) return; y += 58; g.fillStyle = col; g.font = F(800, 24); g.fillText(label, 60, y); g.fillStyle = '#ddd'; g.font = F(500, 23); let tx = arr.map(k => MUS[k].replace(/\(.*?\)/, '').trim() + '(' + (MUS[k].match(/\((.*?)\)/)?.[1] || '') + ')').join(', '); while (g.measureText(tx).width > W - 340 && tx.includes(',')) tx = tx.slice(0, tx.lastIndexOf(',')) + ' 외'; g.fillText(tx, 270, y); };
  line('약화 가능성', A.weak, '#4f8ff7'); line('과활성화 가능성', A.over, '#ef5b5b');
  g.fillStyle = '#888'; g.font = F(500, 21); g.fillText('사진 속 관절 위치를 바탕으로 한 운동 지도용 참고 자료입니다. 근육 상태는 기능평가로 확인하며 의학적 진단이 아닙니다.', 60, H - 46);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .9)), name = `체형분석_${m.name}_${t.date}.jpg`;
  const file = new File([blob], name, { type: 'image/jpeg' });
  try { if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `${m.name} 님 체형분석 결과` }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('결과 이미지를 저장했어요.');
}
const clsTag = (cls, label) => `<span class="ctag ${CLS[cls].c}">${esc(label || CLS[cls].s)}</span>`;
const musChip = (k, kind) => { const [en, ko] = [MUS[k].replace(/\(.*\)$/, ''), MUS[k].match(/\((.*)\)$/)?.[1] || '']; return `<span class="mchip m-${kind}"><b>${esc(ko)}</b><small>${esc(en)}</small></span>`; };
// 앞·옆·뒷모습 상세 설명 (회원에게 그대로 말해 줄 수 있는 쉬운 말)
const VX_SUB = { front: '앞에서 본 모습', side: '옆에서 본 모습', back: '뒤에서 본 모습', bend: '허리 숙여 뒤에서 본 모습' };
const short = n => { const m = n.match(/^[A-Za-z][A-Za-z ]+\((.+)\)/); return (m ? m[1] : n.replace(/\s*\(.*?\)\s*/g, '')).replace(/[◀▶]/g, '').trim(); };
const cmSay = i => i.cm != null && i.cm >= 0.5 && i.cls === 'dev' ? (i.k === 'sFhp' ? ` 사진으로 재 보면 귀가 어깨보다 약 ${i.cm}cm 앞에 있어요.` : /Sh$|Pel$/.test(i.k) ? ` 사진으로 재 보면 높이 차이가 약 ${i.cm}cm예요.` : '') : '';
const cmTxt = i => i.cm != null && i.cm >= 0.5 && i.cls === 'dev' ? `사진 추정 약 ${i.cm}cm` : '';
function viewScript(v, its, staff) {
  const dev = its.filter(i => i.cls === 'dev' && i.pat), ok = its.filter(i => i.cls === 'ok'), hard = its.filter(i => i.cls === 'hard');
  const VN = VIEWS[v];
  if (!its.some(i => i.cls !== 'na')) return '';
  const seen = new Set(), ds = dev.filter(i => !seen.has(i.pat) && seen.add(i.pat));
  let s = '';
  if (!ds.length) s = `${VN}에서 보면 정렬이 고르게 잘 맞아요. 지금 하는 운동을 꾸준히 이어 가면 돼요.`;
  else {
    const P0 = PATS[ds[0].pat];
    s = `${VN}에서 보면 ` + ds.slice(0, 2).map((i, n) => (n ? '그리고 ' : '') + PATS[i.pat].easy + cmSay(i)).join(' ');
    s += ` 이런 자세가 계속되면 ${P0.daily.split(',')[0].trim()} 같은 불편이 생기기 쉬워요. 운동은 ${P0.goal} 쪽으로 진행하고, 평소에는 ${P0.tip.replace(/\s*\d+초$/, '')}를 해 주세요.`;
  }
  if (ok.length && ds.length) s += ` ${ok.slice(0, 2).map(i => short(i.name)).join(', ')}은(는) 잘 맞아요.`;
  if (hard.length && staff) s += ` ${hard.slice(0, 2).map(i => short(i.name)).join(', ')}은(는) 사진만으로는 판단이 어려워 직접 확인해 볼게요.`;
  return s;
}
function viewExplainHtml(t, A, staff) {
  const vs = ['front', 'side', 'back', ...(t.views.bend ? ['bend'] : [])];
  return vs.map(v => {
    const its = A.items.filter(i => i.view === v), q = A.vq[v];
    const dev = its.filter(i => i.cls === 'dev'), ok = its.filter(i => i.cls === 'ok'), hard = its.filter(i => i.cls === 'hard');
    const sum = !t.views[v] ? `${VIEWS[v]} 사진이 없어 이 방향은 측정하지 못했어요.` : q && !q.ok ? `이 사진은 재촬영이 필요해 분석하지 않았어요. (${q.reasons[0]})` :
      `${its.length}개 항목 중 <b class="okc">${ok.length}개는 고르게 잘 맞고</b>${dev.length ? `, <b class="devc">${uniq(dev.map(i => short(i.name))).join(' · ')}</b>에서 차이가 보여요` : ', 뚜렷한 차이는 보이지 않아요'}${hard.length ? `. ${hard.length}개는 사진만으로 판단하기 어려워요` : ''}.`;
    const card = i => {
      const P = i.pat ? PATS[i.pat] : null, cm = cmTxt(i);
      return `<div class="vx-it ${CLS[i.cls].c}"><div class="vx-h"><span class="vx-ic">${i.cls === 'ok' ? '✓' : i.cls === 'dev' ? '!' : i.cls === 'hard' ? '?' : '–'}</span><b>${esc(i.name)}</b>${clsTag(i.cls, i.cls === 'dev' ? i.label : null)}${cm ? `<span class="vx-cm">${esc(cm)}</span>` : ''}</div>
        ${P ? `<p class="vx-easy">${esc(P.easy)}</p><div class="vx-sub"><b>생활 속 영향</b><span>${esc(P.daily)}</span></div><div class="vx-sub"><b>평소에 할 것</b><span>${esc(P.tip)}</span></div>` : ''}
        <small class="vx-ev">${i.cls === 'na' ? esc(i.ev) : `근거: ${esc(i.ev)}`}</small></div>`;
    };
    const order = [...dev, ...hard, ...ok, ...its.filter(i => i.cls === 'na')];
    const say = viewScript(v, its, staff);
    return `<div class="vx"><div class="vx-ph">${t.views[v] ? `<canvas data-vx="${v}"></canvas>` : `<div class="sph-none" style="aspect-ratio:3/4;border-radius:10px">사진 없음</div>`}</div>
      <div class="vx-b"><h3>${VIEWS[v]} <small class="mute">${VX_SUB[v]}</small></h3><p class="vx-sum">${sum}</p>
      ${say ? `<div class="vx-say"><b>💬 쉽게 말하면</b><p>${esc(say)}</p></div>` : ''}
      <div class="vx-grid">${order.map(card).join('')}</div></div></div>`;
  }).join('');
}
const uniq = a => [...new Set(a)];
async function viewResult(id, tid) {
  const m = await loadMember(id); const ti = m?.tests.findIndex(t => t.id === tid); if (!m || ti < 0) return go({ name: 'home' });
  const t = m.tests[ti], A = assess(t), prevT = m.tests[ti - 1], PA = prevT ? assess(prevT) : null;
  const staff = !isMember(), main = ['front', 'side', 'back'];
  const photo = v => t.views[v] ? `<div class="sph"><canvas data-v="${v}"></canvas><span class="sph-c">${VIEWS[v]}${A.vq[v]?.ok ? '' : ' · 재촬영 필요'}</span></div>` : `<div class="sph sph-none"><span>${VIEWS[v]}<br>사진 없음</span></div>`;
  const topHtml = A.top.length ? A.top.map((i, n) => `<li><span class="num">${n + 1}</span><div><b>${esc(PATS[i.pat].t)}</b><small>${VIEWS[i.view]} · ${esc(i.by === 'trainer' ? '트레이너 육안 확인' : i.ev)}</small></div></li>`).join('') : '<li class="none">뚜렷한 정렬 편위가 관찰되지 않았어요.<br><small>지금 정렬을 유지하는 운동을 이어 가세요.</small></li>';
  const chips = (arr, kind, n = 6) => arr.length ? arr.slice(0, n).map(k => musChip(k, kind)).join('') + (arr.length > n ? `<span class="mute" style="font-size:12px">외 ${arr.length - n}</span>` : '') : '<span class="mute" style="font-size:12.5px">해당 없음</span>';
  const pendingNote = staff && A.pending ? `<span class="ctag c-pend">직접 확인 예정 ${A.pending}</span>` : '';
  app.innerHTML = `
  <div class="noprint row" style="justify-content:space-between;margin-bottom:10px">
    <button class="ghost sm" id="back">‹ ${isMember() ? '내 기록 목록' : esc(m.name) + ' 님 이력'}</button>
    <div class="row">${staff ? '<button class="sm" id="edit">사진·점 다시 보기</button>' : ''}<button class="sm" id="shr">이미지 저장·공유</button><button class="sm" id="prt">인쇄 / PDF</button>${staff ? '<button class="pri sm" id="re">재검사</button>' : ''}</div>
  </div>
  <section class="sum">
    <div class="sum-head"><div><div class="eyebrow">BE:MOVE GYM 체형분석 결과지</div><h2>${esc(m.name)} 님 <small class="mute">${esc(fmtD(t.date))} 촬영 · ${esc(memberLine(m))}</small></h2></div>
      <div class="sum-cnt">${clsTag('ok', '정상 ' + A.counts.ok)}${clsTag('dev', '편위 관찰 ' + A.counts.dev)}${clsTag('hard', '판단 어려움 ' + A.counts.hard)}${A.counts.na ? clsTag('na', '측정 불가 ' + A.counts.na) : ''}${pendingNote}</div></div>
    <div class="sum-grid">
      <div><div class="sum-ph">${main.map(photo).join('')}</div><div class="sum-c" style="margin-top:12px"><h3><i>E</i> 우선 개선 방향</h3><ul class="dots">${(A.plan.goals.length ? A.plan.goals : ['현재 정렬 유지']).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>
      <div class="sum-c"><h3><i>B</i> 주요 체형 특징</h3><ol class="toplist">${topHtml}</ol></div>
      <div class="sum-c"><h3><i>C</i> 근육 기능 <span class="mute">사진 기반 추정</span></h3>
        <div class="mk"><b class="kb">약화 가능성</b><div class="chips">${chips(A.weak, 'weak')}</div></div>
        <div class="mk"><b class="kr">과활성화 가능성</b><div class="chips">${chips(A.over, 'over')}</div></div>
        ${A.check.length ? `<div class="mk"><b class="kg">추가 기능평가 필요</b><div class="chips">${chips(A.check, 'chk')}</div></div>` : ''}
        <h3 style="margin-top:12px"><i>E</i> 추천 기능평가</h3><ul class="dots">${(A.plan.tests.length ? A.plan.tests.slice(0, 3) : ['정기 재촬영으로 변화 확인']).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    </div>
    <p class="sum-foot">사진 속 관절 위치로 정렬을 비교한 참고 자료예요. 근육의 실제 근력·긴장도는 사진으로 확정할 수 없어 '가능성'으로 표시하며, 트레이너의 신체검사·기능평가로 확인합니다.</p>
  </section>

  <section class="panel sec"><h2>A. 신체 정렬 분석 <span class="mute" style="font-size:13px;font-weight:500">앞·옆·뒷모습 설명</span></h2>
    <p class="mute" style="font-size:12.5px;margin:-4px 0 12px">사진 위 색깔 선: <span style="color:#6fdaa5">초록</span> 정상 · <span style="color:#ffa266">주황</span> 편위 관찰 · <span style="color:#c4cbd2">회색</span> 판단 어려움. ▼는 더 낮은 쪽, ○는 확인할 관절, 하늘색 점선은 기준 수직선, 흰 점선 원은 바른 자세일 때의 위치예요. ◀ ▶는 사진에서 보이는 방향이에요.</p>
    ${viewExplainHtml(t, A, staff)}</section>
  <section class="panel sec"><div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">항목별 판정표 <span class="mute" style="font-size:13px;font-weight:500">판단 근거${staff ? ' · 트레이너 판정' : ''}</span></h2><div class="tabs noprint" id="tabs">${[...main, ...(t.views.bend ? ['bend'] : [])].map((v, n) => `<button data-f="${v}" class="${n ? '' : 'on'}">${VIEWS[v]}</button>`).join('')}<button data-f="all">전체</button></div></div>
    <div class="legend">${['ok', 'dev', 'hard', 'na'].map(k => `${clsTag(k)}<span class="mute">${k === 'ok' ? '정상 범위로 관찰됨' : k === 'dev' ? '정렬의 비대칭 또는 편위가 관찰됨' : k === 'hard' ? '사진만으로 판단하기 어려움' : '사진이 없거나 재촬영 필요'}</span>`).join('')}</div>
    <div id="align"></div>
    ${staff ? '<p class="mute" style="font-size:12.5px;margin:8px 0 0">AI는 관절점으로 볼 수 있는 항목만 판정해요. 사진으로 볼 수 없는 항목(견갑골, 흉추·요추 곡선, 골반 경사 등)은 트레이너가 직접 보고 오른쪽에서 골라 주세요. 고른 내용이 결과지에 바로 반영돼요.</p>' : ''}</section>

  <section class="panel sec"><h2>C. 근육 기능 분석</h2>
    <div class="mus3">
      <div><h4 class="kb">약화 또는 기능 저하 가능성</h4>${A.weak.length ? A.weak.map(k => `<div class="mrow">${musChip(k, 'weak')}<small class="mute">${esc(A.pats.filter(p => PATS[p].weak.includes(k)).map(p => PATS[p].t).join(', '))}</small></div>`).join('') : '<p class="mute">해당 없음</p>'}</div>
      <div><h4 class="kr">과활성화 또는 긴장 증가 가능성</h4>${A.over.length ? A.over.map(k => `<div class="mrow">${musChip(k, 'over')}<small class="mute">${esc(A.pats.filter(p => PATS[p].over.includes(k)).map(p => PATS[p].t).join(', '))}</small></div>`).join('') : '<p class="mute">해당 없음</p>'}</div>
      <div><h4 class="kg">추가 기능평가 필요</h4>${A.check.map(k => `<div class="mrow">${musChip(k, 'chk')}<small class="mute">약화·과활성화 양쪽 소견이 겹쳐 검사로 확인</small></div>`).join('')}${A.tests.length ? `<ul class="dots">${A.tests.slice(0, 8).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="mute">해당 없음</p>'}</div>
    </div>
    <p class="mute" style="font-size:12.5px;margin:10px 0 0">사진으로는 근육의 실제 근력이나 긴장도를 확진할 수 없어요. 위 목록은 관찰된 정렬에서 흔히 함께 나타나는 근육 패턴이며, 도수근력·길이 검사로 확인이 필요해요.</p></section>

  ${A.top.length ? `<section class="panel sec"><h2>D. 해부학적 비교</h2><p class="mute" style="font-size:13px;margin:0 0 10px">정상 정렬과 관찰된 정렬 경향을 비교한 도식 그림이에요. <span style="color:#ef5b5b">빨강</span> 과활성화 가능성 · <span style="color:#4f8ff7">파랑</span> 약화 가능성 · 노란 점은 관절 기준점 · 하늘색 점선은 기준 수직선이에요. 좌우 그림은 사진과 같은 방향이에요.</p>
    <div class="anats">${A.top.slice(0, 4).map(i => anatomyPair(i.pat, i.dir || 1)).join('')}</div></section>` : ''}

  <section class="panel sec"><h2>E. 운동 방향 제안</h2><div class="plan">
    <div><h4>우선 개선할 신체 정렬</h4><ul class="dots">${(A.plan.goals.length ? A.plan.goals : ['현재 정렬 유지']).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div><h4>추천 기능평가</h4><ul class="dots">${(A.plan.tests.length ? A.plan.tests : ['정기 재촬영으로 변화 확인']).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div><h4>추천 운동 방향</h4><ul class="dots">${(A.plan.ex.length ? A.plan.ex : ['전신 근력·유연성 운동 유지']).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <div><h4>주의해야 할 움직임</h4><ul class="dots">${(A.plan.avoid.length ? A.plan.avoid : ['특별히 피할 동작 없음']).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
  </div></section>

  ${PA ? `<section class="panel sec"><h2>전·후 비교 <span class="mute" style="font-size:13px">${esc(fmtD(prevT.date))} → ${esc(fmtD(t.date))}</span></h2>
    <div class="ba">${main.filter(v => t.views[v] && prevT.views[v]).map(v => `<div class="ba-row"><b>${VIEWS[v]}</b><div class="ba-pair"><figure><canvas data-ba="prev" data-v="${v}"></canvas><figcaption>${esc(fmtD(prevT.date))}</figcaption></figure><span class="ba-arrow">→</span><figure><canvas data-ba="cur" data-v="${v}"></canvas><figcaption>${esc(fmtD(t.date))}</figcaption></figure></div></div>`).join('')}</div>
    <div class="ba-sum ba-list">${(() => { const ch = A.items.map(i => { const o = PA.items.find(x => x.k === i.k); return o && o.cls !== i.cls && o.cls !== 'na' && i.cls !== 'na' ? { i, o } : null; }).filter(Boolean); return ch.length ? ch.map(({ i, o }) => `<div class="bach"><span>${esc(i.name)}</span>${clsTag(o.cls, o.label)}<span class="mute">→</span>${clsTag(i.cls, i.label)}</div>`).join('') : '<span class="mute" style="font-size:13px">판정이 바뀐 항목이 없어요.</span>'; })()}</div></section>` : ''}

  ${t.dyn ? `<section class="panel sec"><h2>동작 분석</h2><p class="mute" style="font-size:13px;margin:0 0 12px">영상의 매 장면에서 관절 위치를 찾아 움직이는 동안의 정렬을 측정했어요. ◀ ▶ 는 사진에서 보이는 방향이에요.</p>${dynHtml(t.dyn)}</section>` : ''}

  ${staff ? `<section class="panel sec"><h2>트레이너 메모</h2><textarea id="memo" rows="3" placeholder="상담 내용, 통증 부위, 기능평가 결과, 다음 목표 등을 적어 두세요.">${esc(t.memo || '')}</textarea><div class="row noprint" style="justify-content:flex-end;margin-top:8px"><span class="mute" id="ms" style="font-size:12.5px"></span></div></section>` : (t.memo ? `<section class="panel sec"><h2>트레이너 메모</h2><p style="white-space:pre-wrap;margin:0">${esc(t.memo)}</p></section>` : '')}
  <p class="mute" style="font-size:12px;margin-top:14px">이 결과지는 사진 속 관절 위치로 정렬을 비교한 운동 지도용 참고 자료이며 의학적 진단이 아닙니다. 통증이 있거나 차이가 크면 전문 의료진과 상담하세요.</p>`;

  for (const c of app.querySelectorAll('canvas[data-vx]')) { const v = c.dataset.vx, d = t.views[v]; loadImg(d.img).then(img => drawPose(c, img, v, d.pts, { cls: drawCls(A, v), bad: !A.vq[v]?.ok })); }
  for (const c of app.querySelectorAll('.sph canvas')) { const v = c.dataset.v, d = t.views[v]; loadImg(d.img).then(img => drawPose(c, img, v, d.pts, { cls: drawCls(A, v), bad: !A.vq[v]?.ok })); }
  for (const c of app.querySelectorAll('canvas[data-ba]')) { const pv = c.dataset.ba === 'prev', tt = pv ? prevT : t, AA = pv ? PA : A, v = c.dataset.v, d = tt.views[v]; loadImg(d.img).then(img => drawPose(c, img, v, d.pts, { cls: drawCls(AA, v), bad: !AA.vq[v]?.ok })); }
  const drawAlign = f => {
    const vs = f === 'all' ? Object.keys(VIEWS) : [f];
    $('#align').innerHTML = vs.map(v => {
      const its = A.items.filter(i => i.view === v); if (!its.length) return '';
      const q = A.vq[v];
      return `${f === 'all' ? `<h4 style="margin:14px 0 6px">${VIEWS[v]}</h4>` : ''}${q && !q.ok ? `<div class="retake"><b>재촬영 필요</b> · ${q.reasons.map(esc).join(' · ')}</div>` : ''}
      <div class="atab">${its.map(i => `<div class="arow"><div class="an"><b>${esc(i.name)}</b><small class="mute">${i.src === 'ai' ? 'AI 관절점' : '트레이너 육안'}${i.by === 'trainer' && i.src === 'ai' ? ' → 트레이너 확인' : ''}</small></div>
        <div class="ac">${clsTag(i.cls, i.cls === 'dev' ? i.label : null)}</div>
        <div class="ae">${esc(i.ev)}${i.src === 'manual' && i.cls !== 'na' ? `<small class="mute">확인 부위: ${esc(i.look)}</small>` : ''}</div>
        ${staff ? `<div class="as noprint">${i.cls === 'na' ? '' : `<select data-k="${i.k}" aria-label="${esc(i.name)} 트레이너 판정"><option value="">${i.src === 'ai' ? 'AI 판정 사용' : '트레이너 판정'}</option>${i.opts.map(o => `<option value="${o.v}" ${t.manual?.[i.k] === o.v ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}</select>`}</div>` : ''}</div>`).join('')}</div>`;
    }).join('');
  };
  drawAlign('front');
  $('#tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#tabs').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); drawAlign(b.dataset.f); };
  $('#shr').onclick = () => shareResult(m, t, A);
  $('#back').onclick = () => go(isMember() ? { name: 'home' } : { name: 'member', id });
  $('#prt').onclick = () => { try { window.print(); } catch { toast('이 화면에서는 인쇄가 막혀 있어요. 앱을 브라우저에서 직접 열면 인쇄할 수 있어요.'); } };
  if (!staff) return;
  $('#align').onchange = async e => {
    const s = e.target.closest('select[data-k]'); if (!s) return;
    const tab = $('#tabs .on')?.dataset.f || 'front', y = window.scrollY;
    t.manual = { ...(t.manual || {}) }; if (s.value) t.manual[s.dataset.k] = s.value; else delete t.manual[s.dataset.k];
    s.disabled = true;
    try { await updateTest(m, t); if (ti === m.tests.length - 1) await refreshSummary(m); } catch (err) { console.error(err); toast('저장하지 못했어요. 인터넷 연결을 확인해 주세요.'); s.disabled = false; return; }
    await viewResult(id, tid); window.scrollTo(0, y);
    const b = $(`#tabs [data-f="${tab}"]`); if (b && tab !== 'front') b.click();
  };
  $('#re').onclick = () => go({ name: 'capture', id });
  $('#edit').onclick = () => editTest(m, t);
  let tm; $('#memo').oninput = e => { clearTimeout(tm); $('#ms').textContent = '저장 중…'; tm = setTimeout(async () => { t.memo = e.target.value; await updateTest(m, t); $('#ms').textContent = '저장됨'; }, 600); };
}
// 저장된 검사의 점 위치 고치기
function editTest(m, t) {
  const d = document.createElement('div'); d.className = 'modal';
  const vs = Object.keys(t.views);
  d.innerHTML = `<div style="width:min(980px,100%)"><h2>점 위치 고치기</h2><p class="mute" style="font-size:13px;margin-top:0">점을 끌어서 관절 위치를 맞추면 판정이 다시 계산돼요. 옮긴 점은 확인된 점으로 처리돼요.</p><div class="slots">${vs.map(v => `<div class="slot" data-v="${v}"><b>${VIEWS[v]}</b><div class="cv"></div></div>`).join('')}</div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="ghost" id="cx">취소</button><button class="pri" id="ok">저장</button></div></div>`;
  document.body.append(d);
  const copy = JSON.parse(JSON.stringify(Object.fromEntries(vs.map(v => [v, t.views[v].pts])))), moved = {};
  for (const slot of d.querySelectorAll('.slot')) {
    const v = slot.dataset.v, cv = document.createElement('canvas'); slot.querySelector('.cv').append(cv); let img, drag = null;
    const vd = t.views[v];
    loadImg(vd.img).then(i => { img = i; drawPose(cv, img, v, copy[v], { edit: true }); });
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, sc: r.width }; };
    cv.onpointerdown = e => { const p = pos(e); let best, bd = 1e9; for (const [k, q] of Object.entries(copy[v])) { const dd = Math.hypot((q.x - p.x) * p.sc, (q.y - p.y) * p.sc * vd.h / vd.w); if (dd < bd) { bd = dd; best = k; } } if (bd < 30) { drag = best; cv.setPointerCapture(e.pointerId); } };
    cv.onpointermove = e => { if (!drag) return; const p = pos(e); copy[v][drag] = { x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }; (moved[v] ||= new Set()).add(drag); drawPose(cv, img, v, copy[v], { edit: true, active: drag }); };
    cv.onpointerup = cv.onpointercancel = () => { drag = null; img && drawPose(cv, img, v, copy[v], { edit: true }); };
  }
  d.querySelector('#cx').onclick = () => d.remove();
  d.querySelector('#ok').onclick = async () => { for (const v of vs) { t.views[v].pts = copy[v]; if (t.views[v].chk && moved[v]) t.views[v].chk = t.views[v].chk.filter(k => !moved[v].has(k)); } await updateTest(m, t); await refreshSummary(m); d.remove(); render(); };
}

/* ---------------- QR로 열었을 때 설치 안내 (?install) ---------------- */
function installOverlay() {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
  const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const ipad = ios && !/iPhone|iPod/.test(ua), android = /Android/.test(ua);
  const iosChrome = ios && /CriOS/.test(ua), iosInApp = ios && /Instagram|FBAN|FBAV|NAVER|Line\/|DaumApps|KAKAOTALK|BAND/.test(ua), iosSafari = ios && !iosChrome && !iosInApp && /Safari/.test(ua);
  const share = '<svg viewBox="0 0 24 24" width="18" height="18" style="vertical-align:-3px" aria-label="공유"><path d="M12 3v12M8 7l4-4 4 4M6 11v9h12v-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const box = document.createElement('div'); box.className = 'io';
  const arrow = cls => { const x = document.createElement('div'); x.className = 'io-arrow ' + cls; x.textContent = cls === 'up' ? '⬆' : '⬇'; document.body.append(x); return x; };
  let arr = null;
  const close = () => { box.remove(); arr?.remove(); };
  const steps = l => `<div class="io-steps">${l.map((s, i) => `<div><i>${i + 1}</i><span>${s}</span></div>`).join('')}</div>`;
  const head = `${LOGO_FULL}<h2>비무브짐 체형분석 앱 설치</h2>`;
  const skip = '<button class="io-skip" id="ioskip">지금은 그냥 웹으로 볼게요</button>';
  const render = () => {
    if (window.__installed) { box.innerHTML = `<div class="io-card">${head}<p><b>설치됐어요!</b><br>홈 화면의 <b>체형분석</b> 아이콘으로 열어 주세요.</p><button class="pri io-btn" id="ioskip">확인</button></div>`; arr?.remove(); }
    else if (window.__bip) {
      box.innerHTML = `<div class="io-card">${head}<p>아래 버튼을 누르고 <b>설치</b>를 한 번 더 누르면 홈 화면에 앱이 생겨요.</p><button class="pri io-btn" id="iogo">📲 앱 설치하기</button>${skip}</div>`;
      box.querySelector('#iogo').onclick = async () => { const e = window.__bip; window.__bip = null; e.prompt(); const r = await e.userChoice.catch(() => ({})); if (r.outcome === 'accepted') { window.__installed = true; } render(); };
    } else if (iosSafari) {
      arr = arr || arrow(ipad ? 'up' : 'down');
      box.innerHTML = `<div class="io-card">${head}${steps([`${ipad ? '오른쪽 위' : '화면 아래'} <b>공유 버튼</b> ${share} 누르기${ipad ? '' : '<br><span class="mute" style="font-size:13px">안 보이면 아래 ⋯ 버튼을 먼저 누르세요</span>'}`, '목록을 올려서 <b>홈 화면에 추가</b> 누르기', '오른쪽 위 <b>추가</b> 누르면 끝!'])}${skip}</div>`;
    } else if (iosChrome) {
      arr = arr || arrow('up');
      box.innerHTML = `<div class="io-card">${head}${steps([`주소창 오른쪽 <b>공유 버튼</b> ${share} 누르기`, '<b>홈 화면에 추가</b> 누르기', '<b>추가</b> 누르면 끝!'])}<p class="mute" style="font-size:13px">안 되면 Safari에서 이 주소를 열어 주세요.</p>${skip}</div>`;
    } else if (iosInApp) {
      arr = arr || arrow(/KAKAOTALK/.test(ua) ? 'downr' : 'up');
      box.innerHTML = `<div class="io-card">${head}${steps([`${/KAKAOTALK/.test(ua) ? '오른쪽 아래' : '오른쪽 위'} <b>⋯</b> 메뉴 누르기`, '<b>Safari로 열기</b> (또는 다른 브라우저로 열기) 누르기', 'Safari에서 다시 뜨는 안내를 따라 하면 끝!'])}${skip}</div>`;
    } else if (android) {
      arr = arr || arrow('up');
      box.innerHTML = `<div class="io-card">${head}${steps(['오른쪽 위 <b>⋮</b> 메뉴 누르기', '<b>앱 설치</b> 또는 <b>홈 화면에 추가</b> 누르기', '<b>설치</b> 누르면 끝!'])}<p class="mute" style="font-size:13px">삼성 인터넷이라면 아래 ≡ 메뉴 → 현재 페이지 추가 → 홈 화면.</p>${skip}</div>`;
    } else {
      box.innerHTML = `<div class="io-card">${head}<p>주소창 오른쪽의 <b>설치 아이콘</b>(또는 메뉴 → 앱 설치)을 누르면 따로 창이 뜨는 앱이 돼요.<br>휴대폰이라면 QR을 휴대폰 카메라로 찍어 주세요.</p>${skip}</div>`;
    }
    const sk = box.querySelector('#ioskip'); if (sk) sk.onclick = close;
  };
  document.body.append(box); render();
  document.addEventListener('bip', render); document.addEventListener('bipdone', render);
}
if (new URLSearchParams(location.search).has('install')) installOverlay();

/* ---------------- 회원 앱에서 로그인 이어받기 (poselink-v1) ----------------
   회원 앱의 체형 탭(?from=member)이 이름·연락처·PIN을 넘겨주면 다시 묻지 않고 들어가요.
   PIN은 로그인에만 쓰고 저장하지 않아요. 회원 앱 주소에서 온 메시지만 받아요. */
const LINK_ORIGINS = ['https://bemovegym24-member.web.app', 'https://bemovegym24-member.firebaseapp.com',
  'https://bemovegym24-member--v3-preview-hfk6dxnm.web.app']; // 마지막은 회원 앱 미리보기 주소
const LINKED = new URLSearchParams(location.search).get('from') === 'member' && window.parent !== window;
let linkInfo = null, linkChain = Promise.resolve();
const linkOriginOk = o => LINK_ORIGINS.includes(o) || (EMU && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o));
const memberPhoneOf = u => isMemberUser(u) ? (/^m(\d+)/.exec(u.email) || [])[1] : '';
function startLink() {
  booting = true; window.__booted = true;
  const release = setTimeout(() => { if (!linkInfo) { booting = false; onUser(auth.currentUser); } }, 8000);
  window.addEventListener('message', e => {
    if (e.source !== window.parent || !linkOriginOk(e.origin)) return;
    const d = e.data || {};
    if (d.type === 'bm-pose-login' && validPhone(d.t)) { clearTimeout(release); linkChain = linkChain.then(() => linkLogin({ name: String(d.n || '').trim().slice(0, 20), ph: digits(d.t), pin: validPin(d.pin || '') ? d.pin : '' })).catch(err => { console.error(err); booting = false; linkPinView(authMsg(err)); }); }
    if (d.type === 'bm-pose-logout') { clearTimeout(release); linkChain = linkChain.then(async () => { booting = true; linkInfo = null; me = null; app.innerHTML = ''; renderHeader(); if (isMemberUser(auth.currentUser)) await F.signOut(auth); }).catch(() => { }); }
  });
  // 비밀이 없는 신호라 받는 주소를 정하지 않아요
  window.parent.postMessage({ type: 'bm-pose-ready' }, '*');
}
async function linkLogin(info) {
  booting = true; linkInfo = { name: info.name, ph: info.ph };
  await auth.authStateReady();
  const u = auth.currentUser;
  linkInfo.appPin = info.pin || '';
  if (u && memberPhoneOf(u) === info.ph) {
    if (info.pin) { try { await F.reauthenticateWithCredential(u, F.EmailAuthProvider.credential(u.email, pinPw(info.pin))); } catch (err) { if (PIN_BAD.includes(err.code)) { booting = false; return linkSyncView(); } } }
    booting = false; if (me?.uid !== u.uid) await onUser(u); return;
  }
  if (u && !isMemberUser(u)) { booting = false; return onUser(u); }  // 직원이 로그인해 둔 기기
  if (u) { await F.signOut(auth); me = null; renderHeader(); }
  if (!info.pin) return linkPinView();
  await linkWithPin(info.pin, true);
}
/* pinsync-v1: 체형분석 PIN을 회원 앱 비밀번호(PIN)로 맞춰요. 예전 체형분석 PIN은 딱 한 번만 물어봐요. */
const PIN_BAD = ['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'];
function linkSyncView(msg = '') {
  linkCard(`<h1>PIN 번호 맞추기</h1><p class="lg-sub">${esc(linkInfo.name)} 님, 체형분석 PIN이 회원 앱 비밀번호와 달라요. 예전 체형분석 PIN을 <b>한 번만</b> 넣어 주세요. 그 뒤로는 회원 앱 비밀번호 하나로 자동으로 열려요.</p>
    <form id="lf"><label>예전 체형분석 PIN<input name="old" type="password" required inputmode="numeric" maxlength="6" autocomplete="current-password" placeholder="••••"></label>
    <p id="le" class="lg-err">${esc(msg)}</p><button class="pri lg-btn">맞추고 열기</button></form>
    <p class="mute" style="font-size:13px">예전 PIN이 기억나지 않으면 담당 트레이너에게 "체형분석 PIN 다시 만들기"를 요청해 주세요.</p>`);
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const old = new FormData(e.target).get('old'), b = e.target.querySelector('button');
    if (!validPin(old)) { $('#le').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    b.disabled = true; booting = true;
    try {
      let u = auth.currentUser;
      if (u && memberPhoneOf(u) === linkInfo.ph) await F.reauthenticateWithCredential(u, F.EmailAuthProvider.credential(u.email, pinPw(old)));
      else { const ml = await F.getDoc(D('mlogins', linkInfo.ph)), rev = ml.exists() ? ml.data().rev || 0 : 0; u = (await F.signInWithEmailAndPassword(auth, memberEmail(rev ? `${linkInfo.ph}r${rev}` : linkInfo.ph), pinPw(old))).user; }
      if (linkInfo.appPin && linkInfo.appPin !== old) await F.updatePassword(u, pinPw(linkInfo.appPin));
      booting = false; pendingName = null; await onMemberUser(u);
      toast('체형분석 PIN을 회원 앱 비밀번호와 같게 맞췄어요.');
    } catch (err) {
      console.error(err); booting = false;
      $('#le').textContent = PIN_BAD.includes(err.code) ? '예전 체형분석 PIN이 맞지 않아요.' : authMsg(err);
      b.disabled = false;
    }
  };
}
async function linkWithPin(pin, fromApp) {
  const { name, ph } = linkInfo; booting = true;
  let made = null;
  try {
    const ml = await F.getDoc(D('mlogins', ph)), rev = ml.exists() ? ml.data().rev || 0 : 0;
    let cr;
    if (ml.exists()) cr = await F.signInWithEmailAndPassword(auth, memberEmail(rev ? `${ph}r${rev}` : ph), pinPw(pin));
    else {
      cr = made = await F.createUserWithEmailAndPassword(auth, memberEmail(ph), pinPw(pin));
      const m = (await F.getDocs(F.query(F.collection(db, 'members'), F.where('phone', '==', ph)))).docs.map(d => ({ ...d.data(), id: d.id })).filter(x => memName(x.name) === memName(name) && !x.appUid).sort((x, y) => (y.updated || 0) - (x.updated || 0))[0];
      if (!m) { await cr.user.delete(); made = null; return linkNoRecordView(); }
      await F.updateDoc(D('members', m.id), { appUid: cr.user.uid, appSet: Date.now() });
      made = null;
      await F.setDoc(D('mlogins', ph), { rev: 0 });
    }
    pendingName = null; await onMemberUser(cr.user);
  } catch (err) {
    console.error(err);
    if (made) await made.user.delete().catch(() => F.signOut(auth).catch(() => { }));
    if (fromApp && !made && PIN_BAD.includes(err.code)) { booting = false; return linkSyncView(); }
    linkPinView(['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/email-already-in-use'].includes(err.code) ? '체형분석 PIN이 회원 앱과 달라요. 체형분석에서 쓰던 PIN을 한 번만 넣어 주세요. 잊으셨다면 담당 트레이너에게 말씀해 주세요.' : authMsg(err));
  } finally { booting = false; }
}
function linkCard(inner) { window.__booted = true; app.innerHTML = `<section class="lg-card" style="max-width:440px;margin:24px auto">${inner}</section>`; }
function linkPinView(msg = '') {
  linkCard(`<h1>내 체형분석 보기</h1><p class="lg-sub">${esc(linkInfo.name)} 님(${esc(fmtPhone(linkInfo.ph))}), PIN 번호를 한 번만 넣어 주세요. 다음부터는 바로 열려요.</p>
    <form id="lf"><label>PIN 번호 (숫자 4~6자리)<input name="pin" type="password" required inputmode="numeric" maxlength="6" autocomplete="current-password" placeholder="••••"></label>
    <p id="le" class="lg-err">${esc(msg)}</p><button class="pri lg-btn">내 결과 보기</button></form>`);
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const pin = new FormData(e.target).get('pin');
    if (!validPin(pin)) { $('#le').textContent = 'PIN 번호는 숫자 4~6자리예요.'; return; }
    e.target.querySelector('button').disabled = true; await linkWithPin(pin);
  };
}
function linkNoRecordView() {
  linkCard(`<h1>아직 체형분석 기록이 없어요</h1><p class="lg-sub">센터에서 체형분석을 받으면 여기에서 결과지를 바로 볼 수 있어요. 이미 받으셨다면 담당 트레이너에게 이름과 연락처 등록을 확인해 달라고 말씀해 주세요.</p>`);
}

/* ---------------- 시작 ---------------- */
$('#homeBtn').onclick = () => go({ name: 'home' });
$('#trBtn').onclick = () => go({ name: 'trainers' });
$('#acctBtn').onclick = accountMenu;
renderHeader();
if (!initFirebase()) {
  app.innerHTML = '<section class="panel" style="max-width:520px;margin:40px auto"><h2>서버 연결 설정이 필요해요</h2><p class="mute">firebase-config.js에 Firebase 설정값이 아직 들어가지 않았어요.</p></section>';
} else {
  if (LINKED) startLink();
  F.onAuthStateChanged(auth, u => { if (booting) return; const k = u?.uid || ''; if (k && (me?.uid === k || handling === k)) return; handling = k; onUser(u).finally(() => { if (handling === k) handling = null; }); });
}
