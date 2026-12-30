-- Sweet Times: ระบบแจ้งเตือน (ต้องรัน security.sql ก่อน) รันซ้ำได้ ไม่ลบนัดหมายหรือคูปองเดิม
-- วางใน Supabase > SQL Editor แล้วกด Run
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

begin;

-- กล่องแจ้งเตือน
create table if not exists public.sweet_notices (
  id bigint generated always as identity primary key,
  to_nick text not null check (to_nick in ('Pui', 'Noon')),
  kind text not null,
  title text not null,
  body text not null default '',
  dedupe text unique,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  pushed_at timestamptz
);
create index if not exists sweet_notices_unsent on public.sweet_notices (created_at) where pushed_at is null;

-- เครื่องที่เปิดรับแจ้งเตือน
create table if not exists public.sweet_push_subs (
  endpoint text primary key check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  nick text not null check (nick in ('Pui', 'Noon')),
  hide_text boolean not null default false,
  updated_at timestamptz not null default now()
);

-- กุญแจส่งแจ้งเตือน ฟังก์ชัน sweet-push สร้างเองครั้งแรก หน้าเว็บอ่านไม่ได้
create table if not exists public.sweet_vapid (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_jwk jsonb not null
);

alter table public.sweet_notices enable row level security;
alter table public.sweet_push_subs enable row level security;
alter table public.sweet_vapid enable row level security;
revoke all on public.sweet_notices, public.sweet_push_subs, public.sweet_vapid from anon, authenticated;
grant select, delete on public.sweet_notices to authenticated;
grant update (read_at) on public.sweet_notices to authenticated;
grant select, insert, update, delete on public.sweet_push_subs to authenticated;
grant all on public.sweet_notices, public.sweet_push_subs, public.sweet_vapid to service_role;

drop policy if exists sweet_members_access on public.sweet_notices;
create policy sweet_members_access on public.sweet_notices for all to authenticated
  using ((select public.sweet_is_member())) with check ((select public.sweet_is_member()));
drop policy if exists sweet_members_access on public.sweet_push_subs;
create policy sweet_members_access on public.sweet_push_subs for all to authenticated
  using ((select public.sweet_is_member())) with check ((select public.sweet_is_member()));

-- ตัวช่วย
create or replace function public.sweet_other(n text) returns text language sql immutable set search_path = ''
as $$ select case n when 'Pui' then 'Noon' else 'Pui' end $$;

create or replace function public.sweet_when(t timestamp) returns text language sql immutable set search_path = ''
as $$
  select (array['อาทิตย์','จันทร์','อังคาร','พุธ','พฤหัส','ศุกร์','เสาร์'])[extract(dow from t)::int + 1]
    || ' ' || extract(day from t)::int || ' '
    || (array['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'])[extract(month from t)::int]
    || ' ' || to_char(t, 'HH24:MI') || ' น.'
$$;

-- เรียกฟังก์ชัน sweet-push ให้ส่งแจ้งเตือนที่ค้างอยู่ (ใช้ anon key ซึ่งเปิดเผยได้)
create or replace function public.sweet_send() returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://fmbympgecspgqtnazrbm.supabase.co/functions/v1/sweet-push',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZtYnltcGdlY3NwZ3F0bmF6cmJtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTA3NDkwOTksImV4cCI6MjA2NjMyNTA5OX0.rqOrNDNRTF7WnDS6utTTKfFoNZKPiMZV_ttqYzYCaJs', 'apikey', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZtYnltcGdlY3NwZ3F0bmF6cmJtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTA3NDkwOTksImV4cCI6MjA2NjMyNTA5OX0.rqOrNDNRTF7WnDS6utTTKfFoNZKPiMZV_ttqYzYCaJs'),
    timeout_milliseconds := 20000);
exception when others then
  raise warning 'sweet_send: %', sqlerrm;   -- แจ้งเตือนล้มเหลวต้องไม่ทำให้บันทึกนัดไม่ได้
end $$;

create or replace function public.sweet_on_notice() returns trigger language plpgsql security definer set search_path = ''
as $$ begin perform public.sweet_send(); return null; end $$;
drop trigger if exists sweet_on_notice on public.sweet_notices;
create trigger sweet_on_notice after insert on public.sweet_notices for each row execute function public.sweet_on_notice();

