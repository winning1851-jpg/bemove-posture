// 체형 평가: 사진 관절점 → 정상 / 편위 관찰 / 사진만으로 판단 어려움 / 측정 불가
// 원칙: 근거 없는 각도·정상 범위를 만들지 않는다. 사진으로 볼 수 없는 항목은 트레이너가 직접 체크한다.
import { computeView, clsOf, quality, VIEWS } from './analysis.js?v=21';

export const CLS = {
  ok: { t: '정상 범위로 관찰됨', s: '정상', c: 'c-ok' },
  dev: { t: '비대칭 또는 편위가 관찰됨', s: '편위', c: 'c-dev' },
  hard: { t: '사진만으로 판단하기 어려움', s: '판단 어려움', c: 'c-hard' },
  na: { t: '측정 불가', s: '측정 불가', c: 'c-na' }
};
const LR = d => d > 0 ? '▶' : '◀'; // 사진 기준 방향

/* ---------- 근육·검사·운동 지식 (패턴별) ----------
   weak = 약화 가능성, over = 과활성화 가능성. 사진만으로는 확진할 수 없으므로 항상 '가능성'으로 표기 */
export const PATS = {
  fhp: { t: '거북목 (Forward Head Posture)', easy: '머리가 어깨보다 앞으로 나와 있어요. 머리 무게(약 5kg)를 목 뒤 근육이 하루 종일 붙잡고 버티는 상태예요.', daily: '목·어깨 뭉침, 두통, 오래 앉아 있으면 쉽게 피로', tip: '휴대폰·모니터는 눈높이로 올리고, 틈틈이 턱을 살짝 뒤로 당기기', goal: '머리를 어깨 위로 되돌리는 정렬', weak: ['dnf', 'lt'], over: ['ut', 'lev', 'scm', 'subocc'], tests: ['두개경추 굴곡 검사(CCFT): 심부 경부 굴곡근 지구력', '경추 가동범위 검사'], ex: ['턱 당기기(친 턱)로 심부 경부 굴곡근 활성화', '흉추 신전 가동성 운동', '상부 승모근·후두하근 이완'], avoid: ['고개를 앞으로 뺀 채 하는 상체 운동', '오래 고개 숙인 휴대폰 사용'], fig: { type: 'side', p: { head: 1 }, hl: { dnf: 'weak', lt: 'weak', ut: 'over', scm: 'over' } } },
  rsh: { t: '라운드 숄더 (Rounded Shoulder)', easy: '어깨가 앞으로 둥글게 말려 있어요. 가슴 근육은 짧아지고 등 근육은 늘어나 약해지기 쉬운 상태예요.', daily: '어깨 앞쪽 통증, 팔을 머리 위로 올릴 때 걸림, 숨이 얕아짐', tip: '문틀에 팔을 대고 가슴 펴기 스트레칭 30초', goal: '견갑골을 뒤·아래로 모은 어깨 정렬', weak: ['lt', 'mt', 'sa'], over: ['pec', 'ut', 'lev'], tests: ['소흉근 길이 검사(누워서 어깨 끝-바닥 거리)', '견갑골 위치 평가', '어깨 굴곡 가동범위'], ex: ['대흉근·소흉근 이완', '중·하부 승모근 강화(Y·T 레이즈)', '전거근 활성화(월 슬라이드)'], avoid: ['어깨가 말린 채 하는 고중량 벤치프레스·푸시업'], fig: { type: 'side', p: { sh: 1, thor: .4 }, hl: { pec: 'over', ut: 'over', lt: 'weak', sa: 'weak' } } },
  kyph: { t: '흉추 후만 증가 경향', easy: '등 윗부분이 둥글게 굽어 있어요.', daily: '등 뻐근함, 목·어깨 부담 증가, 키가 작아 보임', tip: '의자 등받이에 등을 붙이고 앉기, 폼롤러 위에서 등 펴기', goal: '등 상부를 세우는 정렬', weak: ['thx', 'mt', 'lt'], over: ['pec', 'ra'], tests: ['흉추 신전·회전 가동성 검사', '벽 서기 검사(뒤통수-벽 거리)'], ex: ['폼롤러 흉추 신전', '흉추 회전 운동', '등 상부 강화(로우 계열)'], avoid: ['등이 굽은 채 무게 들기'], fig: { type: 'side', p: { thor: 1, head: .4 }, hl: { thx: 'weak', lt: 'weak', pec: 'over', abs: 'over' } } },
  lordUp: { t: '요추 전만 증가 경향', easy: '허리 곡선이 깊어 허리가 앞으로 많이 휘어 있어요.', daily: '오래 서 있으면 허리 아래쪽이 뻐근함', tip: '배꼽을 살짝 당기고 엉덩이에 가볍게 힘 주고 서기', goal: '허리 곡선을 중립으로', weak: ['core', 'gmax'], over: ['es', 'hf'], tests: ['토마스 검사(고관절 굴곡근 길이)', '복부 조절 검사(누워서 허리 압박 유지)'], ex: ['고관절 굴곡근 이완', '데드버그·플랭크로 코어 조절', '힙 브릿지로 둔근 강화'], avoid: ['허리를 과하게 꺾는 동작'], fig: { type: 'side', p: { lum: 1, pelvis: 8 }, hl: { es: 'over', hf: 'over', abs: 'weak', glute: 'weak' } } },
  lordDn: { t: '요추 전만 감소 경향 (편평 허리)', easy: '허리 곡선이 줄어 허리가 일자에 가까워요.', daily: '오래 앉아 있으면 허리가 쉽게 피곤, 충격 흡수가 줄어듦', tip: '앉을 때 허리 뒤에 작은 쿠션 대기', goal: '허리의 자연스러운 곡선 회복', weak: ['es', 'hf'], over: ['ham', 'ra'], tests: ['햄스트링 길이 검사(SLR)', '요추 신전 가동성'], ex: ['햄스트링 이완', '버드독·요추 중립 유지 운동', '고관절 굴곡근 활성화'], avoid: ['허리가 둥글게 말린 채 하는 굽힘 동작'], fig: { type: 'side', p: { lum: -1, pelvis: -6 }, hl: { ham: 'over', abs: 'over', es: 'weak', hf: 'weak' } } },
  apt: { t: '골반 전방경사 경향', easy: '골반이 앞으로 기울어 엉덩이는 뒤로 빠지고 아랫배는 앞으로 나와 보여요.', daily: '허리 통증, 아랫배가 나와 보임, 엉덩이 근육이 잘 안 쓰임', tip: '엉덩이에 살짝 힘 주고 서기, 런지 자세로 고관절 앞 스트레칭', goal: '골반 중립 정렬', weak: ['gmax', 'core', 'ham'], over: ['hf', 'es', 'tfl'], tests: ['토마스 검사', '브릿지 시 둔근·햄스트링 사용 비율 관찰'], ex: ['고관절 굴곡근 이완', '힙 브릿지로 대둔근 강화', '데드버그로 골반 조절'], avoid: ['허리를 과하게 꺾는 스쿼트·데드리프트 마무리'], fig: { type: 'side', p: { pelvis: 14, lum: .8 }, hl: { hf: 'over', es: 'over', glute: 'weak', abs: 'weak', ham: 'weak' } } },
  ppt: { t: '골반 후방경사 경향', easy: '골반이 뒤로 말려 엉덩이가 납작해 보이고 허리가 일자에 가까워요.', daily: '허리 디스크 부담, 엉덩이 근육 약화', tip: '앉을 때 엉덩이를 의자 깊숙이 넣고 허리 세우기', goal: '골반 중립 정렬', weak: ['hf', 'es'], over: ['ham', 'gmax', 'ra'], tests: ['햄스트링 길이 검사(SLR)', '고관절 굴곡 가동범위'], ex: ['햄스트링 이완', '고관절 굴곡근 강화', '골반 중립 유지 연습'], avoid: ['허리가 말리는 깊은 스쿼트(버트 윙크) 고중량'], fig: { type: 'side', p: { pelvis: -12, lum: -.8 }, hl: { ham: 'over', glute: 'over', abs: 'over', hf: 'weak', es: 'weak' } } },
  shAsym: { t: '어깨 높이 비대칭', easy: '한쪽 어깨가 반대쪽보다 낮아요.', daily: '한쪽 목·어깨만 뭉침, 가방이 한쪽으로 자꾸 흘러내림', tip: '가방을 양쪽으로 번갈아 메기, 낮은 쪽 등 근육 운동 먼저', goal: '좌우 어깨 높이 맞추기', weak: ['lt', 'sa'], over: ['ut', 'lev'], tests: ['견갑골 위치·움직임 좌우 비교', '아담스 전방 굴곡 검사(척추측만 선별)'], ex: ['좌우 견갑골 조절 운동', '한쪽 운동은 약한 쪽부터 같은 횟수로'], avoid: ['한쪽 어깨로만 가방 메기'], fig: { type: 'front', p: { sh: 1 }, hl: { ut: ['over', 'hi'], lt: ['weak', 'lo'] } } },
  pelAsym: { t: '골반 높이 비대칭', easy: '골반 한쪽이 반대쪽보다 낮아요.', daily: '한쪽 허리·엉덩이 통증, 다리 길이가 달라 보임', tip: '짝다리·다리 꼬기 줄이기', goal: '좌우 골반 높이 맞추기', weak: ['gmed'], over: ['ql', 'tfl'], tests: ['트렌델렌버그 검사', '다리 길이 측정', '한발서기 좌우 비교'], ex: ['중둔근 강화(사이드 플랭크·클램쉘)', '요방형근 이완'], avoid: ['짝다리로 서기', '다리 꼬기'], fig: { type: 'front', p: { pel: 1 }, hl: { ql: ['over', 'hi'], gmed: ['weak', 'lo'] } } },
  shift: { t: '몸통 좌우 편위 (체중 쏠림)', easy: '몸이 한쪽으로 쏠려 서 있어요. 한 다리에 체중을 더 싣는 습관이 있을 수 있어요.', daily: '한쪽 무릎·발목·허리에 부담이 몰림', tip: '서 있을 때 양발에 체중을 똑같이 싣는 연습', goal: '양발에 체중을 고르게', weak: ['gmed', 'core'], over: ['ql'], tests: ['양발 체중 분포 확인', '한발서기 균형 검사'], ex: ['좌우 균등 체중 훈련', '한 다리 운동(스플릿 스쿼트)'], avoid: ['한쪽 다리에 기대어 서기'], fig: { type: 'front', p: { shift: 1 }, hl: { ql: ['over', 'hi'], gmed: ['weak', 'lo'] } } },
  headTilt: { t: '머리 좌우 기울어짐', easy: '머리가 한쪽으로 살짝 기울어 있어요.', daily: '한쪽 목 결림, 두통, 턱 불편', tip: '모니터·TV를 정면에 두기', goal: '머리를 몸 가운데로', weak: ['dnf'], over: ['scm', 'ut', 'scal'], tests: ['경추 측굴·회전 가동범위 좌우 비교'], ex: ['기운 반대쪽 목 옆 이완', '턱 당기기'], avoid: ['한쪽으로 고개 기울인 채 휴대폰 보기'], fig: { type: 'front', p: { head: 1 }, hl: { ut: ['over', 'lo'], scm: ['over', 'lo'] } } },
  valg: { t: '무릎 외반 경향 (무릎이 안쪽으로)', easy: '서 있을 때 무릎이 안쪽으로 모이는 경향이 있어요.', daily: '무릎 안쪽·앞쪽 통증, 스쿼트·점프 착지 때 부상 위험', tip: '스쿼트할 때 무릎이 두 번째 발가락 방향을 향하게', goal: '무릎이 발끝 방향을 향하게', weak: ['gmed', 'gmax'], over: ['tfl', 'add'], tests: ['한발 스쿼트 시 무릎 움직임', '오버헤드 스쿼트', '고관절 회전 가동범위'], ex: ['밴드 사이드 워크·클램쉘로 중둔근 강화', '스쿼트 시 무릎-발끝 정렬 연습'], avoid: ['무릎이 안으로 모이는 점프 착지·스쿼트'], fig: { type: 'front', p: { valg: 1 }, hl: { gmed: ['weak', 'both'], add: ['over', 'both'], tfl: ['over', 'both'] } } },
  var: { t: '무릎 내반 경향 (무릎 사이가 벌어짐)', easy: '무릎 사이가 벌어지는 경향이 있어요 (O다리 경향).', daily: '무릎 안쪽 연골에 체중이 더 실림', tip: '볼을 무릎 사이에 끼우고 브릿지', goal: '다리 정렬 균형', weak: ['add', 'mham'], over: ['tfl', 'bf'], tests: ['고관절 회전 가동범위', '경골 회전 정렬 확인'], ex: ['내전근 강화(볼 끼우고 브릿지)', '대퇴근막장근 이완'], avoid: ['통증이 있는 고충격 운동'], fig: { type: 'front', p: { valg: -1 }, hl: { add: ['weak', 'both'], tfl: ['over', 'both'] } } },
  hyper: { t: '무릎 과신전 경향', easy: '서 있을 때 무릎이 뒤로 꺾이듯 잠겨 있어요.', daily: '무릎 뒤 당김, 허리가 더 휘는 자세로 이어지기 쉬움', tip: '무릎을 아주 살짝 풀고 서는 습관', goal: '무릎을 잠그지 않고 서기', weak: ['ham', 'gmax', 'popl'], over: ['quad', 'gast'], tests: ['무릎 과신전 각도(누운 자세)', '선 자세 무릎 잠금 습관 관찰'], ex: ['무릎 살짝 풀고 서기 연습', '햄스트링 강화'], avoid: ['무릎을 잠그고 서기', '레그프레스 끝에서 무릎 잠그기'], fig: { type: 'side', p: { knee: 1 }, hl: { ham: 'weak', glute: 'weak', quad: 'over', calf: 'over' } } },
  flex: { t: '선 자세 무릎 굽힘 경향', easy: '서 있을 때 무릎이 살짝 굽어 있어요.', daily: '허벅지 앞이 쉽게 지침, 무릎 앞 부담', tip: '종아리·허벅지 뒤 스트레칭', goal: '무릎을 편 정렬', weak: ['quad', 'gmax'], over: ['ham', 'gast'], tests: ['무릎 신전 가동범위', '햄스트링 길이 검사'], ex: ['햄스트링·종아리 이완', '대퇴사두근 강화'], avoid: ['무릎이 굽은 채 오래 서기'], fig: { type: 'side', p: { knee: -1 }, hl: { quad: 'weak', glute: 'weak', ham: 'over', calf: 'over' } } },
  fwd: { t: '체중 중심 앞쪽 치우침', easy: '몸 전체가 앞으로 쏠려 발 앞쪽에 체중이 실려 있어요.', daily: '종아리·허리 피로, 균형이 쉽게 흔들림', tip: '뒤꿈치에도 체중을 나눠 싣고 서기', goal: '귀-어깨-골반을 발목 위에', weak: ['core', 'gmax'], over: ['es', 'gast'], tests: ['선 자세 균형 검사', '발목 배측굴곡 가동성'], ex: ['벽 서기로 정렬 감각 익히기', '코어·둔근 강화'], avoid: ['앞으로 쏠린 채 하는 고중량 운동'], fig: { type: 'side', p: { lean: 1 }, hl: { es: 'over', calf: 'over', abs: 'weak', glute: 'weak' } } },
  sway: { t: '골반 앞 밀림 (Sway-back 경향)', easy: '골반이 앞으로 밀리고 상체는 뒤로 기댄 자세예요.', daily: '허리 아래 통증, 아랫배가 나와 보임', tip: '골반을 발목 위로 되돌려 똑바로 서는 연습', goal: '골반을 발목 위로 되돌리기', weak: ['eo', 'hf'], over: ['ham', 'ra'], tests: ['선 자세 골반 위치 관찰', '고관절 신전 가동성'], ex: ['골반 중립 서기 연습', '복사근·고관절 굴곡근 강화'], avoid: ['골반을 내밀고 기대어 서기'], fig: { type: 'side', p: { sway: 1, thor: .5 }, hl: { ham: 'over', abs: 'weak', hf: 'weak' } } },
  heelIn: { t: '뒤꿈치 외반 경향 (안쪽으로 무너짐)', easy: '뒤에서 보면 뒤꿈치가 안쪽으로 무너져 발 아치가 낮아지는 경향이에요.', daily: '발바닥 통증, 무릎 안쪽 부담, 신발 안쪽이 먼저 닳음', tip: '발가락을 펴고 아치를 세우는 숏풋 연습', goal: '뒤꿈치를 종아리 선에 맞추기', weak: ['tibp', 'foot'], over: ['pero', 'gast'], tests: ['주상골 하강 검사(Navicular Drop)', '한발 뒤꿈치 들기'], ex: ['숏풋(발 아치 세우기)', '발목 정렬 유지한 카프 레이즈'], avoid: ['쿠션 없는 신발로 오래 걷기'], fig: { type: 'foot', p: { heel: 1 }, hl: { tibp: 'weak', pero: 'over' } } },
  heelOut: { t: '뒤꿈치 내반 경향 (바깥으로 기욺)', easy: '뒤에서 보면 뒤꿈치가 바깥으로 기울어 있어요.', daily: '발목을 잘 삐끗함, 신발 바깥쪽이 먼저 닳음', tip: '한 발로 30초 서기 균형 연습', goal: '뒤꿈치를 종아리 선에 맞추기', weak: ['pero'], over: ['tibp', 'gast'], tests: ['발목 안정성 검사', '한발서기 균형'], ex: ['밴드 발목 바깥 밀기(비골근)', '한발서기 균형 훈련'], avoid: ['울퉁불퉁한 곳에서 고충격 운동'], fig: { type: 'foot', p: { heel: -1 }, hl: { pero: 'weak', tibp: 'over' } } },
  spine: { t: '머리·척추 좌우 편위', easy: '뒤에서 보면 몸통이 한쪽으로 기울어 있어요.', daily: '한쪽 허리·옆구리 뭉침', tip: '기운 반대쪽 옆구리 스트레칭', goal: '머리와 몸통을 골반 위 가운데로', weak: ['gmed', 'core'], over: ['ql', 'es'], tests: ['아담스 전방 굴곡 검사(척추측만 선별)', '체간 측굴 가동범위 좌우 비교'], ex: ['좌우 균형 코어 운동(사이드 플랭크)', '기운 쪽 옆구리 이완'], avoid: ['한쪽으로만 무게 들기'], fig: { type: 'back', p: { shift: 1 }, hl: { ql: ['over', 'hi'], gmed: ['weak', 'lo'] } } },
  dysk: { t: 'Scapular Dyskinesis 의심 (견갑골 움직임 이상)', easy: '양쪽 날개뼈(견갑골)의 높이나 모양이 달라 보여요.', daily: '팔을 올릴 때 어깨 걸림, 어깨 피로', tip: '벽에 팔을 대고 위아래로 미끄러뜨리는 월 슬라이드', goal: '견갑골 안정·조절', weak: ['sa', 'lt'], over: ['ut', 'pmin', 'lev'], tests: ['견갑골 보조 검사(SAT)', '견갑골 재위치 검사(SRT)', '팔 올리기 시 견갑골 움직임 관찰'], ex: ['전거근 활성화(월 슬라이드·푸시업 플러스)', '하부 승모근 강화'], avoid: ['견갑골 조절 없이 하는 머리 위 고중량'], fig: { type: 'back', p: { dysk: 1 }, hl: { sa: ['weak', 'both'], lt: ['weak', 'both'], ut: ['over', 'both'] } } },
  wing: { t: '견갑골 내측연 돌출', easy: '날개뼈 안쪽 가장자리가 들떠 보여요.', daily: '푸시업·플랭크 때 어깨가 불안정', tip: '벽 푸시업 마지막에 등을 한 번 더 밀어 주기', goal: '견갑골을 갈비뼈에 붙이기', weak: ['sa', 'lt', 'mt', 'rhom'], over: ['pmin'], tests: ['벽 푸시업 시 견갑골 관찰', '전거근 도수근력 검사'], ex: ['푸시업 플러스', '월 슬라이드', '소흉근 이완'], avoid: ['견갑골이 들린 채 하는 푸시업·플랭크'], fig: { type: 'back', p: { wing: 1 }, hl: { sa: ['weak', 'both'], lt: ['weak', 'both'] } } },
  footAsym: { t: '발 좌우 비대칭', easy: '양발 모양(아치 높이·발끝 각도)이 서로 달라요.', daily: '한쪽 발·무릎에 부담이 몰림', tip: '신발 밑창 닳은 모양 확인, 숏풋 연습', goal: '양발 아치·각도 균형', weak: ['foot', 'tibp'], over: [], tests: ['주상골 하강 검사', '발 각도(발끝 벌어짐) 비교', '아치 높이 비교'], ex: ['숏풋', '한발서기 균형 훈련'], avoid: ['한쪽만 닳은 신발 계속 신기'], fig: { type: 'foot', p: { heel: .6 }, hl: { tibp: 'weak' } } },
  scolio: { t: '등 좌우 높이 차이 (척추측만 선별 소견)', easy: '허리를 숙였을 때 등 한쪽이 더 솟아 있어요. 척추가 옆으로 휘었는지 확인이 필요해요.', daily: '차이가 커지면 어깨·골반 높이 차이로 이어질 수 있음', tip: '정형외과에서 척추 X-ray로 정확히 확인하기', goal: '전문 검사로 확인', weak: [], over: [], tests: ['정형외과 척추 전장 X-ray 확인 권장', '아담스 전방 굴곡 검사 재확인'], ex: ['진단 전까지 통증 없는 범위의 좌우 균형 운동'], avoid: ['통증을 참고 하는 비대칭 고중량'], fig: { type: 'back', p: { shift: .6 }, hl: {} } }
};
export const MUS = {
  dnf: 'Deep Neck Flexors(심부 경부 굴곡근)', lt: 'Lower Trapezius(하부 승모근)', mt: 'Middle Trapezius(중부 승모근)', ut: 'Upper Trapezius(상부 승모근)', lev: 'Levator Scapulae(견갑거근)',
  scm: 'Sternocleidomastoid(흉쇄유돌근)', subocc: 'Suboccipitals(후두하근)', scal: 'Scalenes(사각근)', sa: 'Serratus Anterior(전거근)', pec: 'Pectoralis Major/Minor(대흉근/소흉근)', pmin: 'Pectoralis Minor(소흉근)', rhom: 'Rhomboids(능형근)',
  thx: 'Thoracic Extensors(흉추 신전근)', ra: 'Rectus Abdominis(복직근)', eo: 'External Obliques(외복사근)', core: 'Deep Core Muscles(심부 코어 근육)', es: 'Erector Spinae(척추기립근)', ql: 'Quadratus Lumborum(요방형근)',
  hf: 'Hip Flexors(고관절 굴곡근)', gmax: 'Gluteus Maximus(대둔근)', gmed: 'Gluteus Medius(중둔근)', tfl: 'Tensor Fasciae Latae(대퇴근막장근)', add: 'Adductors(내전근)', ham: 'Hamstrings(햄스트링)', mham: 'Medial Hamstrings(내측 햄스트링)', bf: 'Biceps Femoris(대퇴이두근)',
  quad: 'Quadriceps(대퇴사두근)', popl: 'Popliteus(슬와근)', gast: 'Gastrocnemius(비복근)', tibp: 'Tibialis Posterior(후경골근)', pero: 'Peroneals(비골근)', foot: 'Intrinsic Foot Muscles(발 내재근)'
};

