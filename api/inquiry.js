/* 복만당 — 가맹 상담 접수 (Vercel 서버리스 함수)
 * ─────────────────────────────────────────────────────────────────────────
 * 브라우저는 이 함수만 호출합니다. Supabase 키는 서버 환경변수로만 존재하고
 * 브라우저에는 절대 내려가지 않습니다.
 *
 * 필요한 환경변수 (Vercel 프로젝트 설정 → Environment Variables)
 *   SUPABASE_URL          https://xxxx.supabase.co
 *   SUPABASE_SERVICE_KEY  service_role 키  ★ 절대 클라이언트에 노출 금지
 *   SUPABASE_TABLE        기본값 inquiries. 다른 스키마면 "bokmandang.inquiries" 형태
 *
 * 의존 패키지가 없습니다 — Node 내장 fetch 만 씁니다.
 */

import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
import { notifyInquiry, notifyBurst } from './_notify.js';

const MAX = { name: 40, phone: 30, region: 80, budget: 40, message: 2000 };

/* ── 스팸 방어 ────────────────────────────────────────────────────────────
   캡차처럼 손님을 귀찮게 하는 장치 없이 여러 겹으로 막습니다.

   ① 숨김 칸(_gotcha)   사람에게 안 보이는 칸. 채워 오면 봇 — 성공한 척 버립니다.
   ② 접수 확인표(_t)    페이지를 연 사람에게만 서버가 서명해 주는 표입니다(GET /api/inquiry).
                        · 표 없이 API 로 바로 보내면 거절
                        · 표를 받고 3초 안에 보내면 돌려보냅니다. 브라우저는 새 표로 자동 재시도합니다
                          (성공한 척 버리지 않습니다 — 진짜 손님이 걸리면 접수가 사라진 걸 아무도 모릅니다)
                        · 한 번 쓴 표는 다시 못 씁니다(DB form_nonce 고유값) — 봇이 표 하나로
                          수백 건을 보내지 못하고, 한 건마다 표를 새로 받고 3초를 기다려야 합니다
   ③ 보낸 곳별 횟수      같은 곳(IP)에서 10분 3건까지. 내용 검사를 통과한 것만 셉니다.
                        확인표 발급은 세지 않습니다 — 통신사·사무실처럼 여럿이 IP 하나를 쓰면
                        양식을 보기만 해도 한도가 차서 진짜 손님이 막힙니다.
                        IP 는 저장하지 않고 이 서버 메모리에서만 잠깐 셉니다 — 개인정보처리방침
                        §2 의 '자동 수집 장치로 수집하지 않음' 과 어긋나지 않게 합니다.
                        (서버가 여러 대로 나뉘면 대수만큼 느슨해집니다. ②가 주된 방어입니다)
   ④ 내용 검사          성함·지역에 인터넷 주소가 있거나, 문의 내용에 링크가 2개 이상이면 거절.
   ⑤ 중복              같은 번호·같은 내용이 10분 안에 또 오면 저장하지 않고 성공으로 돌려줍니다.
                        내용이 다르면(빠뜨린 것을 보태 다시 보냄) 저장합니다. 같은 번호는 10분 3건까지.
   ⑥ 알림 메일 상한     사이트 전체 10분에 10통 — 넘으면 저장만 하고, 알림을 줄였다는 메일을 한 통 보냅니다.

   사이트 전체를 막는 장치는 두지 않습니다. 예전에 '10분 30건 넘으면 거절' 을 넣었더니
   누구든 가짜 30건만 보내면 진짜 손님 상담이 모두 막히는 구조였습니다. */
const BURST = { windowMs: 10 * 60_000, mailCap: 10, noticeMs: 60 * 60_000 };
const TOKEN = { minMs: 3_000, maxMs: 6 * 3600_000 };
const PER_IP = { windowMs: 10 * 60_000, posts: 3 };
const PER_PHONE = { windowMs: 10 * 60_000, posts: 3 };

/* 서명 키 — 관리자 세션과 같은 ADMIN_SECRET 에서 용도별로 갈라 씁니다(값 자체를 쓰지 않음).
   없으면 확인표 검사를 건너뜁니다(접수가 멈추는 것보다 낫습니다). */
const tokenKey = () => process.env.ADMIN_SECRET
  ? createHmac('sha256', process.env.ADMIN_SECRET).update('bm-inquiry-token-v1').digest() : null;
const sign = (key, payload) => createHmac('sha256', key).update(payload).digest('base64url').slice(0, 32);

export function issueToken() {
  const key = tokenKey(); if (!key) return '';
  const payload = `${Date.now().toString(36)}.${randomBytes(9).toString('base64url')}`;
  return `${payload}.${sign(key, payload)}`;
}

