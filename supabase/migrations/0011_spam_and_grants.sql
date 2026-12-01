-- 복만당 — 스팸 방어 · 권한 다지기 (2026-12-01)
-- Supabase 대시보드 → SQL Editor 에 통째로 붙여 넣고 Run 하세요. 여러 번 실행해도 안전합니다.
--
-- 1) 접수 확인표 한 번만 쓰기
--    상담 양식은 서버가 서명한 '접수 확인표' 를 함께 보냅니다(api/inquiry.js 머리말 ②).
--    같은 표를 두 번 못 쓰게, 표 번호(무작위 값 — 개인정보 아님)를 고유값으로 저장합니다.
--    이 칸이 없어도 사이트는 돌아가지만, 그동안은 봇이 표 하나를 여러 번 쓸 수 있습니다.
alter table public.inquiries add column if not exists form_nonce text;
create unique index if not exists inquiries_form_nonce_key
  on public.inquiries (form_nonce) where form_nonce is not null;
comment on column public.inquiries.form_nonce is
  '접수 확인표 번호(무작위). 같은 표의 재사용(스팸)을 막는 데만 씁니다. 개인정보 아님.';

-- 2) 공개 키로는 어떤 표도 읽고 쓸 수 없게 — 한 겹 더
--    모든 표가 RLS 를 켜고 정책을 두지 않아 이미 막혀 있습니다. 그런데 menus · popups ·
--    settings 는 inquiries · stores 와 달리 권한 회수가 빠져 있었습니다. 누가 실수로 RLS 를
--    끄더라도 열리지 않게 함께 회수합니다. 사이트는 서버의 service_role 로만 접근하므로
--    영향이 없습니다.
revoke all on public.menus    from anon, authenticated;
revoke all on public.popups   from anon, authenticated;
revoke all on public.settings from anon, authenticated;
revoke all on public.inquiries from anon, authenticated;
revoke all on public.stores   from anon, authenticated;

-- 3) 파기 함수는 아무나 실행하지 못하게 (security definer 라 실행하면 RLS 와 무관하게 지웁니다)
revoke execute on function public.purge_expired_inquiries() from public, anon, authenticated;

-- 확인용 — RLS 가 꺼진 표가 있으면 여기 나옵니다(아무것도 안 나와야 정상)
select relname as rls_꺼진_표
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