/* ---------- 평가 항목 ----------
   ai: 사진 관절점으로 판정 (근거 = 어떤 점이 어디에 있는지). manual: 사진 관절점으로는 볼 수 없어 트레이너가 체크.
   opts: 판정 선택지. pat = 편위일 때 연결되는 패턴 */
const O = (ok, devs, hard = '판단 어려움') => [{ v: 'ok', t: '정상' }, ...devs.map(([v, t, pat]) => ({ v, t, pat })), { v: 'hard', t: hard }];
export const FIND = [
  // 정면
  { k: 'fHead', view: 'front', name: '머리 기울어짐·좌우 비대칭', src: 'ai', opts: O(1, [['dev', '머리 기울어짐', 'headTilt']]), look: '양쪽 귀 점을 이은 선이 수평인지' },
  { k: 'fSh', view: 'front', name: '어깨 높이 차이', src: 'ai', opts: O(1, [['dev', '어깨 높이 차이', 'shAsym']]), look: '양쪽 어깨 점의 높이' },
  { k: 'fClav', view: 'front', name: '쇄골·견갑골 높이 차이', src: 'manual', opts: O(1, [['dev', '높이 차이 있음', 'shAsym']]), look: '쇄골 끝 높이, 어깨 윤곽 좌우 비교' },
  { k: 'fPel', view: 'front', name: '골반 좌우 높이 차이', src: 'ai', opts: O(1, [['dev', '골반 높이 차이', 'pelAsym']]), look: '양쪽 골반(고관절) 점의 높이' },
  { k: 'fShift', view: 'front', name: '몸통 좌우 편위', src: 'ai', opts: O(1, [['dev', '체중 쏠림', 'shift']]), look: '어깨 가운데가 두 발 가운데 위에 있는지' },
  { k: 'fKneeA', view: 'front', name: '무릎 정렬 ◀', src: 'ai', opts: O(1, [['dev', '외반 경향(안쪽)', 'valg'], ['dev2', '내반 경향(바깥)', 'var']]), look: '엉덩이-무릎-발목 점이 일직선인지 (사진 ◀ 쪽 다리)' },
  { k: 'fKneeB', view: 'front', name: '무릎 정렬 ▶', src: 'ai', opts: O(1, [['dev', '외반 경향(안쪽)', 'valg'], ['dev2', '내반 경향(바깥)', 'var']]), look: '엉덩이-무릎-발목 점이 일직선인지 (사진 ▶ 쪽 다리)' },
  { k: 'fFoot', view: 'front', name: '발 좌우 비대칭', src: 'manual', opts: O(1, [['dev', '비대칭 있음', 'footAsym']]), look: '발끝 벌어진 각도, 아치 높이 좌우 비교' },
  // 측면
  { k: 'sFhp', view: 'side', name: 'Forward Head Posture (거북목)', src: 'ai', opts: O(1, [['dev', '거북목 경향', 'fhp']]), look: '귀 점이 어깨 점 수직선보다 앞에 있는지' },
  { k: 'sRsh', view: 'side', name: 'Rounded Shoulder (라운드 숄더)', src: 'manual', opts: O(1, [['dev', '라운드 숄더 경향', 'rsh']]), look: '어깨 끝(견봉)이 귀 수직선보다 앞에 있는지, 손등이 앞을 향하는지' },
  { k: 'sKyph', view: 'side', name: '흉추 후만 경향', src: 'manual', opts: O(1, [['dev', '후만 증가 경향', 'kyph']]), look: '등 상부가 둥글게 굽었는지' },
  { k: 'sLord', view: 'side', name: '요추 전만 경향', src: 'manual', opts: O(1, [['dev', '전만 증가 경향', 'lordUp'], ['dev2', '전만 감소 경향', 'lordDn']]), look: '허리 곡선이 깊은지 / 편평한지' },
  { k: 'sPelv', view: 'side', name: '골반 전방·후방경사 경향', src: 'manual', opts: O(1, [['dev', '전방경사 경향', 'apt'], ['dev2', '후방경사 경향', 'ppt']]), look: '골반 앞뼈(ASIS)와 뒤뼈(PSIS) 높이 차이 (촉진 권장)' },
  { k: 'sKnee', view: 'side', name: '무릎 과신전 경향', src: 'ai', opts: O(1, [['dev', '과신전 경향', 'hyper'], ['dev2', '굽힘 경향', 'flex']]), look: '무릎 점이 엉덩이-발목 선보다 뒤/앞에 있는지' },
  { k: 'sPlumb', view: 'side', name: '발목 및 체중 중심 정렬', src: 'ai', opts: O(1, [['dev', '체중 앞쪽 치우침', 'fwd'], ['dev2', '골반 앞 밀림', 'sway']]), look: '귀·골반 점이 발목 수직선 위에 있는지' },
  // 후면
  { k: 'bSpine', view: 'back', name: '머리 및 척추 좌우 편위', src: 'ai', opts: O(1, [['dev', '좌우 편위', 'spine']]), look: '골반 가운데에서 어깨 가운데·머리로 이어지는 선이 수직인지' },
  { k: 'bSh', view: 'back', name: '양쪽 어깨 높이 차이', src: 'ai', opts: O(1, [['dev', '어깨 높이 차이', 'shAsym']]), look: '뒤에서 본 양쪽 어깨 점의 높이' },
  { k: 'bDysk', view: 'back', name: 'Scapular Dyskinesis 의심 소견', src: 'manual', opts: O(1, [['dev', '의심 소견 있음', 'dysk']]), look: '양쪽 견갑골 높이·회전·간격 차이 (팔 올리기 동작에서 확인 권장)' },
  { k: 'bWing', view: 'back', name: '견갑골 내측연 돌출', src: 'manual', opts: O(1, [['dev', '돌출 있음', 'wing']]), look: '견갑골 안쪽 가장자리가 들려 보이는지' },
  { k: 'bPel', view: 'back', name: '골반 좌우 비대칭', src: 'ai', opts: O(1, [['dev', '골반 높이 차이', 'pelAsym']]), look: '뒤에서 본 양쪽 골반 점의 높이' },
  { k: 'bKneeA', view: 'back', name: '무릎 정렬(뒤) ◀', src: 'ai', opts: O(1, [['dev', '외반 경향(안쪽)', 'valg'], ['dev2', '내반 경향(바깥)', 'var']]), look: '뒤에서 엉덩이-무릎-발목 점이 일직선인지' },
  { k: 'bKneeB', view: 'back', name: '무릎 정렬(뒤) ▶', src: 'ai', opts: O(1, [['dev', '외반 경향(안쪽)', 'valg'], ['dev2', '내반 경향(바깥)', 'var']]), look: '뒤에서 엉덩이-무릎-발목 점이 일직선인지' },
  { k: 'bHeelA', view: 'back', name: '발뒤꿈치·아킬레스건 정렬 ◀', src: 'ai', opts: O(1, [['dev', '외반 경향(안쪽으로)', 'heelIn'], ['dev2', '내반 경향(바깥으로)', 'heelOut']]), look: '종아리 선과 뒤꿈치 선이 일직선인지. AI 뒤꿈치 점은 오차가 커서 큰 차이만 표시' },
  { k: 'bHeelB', view: 'back', name: '발뒤꿈치·아킬레스건 정렬 ▶', src: 'ai', opts: O(1, [['dev', '외반 경향(안쪽으로)', 'heelIn'], ['dev2', '내반 경향(바깥으로)', 'heelOut']]), look: '종아리 선과 뒤꿈치 선이 일직선인지. AI 뒤꿈치 점은 오차가 커서 큰 차이만 표시' },
  { k: 'bAdams', view: 'bend', name: '등굽힘 검사 (좌우 등 높이)', src: 'ai', opts: O(1, [['dev', '한쪽 등 솟음', 'scolio']]), look: '허리 숙였을 때 등 양쪽 가장 높은 점의 높이', optional: true }
];
const PRIO = { sFhp: 10, sPelv: 9, sRsh: 9, fKneeA: 8, fKneeB: 8, bKneeA: 7, bKneeB: 7, fPel: 8, bPel: 8, fSh: 7, bSh: 7, bAdams: 10, sKyph: 7, sLord: 6, sKnee: 6, sPlumb: 6, bSpine: 6, fShift: 5, fHead: 5, bDysk: 6, bWing: 6, bHeelA: 4, bHeelB: 4, fClav: 4, fFoot: 3 };