/* → { state: 'ok' | 'off' | 'missing' | 'bad' | 'early' | 'expired', nonce } */
function checkToken(tok) {
  const key = tokenKey(); if (!key) return { state: 'off' };
  if (typeof tok !== 'string' || !tok) return { state: 'missing' };
  const parts = tok.split('.');
  if (parts.length !== 3) return { state: 'bad' };
  const payload = `${parts[0]}.${parts[1]}`, want = sign(key, payload);
  if (parts[2].length !== want.length ||
      !timingSafeEqual(Buffer.from(parts[2]), Buffer.from(want))) return { state: 'bad' };
  const age = Date.now() - parseInt(parts[0], 36);
  if (!(age >= 0)) return { state: 'bad' };
  if (age < TOKEN.minMs) return { state: 'early' };
  if (age > TOKEN.maxMs) return { state: 'expired' };
  return { state: 'ok', nonce: parts[1] };
}

/* 보낸 곳별 횟수 — 메모리에서만 셉니다(저장하지 않음). 오래된 기록은 그때그때 버립니다.
   막힌 뒤의 재시도는 기록하지 않습니다 — 기록하면 다시 눌러 볼 때마다 제한이 늘어나 끝나지 않습니다. */
const seen = new Map();
function tooMany(req) {
  const ip = String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] ||
                    req.headers['x-real-ip'] || '').split(',')[0].trim();
  if (!ip) return false;
  const now = Date.now();
  const list = (seen.get(ip) || []).filter(t => now - t < PER_IP.windowMs);
  if (list.length >= PER_IP.posts) return true;
  list.push(now); seen.set(ip, list);
  if (seen.size > 5000) for (const [kk, v] of seen) if (!v.some(t => now - t < PER_IP.windowMs)) seen.delete(kk);
  return false;
}

const LINK = /https?:\/\/(?:www\.)?|www\./gi;   // 'https://www.' 는 링크 하나입니다
const URLISH = /https?:\/\/|www\.|\.(com|net|org|ru|xyz|top|info|shop|site|online|link)\b|@/i;
const SLOW = '잠시 후 다시 시도하시거나 02-565-5288 로 연락 주세요.';
let burstNoticeAt = 0;  // '알림을 줄였습니다' 메일을 마지막으로 보낸 시각
let NONCE_COL = true;   // form_nonce 칸이 아직 없으면(마이그레이션 0011 전) false 로 바뀝니다

const clean = (v, limit) =>
  typeof v === 'string' ? v.trim().slice(0, limit) : '';

