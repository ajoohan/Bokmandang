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

import { notifyInquiry } from './_notify.js';

const MAX = { name: 40, phone: 30, region: 80, budget: 40, message: 2000 };

/* 몰아치기 방어 — 같은 번호 1분 중복만으로는 번호를 바꿔 가며 쏟아붓는 것을 못 막습니다.
   그러면 알림 메일이 수백 통 나가, Resend 한도가 바닥나면 진짜 상담 알림까지 끊깁니다.
     · 알림 메일은 사이트 전체 10분에 10통까지 — 넘는 건은 저장만 하고 관리자 목록에서 봅니다
   접수 자체는 막지 않습니다. 처음에는 10분 30건이 넘으면 거절(429)했는데, 그러면 누군가
   가짜 30건만 보내도 그 10분 동안 진짜 손님의 상담이 모두 거절됩니다 — 막으려던 쪽보다
   막히는 쪽이 더 큰 손해라 뺐습니다. (가짜 접수는 관리자 목록에서 지울 수 있습니다) */
const BURST = { windowMs: 10 * 60_000, mailCap: 10 };

const clean = (v, limit) =>
  typeof v === 'string' ? v.trim().slice(0, limit) : '';

const digits = s => (s || '').replace(/[^0-9]/g, '');

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');   // 접수 응답이 캐시되면 안 됩니다
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'POST 만 허용합니다.' });
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  const TABLE = process.env.SUPABASE_TABLE || 'inquiries';
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    console.error('환경변수 SUPABASE_URL / SUPABASE_SERVICE_KEY 가 없습니다.');
    return res.status(500).json({ error: '서버 설정이 완료되지 않았습니다.' });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});

  // 허니팟 — 봇이면 성공한 척하고 조용히 버립니다 (재시도 유발 방지)
  if (clean(body._gotcha, 100)) return res.status(200).json({ ok: true });

  const name    = clean(body.name, MAX.name);
  const phone   = clean(body.phone, MAX.phone);
  const region  = clean(body.region, MAX.region);
  const budget  = clean(body.budget, MAX.budget);
  const message = clean(body.message, MAX.message);
  const agreed  = body.agree === true || body.agree === 'on' || body.agree === 'true';

  // 브라우저에서도 검사하지만, 서버가 최종 관문입니다
  if (name.length < 2)  return res.status(400).json({ error: '성함을 2자 이상 입력해 주세요.' });
  const d = digits(phone);
  if (d.length < 9 || d.length > 11)
    return res.status(400).json({ error: '연락처를 숫자 9~11자리로 입력해 주세요.' });
  if (!agreed)
    return res.status(400).json({ error: '개인정보 수집 및 이용 동의가 필요합니다.' });

  const rest = `${SUPABASE_URL.replace(/\/$/, '')}/rest/v1/${encodeURIComponent(TABLE)}`;
  const auth = {
    apikey: SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`
  };

  try {
    // 같은 번호가 1분 안에 또 들어오면 중복으로 봅니다 (새로고침·연타 방지)
    const since = new Date(Date.now() - 60_000).toISOString();
    const dupe = await fetch(
      `${rest}?select=id&phone=eq.${encodeURIComponent(phone)}&created_at=gte.${since}&limit=1`,
      { headers: auth }
    );
    if (dupe.ok && (await dupe.json()).length) {
      return res.status(200).json({ ok: true, duplicate: true });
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

    const ins = await fetch(rest, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ name, phone, region, budget, message })
    });

    if (!ins.ok) {
      // 응답 본문에 스키마 정보가 담길 수 있어 서버 로그에만 남깁니다
      console.error('Supabase insert 실패', ins.status, await ins.text());
      return res.status(502).json({ error: '접수 처리 중 문제가 발생했습니다.' });
    }

    /* 담당자에게 메일로 알립니다.
       ★ 실패해도 접수는 성공으로 돌려줍니다 — 신청은 이미 저장됐는데
       메일이 안 갔다고 손님에게 실패로 보이면 안 됩니다.
       응답 전에 await 하는 이유: 서버리스 함수는 응답 직후 얼려질 수 있어
       뒤로 미루면 메일이 안 나가는 일이 생깁니다. */
    if (recent < BURST.mailCap)
      await notifyInquiry({ name, phone, region, budget, message }).catch(() => {});
    else
      console.warn('알림 메일 생략 — 10분 사이 접수', recent + 1, '건');

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('접수 처리 예외', e);
    return res.status(502).json({ error: '접수 처리 중 문제가 발생했습니다.' });
  }
}

function safeJson(s) { try { return JSON.parse(s); } catch { return {}; } }
