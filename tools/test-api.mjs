/* 상담 접수·관리자 목록·자동 파기 시험 — 진짜 DB·메일을 쓰지 않습니다. 1초 안에 끝납니다.
 *   node tools/test-api.mjs */
import { install, state } from './fake-db.mjs';
install();
console.warn = console.error = () => {};                  // 일부러 낸 오류의 기록은 감춥니다
let skew = 0; const realNow = Date.now; Date.now = () => realNow() + skew;   // 기다리는 대신 시계를 돌립니다
const pass = ms => { skew += ms; };

const inquiry = (await import('../api/inquiry.js')).default;
const admin = (await import('../api/_admin/inquiries.js')).default;
const keepalive = (await import('../api/keepalive.js')).default;
const { issueSession } = await import('../api/_lib.js');

const call = async (h, method, { body, ip = '1.1.1.1', query = {}, cookie = '' } = {}) => {
  let st = 200, js; const res = { setHeader() {}, status(c) { st = c; return this; }, json(o) { js = o; return this; } };
  await h({ method, body, query, headers: { 'x-forwarded-for': ip, cookie } }, res); return [st, js];
};
let bad = 0, n = 0, ipn = 0, ph = 0;
const check = (label, ok, got) => { n++; if (!ok) bad++; console.log(ok ? 'ok  ' : '실패', label, ok ? '' : JSON.stringify(got)); };
const newIp = () => `10.0.${ipn >> 8}.${ipn++ & 255}`, newPhone = () => '0105555' + String(ph++).padStart(4, '0');
const token = async () => (await call(inquiry, 'GET'))[1].token;
/* 접수 한 번 → [상태, 응답, 늘어난 행 수] */
const post = async (extra = {}, { ip = newIp(), wait = 4000, t } = {}) => {
  t = t ?? await token(); pass(wait);
  const before = state.rows.length;
  const r = await call(inquiry, 'POST', { ip, body: { name: '홍길동', phone: newPhone(), agree: 'on', message: '문의', _t: t, ...extra } });
  return [...r, state.rows.length - before];
};
const is = (label, r, st, saved) => check(label, r[0] === st && r[2] === saved, r);

is('정상 접수', await post(), 200, 1);
is('숨김 칸을 채운 봇', await post({ _gotcha: 'x' }), 200, 0);
is('확인표 없음', await post({ _t: undefined }), 400, 0);
is('위조 확인표', await post({}, { t: (await token()).slice(0, -2) + 'xx' }), 400, 0);
{ const r = await post({}, { wait: 1000 }); check('3초 안 — 재시도하라고 돌려보냄', r[0] === 400 && r[1].code === 'token' && !r[2], r); }
is('6시간 지난 확인표', await post({}, { wait: 7 * 3600_000 }), 400, 0);
{ const t = await token(); await post({}, { t }); is('쓴 확인표 재사용', await post({}, { t }), 200, 0); }

is('링크 1개 (https://www.)', await post({ message: '저희 매장 https://www.instagram.com/abc' }), 200, 1);
is('링크 2개', await post({ message: 'https://www.a.com www.b.com' }), 400, 0);
is('성함에 주소', await post({ name: 'www.spam.com' }), 400, 0);
is('성함이 숫자뿐', await post({ name: '12345' }), 400, 0);

is('해외 번호 +86 (13자리)', await post({ phone: '+86 138 0013 8000' }), 200, 1);
is('해외 번호 +81 (12자리)', await post({ phone: '+81 90-1234-5678' }), 200, 1);
is('+ 없는 12자리', await post({ phone: '010123456789' }), 400, 0);

{ const phone = newPhone();
  is('같은 번호 1번째', await post({ phone }), 200, 1);
  is('같은 번호·같은 내용', await post({ phone }), 200, 0);
  is('같은 번호·내용을 보탬', await post({ phone, region: '서울' }), 200, 1);
  is('같은 번호 3번째', await post({ phone, region: '부산' }), 200, 1);
  is('같은 번호 4번째는 막음', await post({ phone, region: '대구' }), 429, 0);
  pass(11 * 60_000);
  is('10분 뒤 같은 번호', await post({ phone, region: '대구' }), 200, 1); }

{ const ip = newIp();
  for (let i = 0; i < 4; i++) await post({ name: 'www.a.com' }, { ip });
  is('입력 오류는 횟수에 안 셈', await post({}, { ip }), 200, 1);
  await post({}, { ip }); await post({}, { ip });
  is('같은 IP 4번째', await post({}, { ip }), 429, 0);
  is('다른 손님은 영향 없음', await post(), 200, 1);
  for (let i = 0; i < 5; i++) { pass(100_000); await post({}, { ip }); }
  pass(110_000);
  is('막힌 뒤 계속 눌러도 10분 뒤 풀림', await post({}, { ip }), 200, 1); }

{ let ok = true; for (let i = 0; i < 60; i++) ok &&= !!(await call(inquiry, 'GET', { ip: '9.9.9.9' }))[1].token;
  check('같은 IP 에서 양식을 60번 봐도 확인표 발급', ok); }

{ pass(3600_000); state.mails.length = 0;
  for (let i = 0; i < 15; i++) await post({}, { wait: 3500 });
  const notice = state.mails.filter(m => /몰려/.test(m.subject)).length;
  check('알림 10통 + 줄였다는 안내 1통', state.mails.length === 11 && notice === 1, [state.mails.length, notice]); }

{ state.nonceCol = false; is('0011 실행 전 DB 에서도 접수', await post(), 200, 1); state.nonceCol = true; }
{ state.down = true; is('DB 가 끊기면 502', await post(), 502, 0); state.down = false; }

/* ── 관리자 목록 ── */
const cookie = 'bm_admin=' + issueSession();
check('로그인 없이 목록', (await call(admin, 'GET'))[0] === 401);
state.rows = Array.from({ length: 1230 }, (_, i) =>
  ({ id: i + 1, name: '가', phone: '010', status: i % 2 ? 'new' : 'closed', created_at: new Date(Date.now()).toISOString() }));
{ const [st, j] = await call(admin, 'GET', { cookie, query: { limit: '100' } });
  check('첫 100건 + 더 있음', st === 200 && j.rows.length === 100 && j.more === true, [st, j.rows?.length, j.more]);
  check('건수는 1,000 을 넘어도 정확', j.counts.all === 1230 && j.counts.new === 615, j.counts);
  const [, k] = await call(admin, 'GET', { cookie, query: { limit: '100', offset: '1200' } });
  check('마지막 쪽 30건 · 더 없음', k.rows.length === 30 && k.more === false, [k.rows.length, k.more]); }

/* ── 1년 지난 상담 파기 ── */
const day = 86400_000, at = d => new Date(Date.now() - d * day).toISOString();
const seed = () => { state.rows = [{ id: 1, status: 'contracted', created_at: at(400) }, { id: 2, status: 'new', created_at: at(364) }]; };
seed(); state.purgeFn = false; await call(keepalive, 'GET');
check('0012 실행 전에는 아무것도 안 지움', state.rows.length === 2);
state.purgeFn = true; await call(keepalive, 'GET');
check('1년 지난 것만 지움', state.rows.length === 1 && state.rows[0].id === 2, state.rows);

console.log(`\n${n}개 중 실패 ${bad}개`);
process.exit(bad ? 1 : 0);