const digits = s => (s || '').replace(/[^0-9]/g, '');

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');   // 접수 응답이 캐시되면 안 됩니다
  // 접수 확인표 발급 — 상담 양식을 연 브라우저가 받아 갑니다
  if (req.method === 'GET') return res.status(200).json({ token: issueToken() });
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'POST 만 허용합니다.' });
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  const TABLE = process.env.SUPABASE_TABLE || 'inquiries';
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error('환경변수 SUPABASE_URL / SUPABASE_SERVICE_KEY 가 없습니다.');
    return res.status(500).json({ error: '서버 설정이 완료되지 않았습니다.' });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});

  // ① 숨김 칸 — 봇이면 성공한 척하고 조용히 버립니다 (재시도 유발 방지)
  if (clean(body._gotcha, 100)) return res.status(200).json({ ok: true });

  // ② 접수 확인표
  const tk = checkToken(body._t);
  if (tk.state !== 'ok' && tk.state !== 'off')
    return res.status(400).json({ error: '페이지를 새로고침한 뒤 다시 보내 주세요.', code: 'token' });

  const name    = clean(body.name, MAX.name);
  const phone   = clean(body.phone, MAX.phone);
  const region  = clean(body.region, MAX.region);
  const budget  = clean(body.budget, MAX.budget);
  const message = clean(body.message, MAX.message);
  const agreed  = body.agree === true || body.agree === 'on' || body.agree === 'true';

  // 브라우저에서도 검사하지만, 서버가 최종 관문입니다
  if (name.length < 2)  return res.status(400).json({ error: '성함을 2자 이상 입력해 주세요.' });
  const d = digits(phone);
  // 국가번호(+)를 붙이면 해외 번호로 보고 국제 표준 길이까지 받습니다. main.js 의 RULES 와 같아야 합니다
  if (phone.startsWith('+') ? (d.length < 8 || d.length > 15) : (d.length < 9 || d.length > 11))
    return res.status(400).json({ error: '연락처를 숫자 9~11자리로 입력해 주세요.' });
  if (!agreed)
    return res.status(400).json({ error: '개인정보 수집 및 이용 동의가 필요합니다.' });
  // ④ 내용 검사 — 광고 스팸은 거의 늘 링크를 답니다
  if (!/\p{L}/u.test(name))
    return res.status(400).json({ error: '성함을 정확히 입력해 주세요.' });
  if (URLISH.test(name) || URLISH.test(region))
    return res.status(400).json({ error: '성함·희망 지역에는 인터넷 주소를 넣을 수 없습니다.' });
  if ((message.match(LINK) || []).length > 1)
    return res.status(400).json({ error: '문의 내용에 링크는 1개까지만 넣을 수 있습니다.' });

  // ③ 같은 곳에서 너무 잦으면 그곳만 잠시 막습니다(다른 손님은 영향 없음).
  //    검사 뒤에 둡니다 — 고쳐 쓰라고 돌려보낸 것까지 세면 바로잡은 접수가 막힙니다
  if (tooMany(req))
    return res.status(429).json({ error: '접수가 너무 잦습니다. ' + SLOW });

  const rest = `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${encodeURIComponent(TABLE)}`;
  const auth = {
    apikey: SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`
  };

  try {
    // ⑤ 같은 번호가 10분 안에 보낸 것들 — 내용까지 같으면 중복, 다르면 보탠 것으로 보고 저장합니다
    const since = new Date(Date.now() - PER_PHONE.windowMs).toISOString();
    const dupe = await fetch(
      `${rest}?select=name,region,budget,message&phone=eq.${encodeURIComponent(phone)}&created_at=gte.${since}&limit=${PER_PHONE.posts}`,
      { headers: auth }
    );
    if (dupe.ok) {
      const prev = await dupe.json(), now = { name, region, budget, message };
      if (prev.some(p => Object.keys(now).every(k => (p[k] || '') === now[k])))
        return res.status(200).json({ ok: true, duplicate: true });
      if (prev.length >= PER_PHONE.posts)
        return res.status(429).json({ error: '접수가 너무 잦습니다. ' + SLOW });
    }

    // 최근 10분 사이트 전체 접수 건수 — 알림 메일을 보낼지 정하는 데만 씁니다.
    // 세지 못하면(일시 오류) 0 으로 보고 메일을 보냅니다
    let recent = 0;
    try {
      const from = new Date(Date.now() - BURST.windowMs).toISOString();
      const c = await fetch(`${rest}?select=id&created_at=gte.${from}`,
        { method: 'HEAD', headers: { ...auth, Prefer: 'count=exact' } });
      recent = Number(String(c.headers.get('content-range') || '').split('/')[1]) || 0;
    } catch { recent = 0; }

    const row = { name, phone, region, budget, message };
    const insert = withNonce => fetch(rest, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(withNonce ? { ...row, form_nonce: tk.nonce } : row)
    });
    let ins = await insert(NONCE_COL && !!tk.nonce);
    if (!ins.ok) {
      const err = await errInfo(ins);
      // 한 번 쓴 확인표 — 봇의 재사용이거나, 저장은 됐는데 응답만 끊겨 다시 보낸 경우입니다
      if (err.code === '23505' && /form_nonce/.test(err.message))
        return res.status(200).json({ ok: true, duplicate: true });
      // form_nonce 칸이 아직 없음(마이그레이션 0011 전) — 칸 없이 한 번 더
      if (/form_nonce/.test(err.message) && NONCE_COL) {
        NONCE_COL = false;
        console.warn('form_nonce 칸이 없습니다 — supabase/migrations/0011 을 실행하세요');
        ins = await insert(false);
        if (!ins.ok) { logInsertFail(ins.status, await errInfo(ins)); return fail(res); }
      } else { logInsertFail(ins.status, err); return fail(res); }
    }

    /* 담당자에게 메일로 알립니다.
       ★ 실패해도 접수는 성공으로 돌려줍니다 — 신청은 이미 저장됐는데
       메일이 안 갔다고 손님에게 실패로 보이면 안 됩니다.
       응답 전에 await 하는 이유: 서버리스 함수는 응답 직후 얼려질 수 있어
       뒤로 미루면 메일이 안 나가는 일이 생깁니다. */
    if (recent < BURST.mailCap)
      await notifyInquiry({ name, phone, region, budget, message }).catch(() => {});
    else {
      console.warn('알림 메일 생략 — 10분 사이 접수', recent + 1, '건');
      // 조용히 줄이면 그 사이 들어온 진짜 상담을 아무도 모릅니다 — 한 시간에 한 번은 알립니다
      if (Date.now() - burstNoticeAt > BURST.noticeMs) {
        burstNoticeAt = Date.now();
        await notifyBurst(recent + 1).catch(() => {});
      }
    }

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('접수 처리 예외', e);
    return res.status(502).json({ error: '접수 처리 중 문제가 발생했습니다.' });
  }
}

function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }

const fail = res => res.status(502).json({ error: '접수 처리 중 문제가 발생했습니다.' });

/* DB 오류에서 종류만 꺼냅니다. 오류 원문의 details 에는 '저장하려던 행' 이 통째로 담겨
   (이름·전화번호) 서버 로그에 개인정보가 남습니다 — 코드와 짧은 설명만 씁니다. */
async function errInfo(r) {
  try { const j = await r.json(); return { code: String(j.code || ''), message: String(j.message || '').slice(0, 160) }; }
  catch { return { code: '', message: '' }; }
}
function logInsertFail(status, err) {
  console.error('Supabase insert 실패', status, err.code, err.message.replace(/\(.*\)/g, '(…)'));
}