// 관절점 판정 (사진 기준 방향 포함 근거 문장)
function aiJudge(f, r, view, chk) {
  const hasChk = keys => keys.some(k => chk.includes(k));
  const pick = (key, devV = 'dev') => ({ c: clsOf(key, r[key]?.v), dv: devV });
  const knee = (S) => { // S: 회원 L/R. 사진 ◀(A) / ▶(B) 다리 선택
    const isA = view === 'front' ? S === 'R' : S === 'L';
    return isA;
  };
  let o;
  switch (f.k) {
    case 'fHead': { const c = clsOf('head', r.head.v); o = { c, ev: c === 'ok' ? '양쪽 귀 점이 거의 같은 높이' : `머리가 ${LR(r.head.dir)} 쪽으로 기울어 귀 높이가 다름`, pts: ['earL', 'earR'], ref: r.head.v, dir: r.head.dir }; break; }
    case 'fSh': case 'bSh': { const key = f.k === 'fSh' ? 'shoulder' : 'scapB', c = clsOf(key, r[key].v); o = { c, ev: c === 'ok' ? '양쪽 어깨 점이 거의 같은 높이' : `사진 ${LR(r[key].dir)} 쪽 어깨 점이 더 낮음`, pts: ['shL', 'shR'], ref: r[key].v, cm: r[key].cm, dir: r[key].dir }; break; }
    case 'fPel': case 'bPel': { const key = f.k === 'fPel' ? 'pelvis' : 'pelvisB', c = clsOf(key, r[key].v); o = { c, ev: c === 'ok' ? '양쪽 골반 점이 거의 같은 높이' : `사진 ${LR(r[key].dir)} 쪽 골반 점이 더 낮음`, pts: ['hipL', 'hipR'], ref: r[key].v, cm: r[key].cm, dir: r[key].dir }; break; }
    case 'fShift': { const c = clsOf('shift', r.shift.v); o = { c, ev: c === 'ok' ? '어깨 가운데가 두 발 가운데 위에 있음' : `어깨 가운데가 두 발 가운데보다 ${LR(r.shift.dir)} 쪽으로 치우침`, pts: ['shL', 'shR', 'ankL', 'ankR'], ref: r.shift.v, dir: r.shift.dir }; break; }
    case 'fKneeA': case 'fKneeB': case 'bKneeA': case 'bKneeB': {
      const front = f.k[0] === 'f', wantA = f.k.endsWith('A');
      const S = ['L', 'R'].find(s => knee(s) === wantA), key = (front ? 'knee' : 'bknee') + S, x = r[key], c = clsOf(key, x.v);
      const val = x.pat === 'kneeValgus';
      o = { c, dv: val ? 'dev' : 'dev2', ev: c === 'ok' ? '엉덩이·무릎·발목 점이 거의 일직선' : `무릎 점이 엉덩이-발목 선보다 ${val ? '몸 안쪽' : '몸 바깥쪽'}에 있음`, pts: ['hip' + S, 'knee' + S, 'ank' + S], ref: x.v }; break;
    }
    case 'sFhp': { const c = clsOf('fhead', r.fhead.v); o = { c, ev: c === 'ok' ? '귀 점이 어깨 점 수직선 가까이에 있음' : '귀 점이 어깨 점 수직선보다 앞에 있음', pts: ['ear', 'sh'], ref: r.fhead.v, cm: r.fhead.cm }; break; }
    case 'sKnee': { const v = r.kflex.v, c = clsOf('kflex', v); o = { c, dv: v < 0 ? 'dev' : 'dev2', ev: c === 'ok' ? '무릎 점이 엉덩이-발목 선 위에 있음' : v < 0 ? '무릎 점이 엉덩이-발목 선보다 뒤에 있음 (뒤로 젖혀짐)' : '무릎 점이 엉덩이-발목 선보다 앞에 있음 (굽힘)', pts: ['hip', 'knee', 'ank'], ref: v }; break; }
    case 'sPlumb': {
      const cp = clsOf('plumb', r.plumb.v), cf = clsOf('pfwd', r.pfwd.v);
      const sway = cf !== 'ok' && r.pfwd.v > 0 && Math.abs(r.pfwd.v) / 14 >= Math.abs(r.plumb.v) / 8;
      const c = cp === 'dev' || cf === 'dev' ? 'dev' : cp === 'ok' && cf === 'ok' ? 'ok' : 'hard';
      o = { c, dv: sway ? 'dev2' : 'dev', ev: c === 'ok' ? '귀·골반 점이 발목 수직선 가까이에 있음' : sway ? '골반 점이 발목 수직선보다 앞으로 밀려 있음' : r.plumb.v > 0 ? '귀 점이 발목 수직선보다 앞에 있음 (몸 전체가 앞으로 기욺)' : '귀 점이 발목 수직선보다 뒤에 있음', pts: ['ear', 'hip', 'ank'], ref: r.plumb.v };
      if (c === 'dev' && !sway && r.plumb.v < 0) o.c = 'hard'; // 뒤로 기운 경우는 연결 패턴이 없어 판단 보류
      break;
    }
    case 'bSpine': { const c = clsOf('leanB', r.leanB.v); o = { c, ev: c === 'ok' ? '골반 가운데-어깨 가운데 선이 수직에 가까움' : `몸통 선이 ${LR(r.leanB.dir)} 쪽으로 기욺`, pts: ['shL', 'shR', 'hipL', 'hipR'], ref: r.leanB.v, dir: r.leanB.dir }; break; }
    case 'bHeelA': case 'bHeelB': {
      const S = f.k.endsWith('A') ? 'L' : 'R', key = 'heel' + S, x = r[key], c = clsOf(key, x.v);
      o = { c, dv: x.pat === 'heelIn' ? 'dev' : 'dev2', ev: c === 'ok' ? '뒤꿈치 점이 종아리 선과 거의 일직선' : `뒤꿈치 점이 종아리 선보다 ${x.pat === 'heelIn' ? '몸 바깥쪽으로 (안쪽으로 무너짐)' : '몸 안쪽으로'} 꺾임`, pts: ['knee' + S, 'ank' + S, 'heel' + S], ref: x.v }; break;
    }
    case 'bAdams': { if (!r.adams) return null; const c = clsOf('adams', r.adams.v); o = { c, ev: c === 'ok' ? '등 양쪽 높은 점이 거의 같은 높이' : `사진 ${LR(-r.adams.dir)} 쪽 등이 더 솟아 있음`, pts: ['bL', 'bR'], ref: r.adams.v }; break; }
    default: return null;
  }
  if (o.c !== 'ok' && hasChk(o.pts)) { o.c = 'hard'; o.ev += ' · 관절점 인식이 불안정해 판단 보류'; }
  if (o.c === 'hard' && !/보류/.test(o.ev)) o.ev = (o.ev.includes('거의') ? '차이가 작음' : o.ev) + ' · 사진 오차 범위 안이라 판단 보류';
  return o;
}