-- ข้อความแจ้งเตือนโผล่บนหน้าจอล็อก จึงบอกแค่ใครทำอะไรและวันไหน ไม่ใส่ชื่อนัดหรือชื่อคูปอง
-- ชวนเดต / ตอบรับ
create or replace function public.sweet_on_date() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      insert into public.sweet_notices (to_nick, kind, title, body)
      values (public.sweet_other(new.creator_name), 'invite', new.creator_name || ' ชวนไปเดต',
              'นัดวัน' || public.sweet_when(new.event_datetime::timestamp));
    end if;
  elsif new.status = 'accepted' and old.status is distinct from 'accepted' then
    insert into public.sweet_notices (to_nick, kind, title, body)
    values (new.creator_name, 'accepted', public.sweet_other(new.creator_name) || ' ตอบรับเดตแล้ว',
            'นัดวัน' || public.sweet_when(new.event_datetime::timestamp));
  end if;
  return null;
exception when others then
  raise warning 'sweet_on_date: %', sqlerrm; return null;
end $$;
drop trigger if exists sweet_on_date on public.sweet_dates;
create trigger sweet_on_date after insert or update on public.sweet_dates for each row execute function public.sweet_on_date();

-- ได้คูปองใหม่ / มีคนใช้คูปอง
create or replace function public.sweet_on_coupon() returns trigger language plpgsql security definer set search_path = ''
as $$
declare d record;
begin
  if tg_op = 'INSERT' then
    insert into public.sweet_notices (to_nick, kind, title, body)
    values (public.sweet_other(new.creator_name), 'coupon_new', new.creator_name || ' ให้คูปองใหม่', 'เปิดดูในแอปนะ');
  elsif new.is_used and old.is_used is distinct from true then
    -- แอปสร้างนัดก่อนแล้วจึงตัดคูปอง นัดล่าสุดของผู้ใช้คูปองจึงเป็นนัดนี้
    select event_datetime::timestamp as at into d from public.sweet_dates
      where creator_name = public.sweet_other(new.creator_name) and status = 'accepted' order by id desc limit 1;
    insert into public.sweet_notices (to_nick, kind, title, body)
    values (new.creator_name, 'coupon_used', public.sweet_other(new.creator_name) || ' ขอใช้คูปอง',
            coalesce('นัดวัน' || public.sweet_when(d.at), ''));
  end if;
  return null;
exception when others then
  raise warning 'sweet_on_coupon: %', sqlerrm; return null;
end $$;
drop trigger if exists sweet_on_coupon on public.sweet_coupons;
create trigger sweet_on_coupon after insert or update on public.sweet_coupons for each row execute function public.sweet_on_coupon();

-- ทุกนาที: เตือนคืนก่อนวันเดต (20:00) และ 2 ชั่วโมงก่อนนัด แล้วส่งรายการที่ค้าง
create or replace function public.sweet_tick(now_th timestamp default (now() at time zone 'Asia/Bangkok'))
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.sweet_notices (to_nick, kind, title, body, dedupe)
  select n, x.kind, x.title, 'นัดวัน' || public.sweet_when(d.at), x.kind || ':' || d.id || ':' || d.at || ':' || n
  from (select id::text as id, event_datetime::timestamp as at from public.sweet_dates where status = 'accepted') d
  cross join unnest(array['Pui', 'Noon']) n
  cross join lateral (
    select 'day_before' as kind, 'พรุ่งนี้มีเดตนะ' as title
      where now_th >= date_trunc('day', d.at) - interval '4 hours' and now_th < date_trunc('day', d.at)
    union all
    select 'soon', 'ใกล้ถึงเวลาเดตแล้ว'
      where now_th >= d.at - interval '2 hours' and now_th < d.at
  ) x
  on conflict (dedupe) do nothing;

  if exists (select 1 from public.sweet_notices where pushed_at is null
             and created_at between now() - interval '1 hour' and now() - interval '30 seconds') then
    perform public.sweet_send();
  end if;
  delete from public.sweet_notices where created_at < now() - interval '90 days';
end $$;

-- ฟังก์ชัน sweet-push ใช้หยิบรายการที่ยังไม่ส่ง (กันส่งซ้ำ)
create or replace function public.sweet_claim() returns setof public.sweet_notices language sql security definer set search_path = ''
as $$
  update public.sweet_notices set pushed_at = now() where id in (
    select id from public.sweet_notices where pushed_at is null and created_at > now() - interval '1 hour'
    order by id limit 50 for update skip locked)
  returning *
$$;

revoke execute on function public.sweet_send(), public.sweet_tick(timestamp), public.sweet_claim(),
  public.sweet_on_notice(), public.sweet_on_date(), public.sweet_on_coupon() from public, anon, authenticated;
grant execute on function public.sweet_claim() to service_role;

commit;

select cron.schedule('sweet-tick', '* * * * *', 'select public.sweet_tick()');
notify pgrst, 'reload schema';
select 'พร้อมแล้ว' as "ผลลัพธ์";
