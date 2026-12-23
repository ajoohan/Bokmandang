/* Supabase 무료 플랜은 7일간 요청이 없으면 프로젝트를 일시정지합니다.
   가맹 문의는 매일 들어오지 않으므로, 하루 한 번 가볍게 두드려 깨워 둡니다.
   vercel.json 의 crons 가 이 경로를 호출합니다.

   같은 김에 보유 기간(1년)이 지난 상담을 파기합니다 — 개인정보처리방침 §3·§8.
   파기 함수는 supabase/migrations/0012_retention.sql 을 실행해야 생깁니다. 그전에는 아무것도 지우지 않습니다.
   이 주소를 아무나 불러도 괜찮습니다. 지우는 조건이 DB 함수 안에 있어 1년 지난 것 말고는 지울 수 없습니다. */
export default async function handler(req, res) {
  const { SUPABASE_URL, SUPABASE_SERVICE_KEY } = process.env;
  const TABLE = process.env.SUPABASE_TABLE || 'inquiries';
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) return res.status(200).json({ skipped: true });
  const base = SUPABASE_URL.replace(/\/$/, '') + '/rest/v1/';
  const headers = { apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` };
  try {
    const r = await fetch(`${base}${encodeURIComponent(TABLE)}?select=id&limit=1`, { headers });
    try {
      const p = await fetch(`${base}rpc/purge_inquiries_after_1y`,
        { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}' });
      if (p.ok) { const n = await p.json(); if (n) console.log('보유 기간이 지난 상담 파기', n, '건'); }
      else if (p.status !== 404) console.error('상담 파기 실패', p.status);   // 404 = 0012 실행 전
    } catch (e) { console.error('상담 파기 예외', e.message); }
    return res.status(200).json({ ok: r.ok, status: r.status });
  } catch (e) {
    console.error('keepalive 실패', e);
    return res.status(200).json({ ok: false });
  }
}