// 검사 하나 평가
export function assess(test) {
  const man = test.manual || {};
  const vq = {}, raw = {};
  for (const v of Object.keys(VIEWS)) {
    const d = test.views?.[v]; if (!d) continue;
    vq[v] = quality(v, d.pts, d.w, d.h, d.ai);
    if (vq[v].ok) raw[v] = computeView(v, d.pts, d.w, d.h, test.height);
  }
  const items = [];
  for (const f of FIND) {
    if (f.optional && !test.views?.[f.view]) continue;
    const d = test.views?.[f.view];
    let it = { ...f, cls: 'na', ev: '', sel: null, by: f.src };
    if (!d) it.ev = `${VIEWS[f.view]} 사진 없음`;
    else if (!vq[f.view].ok) it.ev = '재촬영 필요: ' + vq[f.view].reasons[0];
    else if (f.src === 'ai') {
      const o = aiJudge(f, raw[f.view], f.view, d.chk || []);
      if (o) { it.cls = o.c; it.sel = o.c === 'dev' ? o.dv || 'dev' : o.c; it.ev = o.ev; it.ref = o.ref; it.cm = o.cm; it.pts = o.pts; it.dir = o.dir; }
    } else { it.cls = 'hard'; it.sel = 'hard'; it.ev = '사진 관절점으로는 볼 수 없어 트레이너 확인 필요'; it.pending = true; }
    // 트레이너가 직접 판정한 값이 있으면 우선
    if (man[f.k] && it.cls !== 'na') {
      const ai = it.src === 'ai' ? CLS[it.cls].s : null;
      it.sel = man[f.k]; it.cls = man[f.k] === 'ok' ? 'ok' : man[f.k] === 'hard' ? 'hard' : 'dev'; it.by = 'trainer'; it.pending = false;
      const opt = f.opts.find(o => o.v === man[f.k]);
      it.ev = `트레이너 확인: ${opt?.t || ''}` + (ai ? ` (AI 판정: ${ai})` : '');
    }
    const opt = f.opts.find(o => o.v === it.sel);
    it.label = it.cls === 'dev' ? opt?.t || '편위' : CLS[it.cls].s;
    it.pat = it.cls === 'dev' ? opt?.pat : null;
    items.push(it);
  }
  const counts = { ok: 0, dev: 0, hard: 0, na: 0 }; items.forEach(i => counts[i.cls]++);
  const devs = items.filter(i => i.cls === 'dev').sort((a, b) => (PRIO[b.k] || 0) - (PRIO[a.k] || 0));
  // 주요 체형 문제 (같은 패턴은 하나로)
  const seen = new Set(), top = [];
  for (const i of devs) { if (seen.has(i.pat)) continue; seen.add(i.pat); top.push(i); if (top.length >= 5) break; }
  const pats = [...new Set(devs.map(i => i.pat).filter(Boolean))];
  const weak = new Map(), over = new Map();
  for (const p of pats) { const P = PATS[p]; P.weak.forEach(m => weak.set(m, [...(weak.get(m) || []), P.t])); P.over.forEach(m => over.set(m, [...(over.get(m) || []), P.t])); }
  // 같은 근육이 약화·과활성화 양쪽에 걸리면 '추가 평가 필요'로
  const both = [...weak.keys()].filter(m => over.has(m));
  both.forEach(m => { weak.delete(m); over.delete(m); });
  const tests = [...new Set([...pats.flatMap(p => PATS[p].tests), ...items.filter(i => i.cls === 'hard' && i.src === 'ai' && !i.pending).flatMap(i => i.opts.filter(o => o.pat).flatMap(o => PATS[o.pat].tests.slice(0, 1)))])];
  const uniq = a => [...new Set(a)];
  const plan = {
    goals: uniq(top.map(i => PATS[i.pat].goal)).slice(0, 4),
    tests: tests.slice(0, 5),
    ex: uniq(top.flatMap(i => PATS[i.pat].ex)).slice(0, 6),
    avoid: uniq(top.flatMap(i => PATS[i.pat].avoid)).slice(0, 4)
  };
  const pending = items.filter(i => i.pending).length;
  return { items, counts, top, pats, weak: [...weak.keys()], over: [...over.keys()], check: both, tests, plan, vq, pending };
}
// 드로잉용: 계산 키별 판정 (사진 위 선 색)
export function drawCls(A, view) {
  const map = { fHead: ['head'], fSh: ['shoulder'], fPel: ['pelvis'], fShift: ['shift'], sFhp: ['fhead'], sKnee: ['kflex'], sPlumb: ['plumb', 'pfwd', 'trunk'], bSpine: ['leanB'], bSh: ['scapB'], bPel: ['pelvisB'], bAdams: ['adams'] };
  const out = {};
  for (const i of A.items) {
    if (i.view !== view || i.cls === 'na') continue;
    const c = i.cls;
    if (map[i.k]) map[i.k].forEach(k => out[k] = c);
    if (/^[fb]Knee[AB]$/.test(i.k) && i.pts) out[(i.k[0] === 'f' ? 'knee' : 'bknee') + i.pts[1].slice(-1)] = c;
    if (/^bHeel[AB]$/.test(i.k) && i.pts) out['heel' + i.pts[2].slice(-1)] = c;
  }
  return out;
}

