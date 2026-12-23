/* 시험용 가짜 Supabase·Resend — 진짜 DB 나 메일을 건드리지 않고 api/ 코드를 그대로 돌립니다.
 * tools/test-api.mjs(자동 시험)와 tools/dev-server.mjs(화면으로 확인)가 함께 씁니다. */
export const state = { rows: [], mails: [], nonceCol: true, purgeFn: true, down: false };

export function install() {
  Object.assign(process.env, {
    SUPABASE_URL: 'http://fake-db.invalid', SUPABASE_SERVICE_KEY: 'test-only', SUPABASE_TABLE: 'inquiries',
    ADMIN_SECRET: 'test-only-secret', ADMIN_PASSWORD: 'test-only-password', RESEND_API_KEY: 'test-only'
  });
  const real = globalThis.fetch;
  const json = (v, status = 200, headers = {}) => new Response(v === null ? null : JSON.stringify(v), { status, headers });
  let id = 0;
  globalThis.fetch = async (url, opt = {}) => {
    const u = new URL(String(url)), m = opt.method || 'GET', p = u.searchParams;
    if (u.hostname === 'api.resend.com') { state.mails.push(JSON.parse(opt.body)); return json({}); }
    if (u.hostname !== 'fake-db.invalid') return real(url, opt);
    if (state.down) throw new Error('DB 끊김(시험)');
    const name = u.pathname.replace('/rest/v1/', '');
    if (name.startsWith('rpc/')) {
      if (!state.purgeFn) return json({ code: 'PGRST202' }, 404);
      const old = Date.now() - 365 * 86400_000, n = state.rows.length;
      state.rows = state.rows.filter(r => Date.parse(r.created_at) >= old);
      return json(n - state.rows.length);
    }
    if (name !== 'inquiries') return json([]);
    if (m === 'POST') {
      const row = JSON.parse(opt.body);
      if ('form_nonce' in row && !state.nonceCol)
        return json({ code: 'PGRST204', message: "Could not find the 'form_nonce' column of 'inquiries' in the schema cache" }, 400);
      if (row.form_nonce && state.rows.some(r => r.form_nonce === row.form_nonce))
        return json({ code: '23505', message: 'duplicate key value violates unique constraint "inquiries_form_nonce_key"' }, 409);
      state.rows.push({ id: ++id, created_at: new Date(Date.now()).toISOString(), status: 'new', memo: null, ...row });
      return json(null, 201);
    }
    let out = [...state.rows].reverse();
    if (p.get('phone')) out = out.filter(r => 'eq.' + r.phone === p.get('phone'));
    if (p.get('status')) out = out.filter(r => 'eq.' + r.status === p.get('status'));
    if (p.get('created_at')) out = out.filter(r => r.created_at >= p.get('created_at').slice(4));
    const total = out.length, from = Number(p.get('offset') || 0);
    if (m === 'HEAD') return json(null, 200, { 'content-range': `*/${total}` });
    // 진짜 Supabase 처럼 한 번에 1,000행까지만 줍니다
    return json(out.slice(from, from + Math.min(Number(p.get('limit') || 1000), 1000)));
  };
}
