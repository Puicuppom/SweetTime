-- Sweet Times: ล็อกข้อมูลที่ฐานข้อมูลให้เข้าได้แค่ 2 อีเมล
-- วิธีใช้: แทน EMAIL_1 / EMAIL_2 ด้วยอีเมลจริง (ตัวพิมพ์เล็ก) แล้วรันใน Supabase > SQL Editor
-- รันซ้ำได้ ไม่ลบข้อมูล และไม่ลบ policy เดิม (อย่า commit อีเมลจริง เพราะ repo นี้เป็นสาธารณะ)
begin;

create or replace function public.sweet_is_member()
returns boolean language sql stable set search_path = ''
as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) in ('EMAIL_1', 'EMAIL_2')
$$;

do $$
declare t text;
begin
  foreach t in array array['sweet_dates', 'sweet_coupons'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);

    -- restrictive = ต้องผ่านข้อนี้เสมอ แม้มี policy เดิมที่เปิดกว้างอยู่
    execute format('drop policy if exists sweet_members_only on public.%I', t);
    execute format('create policy sweet_members_only on public.%I as restrictive for all to public
                    using ((select public.sweet_is_member())) with check ((select public.sweet_is_member()))', t);

    execute format('drop policy if exists sweet_members_access on public.%I', t);
    execute format('create policy sweet_members_access on public.%I for all to authenticated
                    using ((select public.sweet_is_member())) with check ((select public.sweet_is_member()))', t);
  end loop;
end $$;

commit;

-- ตรวจผล: rls ต้องเป็น true ทั้งสองตาราง
select relname as table_name, relrowsecurity as rls
from pg_class where oid in ('public.sweet_dates'::regclass, 'public.sweet_coupons'::regclass);