/* ---------- 해부학 비교 그림 (도식) ----------
   빨강 = 과활성화 가능성, 파랑 = 약화 가능성. 사진과 같은 방향으로 그림 */
const MC = { over: '#ef5b5b', weak: '#4f8ff7' };
function sideFig(p = {}, hl = {}) {
  const q = { head: 0, sh: 0, thor: 0, lum: 0, pelvis: 0, knee: 0, lean: 0, sway: 0, ...p };
  const A = { x: 58, y: 212 }, K = { x: 58 - q.knee * 6 + q.lean * 2, y: 160 }, H = { x: 59 + q.sway * 8 + q.lean * 5, y: 112 };
  const S = { x: H.x - 5, y: 106 }, L1 = { x: H.x - 4 + q.sway * -2 + q.lean * 3, y: 80 }, C7 = { x: L1.x + q.thor * 6 + q.lean * 3 - q.sway * 4, y: 48 };
  const SH = { x: C7.x + 5 + q.sh * 7, y: 55 + q.sh * 2 }, HB = { x: C7.x + 5 + q.head * 13, y: 36 }, HD = { x: HB.x + 2, y: 25 };
  const lumC = { x: (S.x + L1.x) / 2 + 5 + q.lum * 5, y: 93 }, thC = { x: (L1.x + C7.x) / 2 - 6 - q.thor * 7, y: 64 };
  const pr = q.pelvis; // + 전방경사: 앞(ASIS)이 아래로
  const band = (id, d) => hl[id] ? `<path d="${d}" stroke="${MC[hl[id]]}" stroke-width="5.5" stroke-linecap="round" fill="none" opacity=".88"/>` : '';
  const ln = (a, b) => `M${a.x} ${a.y}L${b.x} ${b.y}`;
  return `<svg viewBox="0 0 120 230" class="afig">
  <line x1="${A.x + 2}" y1="4" x2="${A.x + 2}" y2="226" stroke="#4fd1ff66" stroke-dasharray="3 3"/>
  <g fill="none" stroke="#bfbfbf" stroke-width="3" stroke-linecap="round">
    <path d="M${S.x} ${S.y}Q${lumC.x} ${lumC.y} ${L1.x} ${L1.y}Q${thC.x} ${thC.y} ${C7.x} ${C7.y}L${HB.x - 3} ${HB.y + 2}"/>
    <ellipse cx="${(C7.x + L1.x) / 2 + 10}" cy="66" rx="13" ry="17" transform="rotate(${q.thor * 12 + q.lean * 6} ${(C7.x + L1.x) / 2 + 10} 66)" stroke-width="1.6" opacity=".7"/>
    <g transform="rotate(${pr} ${H.x} ${H.y - 4})"><path d="M${H.x - 10} ${H.y - 14}Q${H.x + 4} ${H.y - 20} ${H.x + 12} ${H.y - 10}L${H.x + 8} ${H.y + 2}Q${H.x} ${H.y + 6} ${H.x - 8} ${H.y + 2}Z" stroke-width="2"/><circle cx="${H.x + 12}" cy="${H.y - 10}" r="1.8" fill="#ffd23f" stroke="none"/></g>
    <path d="${ln(H, K)}${ln(K, A)}"/><path d="M${A.x - 8} ${A.y + 6}L${A.x + 20} ${A.y + 6}" />
    <path d="M${SH.x} ${SH.y}L${SH.x - 2 + q.sh * 2} ${SH.y + 40}L${SH.x + 2 + q.sh * 4} ${SH.y + 72}" stroke-width="2.4"/>
  </g>
  <circle cx="${HD.x}" cy="${HD.y}" r="11" fill="#3a3a3a" stroke="#bfbfbf" stroke-width="2"/><path d="M${HD.x + 10} ${HD.y - 1}l4 3-4 1" fill="#bfbfbf"/>
  <circle cx="${SH.x}" cy="${SH.y}" r="3.2" fill="#ffd23f"/>
  ${band('dnf', `M${C7.x + 7} ${C7.y - 2}L${HB.x + 5} ${HB.y + 4}`)}${band('scm', `M${HB.x - 1} ${HB.y - 2}L${SH.x + 6} ${SH.y + 3}`)}${band('ut', `M${HB.x - 7} ${HB.y + 1}Q${C7.x - 2} ${C7.y + 2} ${SH.x - 2} ${SH.y - 4}`)}
  ${band('pec', `M${SH.x + 2} ${SH.y + 3}L${SH.x + 12} ${SH.y + 12}`)}${band('sa', `M${SH.x + 1} ${SH.y + 10}L${SH.x + 6} ${SH.y + 26}`)}${band('lt', `M${thC.x + 2} ${C7.y + 10}L${thC.x + 3} ${L1.y - 4}`)}${band('thx', `M${thC.x - 1} ${C7.y + 8}Q${thC.x - 3} ${thC.y} ${L1.x - 3} ${L1.y - 2}`)}
  ${band('abs', `M${(C7.x + L1.x) / 2 + 20} ${L1.y - 6}Q${H.x + 16} ${92} ${H.x + 12} ${H.y - 10}`)}${band('es', `M${L1.x - 5} ${L1.y + 2}Q${lumC.x - 6} ${lumC.y} ${S.x - 5} ${S.y - 2}`)}
  ${band('hf', `M${L1.x + 6} ${L1.y + 8}Q${H.x + 6} ${H.y - 4} ${(H.x + K.x) / 2 + 8} ${H.y + 22}`)}${band('glute', `M${H.x - 11} ${H.y - 8}Q${H.x - 16} ${H.y + 6} ${H.x - 7} ${H.y + 16}`)}
  ${band('ham', `M${H.x - 6} ${H.y + 14}L${K.x - 5} ${K.y - 6}`)}${band('quad', `M${H.x + 6} ${H.y + 12}L${K.x + 5} ${K.y - 6}`)}${band('calf', `M${K.x - 5} ${K.y + 6}L${A.x - 4} ${A.y - 14}`)}
  </svg>`;
}
function frontFig(p = {}, hl = {}, back = false, flip = 1) {
  const q = { sh: 0, pel: 0, head: 0, shift: 0, valg: 0, dysk: 0, wing: 0, ...p };
  const tS = q.sh * 7 * flip, tP = q.pel * 6 * flip, sx = q.shift * 7 * flip; // + : 사진 오른쪽이 낮음
  const SA = { x: 42 + sx, y: 54 - tS }, SB = { x: 98 + sx, y: 54 + tS }, N = { x: 70 + sx * 1.1, y: 46 }, HD = { x: 70 + sx * 1.3 + q.head * 4 * flip, y: 26 };
  const PA = { x: 54, y: 112 - tP }, PB = { x: 86, y: 112 + tP }, KA = { x: 54 + q.valg * 8, y: 162 }, KB = { x: 86 - q.valg * 8, y: 162 }, AA = { x: 54, y: 212 }, AB = { x: 86, y: 212 };
  const hi = tS + tP + sx >= 0 ? 'A' : 'B'; // 높은 쪽 = 사진 왼쪽(A)이 높으면 A
  const side = (w, x) => w === 'both' ? ['A', 'B'] : w === 'hi' ? [hi] : w === 'lo' ? [hi === 'A' ? 'B' : 'A'] : [w || 'A', 'B'];
  const segs = {
    ut: s => s === 'A' ? `M${N.x - 4} ${N.y - 2}Q${SA.x + 10} ${SA.y - 8} ${SA.x + 2} ${SA.y - 1}` : `M${N.x + 4} ${N.y - 2}Q${SB.x - 10} ${SB.y - 8} ${SB.x - 2} ${SB.y - 1}`,
    scm: s => s === 'A' ? `M${HD.x - 8} ${HD.y + 8}L${N.x - 3} ${N.y + 8}` : `M${HD.x + 8} ${HD.y + 8}L${N.x + 3} ${N.y + 8}`,
    lt: s => s === 'A' ? `M${SA.x + 12} ${SA.y + 10}L${N.x - 2} ${86}` : `M${SB.x - 12} ${SB.y + 10}L${N.x + 2} ${86}`,
    sa: s => s === 'A' ? `M${SA.x + 3} ${SA.y + 14}L${SA.x + 6} ${SA.y + 32}` : `M${SB.x - 3} ${SB.y + 14}L${SB.x - 6} ${SB.y + 32}`,
    ql: s => s === 'A' ? `M${N.x - 8} 88L${PA.x - 2} ${PA.y - 10}` : `M${N.x + 8} 88L${PB.x + 2} ${PB.y - 10}`,
    gmed: s => s === 'A' ? `M${PA.x - 8} ${PA.y - 8}Q${PA.x - 14} ${PA.y + 2} ${PA.x - 5} ${PA.y + 10}` : `M${PB.x + 8} ${PB.y - 8}Q${PB.x + 14} ${PB.y + 2} ${PB.x + 5} ${PB.y + 10}`,
    tfl: s => s === 'A' ? `M${PA.x - 7} ${PA.y + 2}L${(PA.x + KA.x) / 2 - 7} ${PA.y + 28}` : `M${PB.x + 7} ${PB.y + 2}L${(PB.x + KB.x) / 2 + 7} ${PB.y + 28}`,
    add: s => s === 'A' ? `M${PA.x + 7} ${PA.y + 8}L${KA.x + 4} ${KA.y - 12}` : `M${PB.x - 7} ${PB.y + 8}L${KB.x - 4} ${KB.y - 12}`
  };
  let bands = '';
  for (const [m, v] of Object.entries(hl)) { const [kind, w] = Array.isArray(v) ? v : [v, 'both']; if (!segs[m]) continue; for (const s of side(w)) bands += `<path d="${segs[m](s)}" stroke="${MC[kind]}" stroke-width="5.5" stroke-linecap="round" fill="none" opacity=".88"/>`; }
  const scap = back ? ['A', 'B'].map(s => { const S = s === 'A' ? SA : SB, d = s === 'A' ? 1 : -1, dy = q.dysk * (s === 'A' ? -4 : 4) * flip, w = q.wing ? 3 : 0;
    const tri = `M${S.x + d * 6} ${S.y + 4 + dy}L${S.x + d * 22} ${S.y + 6 + dy}L${S.x + d * (18 + w)} ${S.y + 34 + dy}Z`;
    return `<path d="${tri}" fill="#555" stroke="#bfbfbf" stroke-width="1.6"/>${w ? `<path d="M${S.x + d * 22} ${S.y + 8 + dy}L${S.x + d * (18 + w)} ${S.y + 32 + dy}" stroke="#ffd23f" stroke-width="2.4"/>` : ''}`; }).join('') : '';
  return `<svg viewBox="0 0 140 230" class="afig">
  <line x1="70" y1="4" x2="70" y2="226" stroke="#4fd1ff66" stroke-dasharray="3 3"/>
  <line x1="30" y1="54" x2="110" y2="54" stroke="#ffffff33" stroke-dasharray="2 3"/><line x1="40" y1="112" x2="100" y2="112" stroke="#ffffff33" stroke-dasharray="2 3"/>
  <g fill="none" stroke="#bfbfbf" stroke-width="3" stroke-linecap="round">
    <path d="M${SA.x} ${SA.y}L${SB.x} ${SB.y}"/><path d="M${N.x} ${N.y}Q${N.x - sx * .3} 84 ${(PA.x + PB.x) / 2} ${(PA.y + PB.y) / 2 - 8}"/>
    <ellipse cx="${(SA.x + SB.x) / 2}" cy="74" rx="20" ry="22" stroke-width="1.6" opacity=".7" transform="rotate(${tS * .8} ${(SA.x + SB.x) / 2} 74)"/>
    <path d="M${PA.x - 8} ${PA.y - 10}L${PB.x + 8} ${PB.y - 10}L${PB.x + 2} ${PB.y + 6}L${PA.x - 2} ${PA.y + 6}Z" stroke-width="2"/>
    <path d="M${PA.x} ${PA.y}L${KA.x} ${KA.y}L${AA.x} ${AA.y}M${PB.x} ${PB.y}L${KB.x} ${KB.y}L${AB.x} ${AB.y}"/>
    <path d="M${SA.x} ${SA.y}L${SA.x - 6} ${SA.y + 70}M${SB.x} ${SB.y}L${SB.x + 6} ${SB.y + 70}" stroke-width="2.4"/>
    <path d="M${AA.x - 6} ${AA.y + 6}L${AA.x + 6} ${AA.y + 6}M${AB.x - 6} ${AB.y + 6}L${AB.x + 6} ${AB.y + 6}"/>
  </g>${scap}
  <g transform="rotate(${q.head * 9 * flip} ${HD.x} ${HD.y + 10})"><circle cx="${HD.x}" cy="${HD.y}" r="12" fill="#3a3a3a" stroke="#bfbfbf" stroke-width="2"/>${back ? '' : `<path d="M${HD.x - 4} ${HD.y - 2}h0.1M${HD.x + 4} ${HD.y - 2}h0.1" stroke="#bfbfbf" stroke-width="2.4" stroke-linecap="round"/>`}</g>
  ${[SA, SB, PA, PB, KA, KB].map(o => `<circle cx="${o.x}" cy="${o.y}" r="2.8" fill="#ffd23f"/>`).join('')}${bands}
  </svg>`;
}
function footFig(p = {}, hl = {}) {
  const h = (p.heel || 0) * 12; // + 외반: 뒤꿈치가 바깥으로 (뒤에서 본 그림, 몸 가운데 = 그림 가운데)
  const leg = (cx, d) => { // d = 바깥 방향 (-1 왼쪽, +1 오른쪽)
    const K = { x: cx, y: 16 }, A = { x: cx, y: 110 }, ang = h * d;
    const heel = `<g transform="rotate(${-ang} ${A.x} ${A.y})"><path d="M${A.x - 9} ${A.y}L${A.x + 9} ${A.y}L${A.x + 8} ${A.y + 26}Q${A.x} ${A.y + 32} ${A.x - 8} ${A.y + 26}Z" fill="#4a4a4a" stroke="#bfbfbf" stroke-width="2"/><line x1="${A.x}" y1="${A.y}" x2="${A.x}" y2="${A.y + 30}" stroke="#ffd23f" stroke-width="2"/></g>`;
    const b = (id, x1, x2) => hl[id] ? `<path d="M${x1} 40L${x2} 100" stroke="${MC[hl[id]]}" stroke-width="5.5" stroke-linecap="round" opacity=".88"/>` : '';
    return `<path d="M${K.x - 14} ${K.y}Q${K.x - 18} 50 ${A.x - 8} ${A.y}M${K.x + 14} ${K.y}Q${K.x + 18} 50 ${A.x + 8} ${A.y}" fill="none" stroke="#bfbfbf" stroke-width="2.4"/><line x1="${cx}" y1="10" x2="${cx}" y2="150" stroke="#4fd1ff66" stroke-dasharray="3 3"/>${heel}${b('tibp', cx - d * 10, cx - d * 6)}${b('pero', cx + d * 12, cx + d * 8)}`;
  };
  return `<svg viewBox="0 0 140 160" class="afig">${leg(38, -1)}${leg(102, 1)}</svg>`;
}
export function anatomyPair(patKey, dir = 1) {
  const P = PATS[patKey]; if (!P) return '';
  const f = P.fig, flip = dir < 0 ? -1 : 1;
  const draw = (p, hl) => f.type === 'side' ? sideFig(p, hl) : f.type === 'foot' ? footFig(p, hl) : frontFig(p, hl, f.type === 'back', flip);
  const ms = [...P.over.map(m => ['over', m]), ...P.weak.map(m => ['weak', m])];
  return `<div class="anat"><div class="anat-h"><b>${P.t}</b><span class="mute">${f.type === 'side' ? '옆모습 · 얼굴이 오른쪽' : f.type === 'foot' ? '뒤에서 본 발목' : f.type === 'back' ? '뒤에서 본 모습' : '앞에서 본 모습'}</span></div>
    <div class="anat-b"><figure>${draw({}, {})}<figcaption>정상 정렬</figcaption></figure><figure>${draw(f.p, f.hl)}<figcaption>관찰된 정렬 경향</figcaption></figure>
    <ul class="anat-m">${ms.map(([k, m]) => `<li><i style="background:${MC[k]}"></i>${MUS[m]}<span class="mute"> · ${k === 'over' ? '과활성화 가능성' : '약화 가능성'}</span></li>`).join('') || '<li class="mute">근육 소견 없음 · 전문 검사 우선</li>'}</ul></div></div>`;
}
