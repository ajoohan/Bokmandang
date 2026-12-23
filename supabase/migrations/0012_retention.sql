-- 복만당 — 보유 기간(1년)이 지난 상담 자동 파기 (2026-12-23)
-- ⚠️ 실행하면 그날부터 매일 정오(한국 시각), 접수한 지 1년이 지난 상담이 영구 삭제됩니다. 되돌릴 수 없습니다.
--    상태(신규·연락함·상권검토·계약·종료)와 상관없이 모두 지웁니다 — 개인정보처리방침 §3 이
--    상태를 나누지 않고 '동의일로부터 1년' 이라고 약속하기 때문입니다.
--    계약한 분의 정보는 계약 서류로 따로 보관하세요. 실행하지 않으면 아무것도 지워지지 않습니다.
--
-- Supabase 대시보드 → SQL Editor 에 붙여 넣고 Run 하세요. 여러 번 실행해도 안전합니다.
-- 이 함수를 매일 부르는 곳은 api/keepalive.js 입니다(vercel.json 의 crons).
-- 멈추려면: drop function public.purge_inquiries_after_1y();
create or replace function public.purge_inquiries_after_1y()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare removed integer;
begin
  delete from public.inquiries where created_at < now() - interval '1 year';
  get diagnostics removed = row_count;
  return removed;
end;
$$;
comment on function public.purge_inquiries_after_1y() is
  '보유 기간(1년)이 지난 상담 파기. 개인정보처리방침 §3·§8. api/keepalive.js 가 매일 부릅니다.';

-- 서버(service_role)만 실행할 수 있게
revoke execute on function public.purge_inquiries_after_1y() from public, anon, authenticated;
grant  execute on function public.purge_inquiries_after_1y() to service_role;

-- 옛 purge_expired_inquiries() 는 신규·종료 상태만 지웁니다. 부르는 곳이 없어 그대로 두었습니다.

-- 확인용 — 지금 바로 파기 대상이 되는 건수
select count(*) as "파기_대상" from public.inquiries where created_at < now() - interval '1 year';
