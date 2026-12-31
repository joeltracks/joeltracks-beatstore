-- After store-efficiency.sql. Aggregate security data only, no user identifiers.
create table jt_private.protection_hours (
  bucket timestamptz primary key,
  catalog bigint not null default 0,
  media bigint not null default 0,
  forms bigint not null default 0,
  analytics bigint not null default 0,
  auth bigint not null default 0,
  payment bigint not null default 0,
  deferred bigint not null default 0
);
create table jt_private.resource_state (
  singleton boolean primary key check(singleton),
  sampled timestamptz not null,
  db_bytes bigint not null,
  media_bytes bigint not null,
  daily bigint not null,
  monthly bigint not null,
  level integer not null
);
alter table jt_private.protection_hours enable row level security;
alter table jt_private.resource_state enable row level security;
revoke all on jt_private.protection_hours,jt_private.resource_state from public,anon,authenticated,service_role;

-- Bound database-wide measurement cost even across cold starts. Only the first
-- caller crossing a threshold issues a notification. Lock contention never queues readers.
create function public.jt_protection_pulse(p_counts jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 s jt_private.resource_state;
 previous integer;
 pct numeric;
 notice_level int:=0;
begin
 if p_counts <> '{}'::jsonb then
  insert into jt_private.protection_hours as h(bucket,catalog,media,forms,analytics,auth,payment,deferred)
  values(date_trunc('hour',now(),'UTC'),coalesce((p_counts->>'catalog')::int,0),
   coalesce((p_counts->>'media')::int,0),coalesce((p_counts->>'forms')::int,0),
   coalesce((p_counts->>'analytics')::int,0),coalesce((p_counts->>'auth')::int,0),
   coalesce((p_counts->>'payment')::int,0),coalesce((p_counts->>'deferred')::int,0))
  on conflict(bucket) do update set catalog=h.catalog+excluded.catalog,media=h.media+excluded.media,
   forms=h.forms+excluded.forms,analytics=h.analytics+excluded.analytics,auth=h.auth+excluded.auth,
   payment=h.payment+excluded.payment,deferred=h.deferred+excluded.deferred;
 end if;
 select * into s from jt_private.resource_state where singleton;
 if (s.sampled is null or s.sampled<now()-interval '5 minutes') and pg_try_advisory_xact_lock(608158322) then
  select * into s from jt_private.resource_state where singleton;
  if s.sampled is null or s.sampled<now()-interval '5 minutes' then
   previous:=coalesce(s.level,0);
   s.singleton:=true;
   s.sampled:=now();
   s.db_bytes:=pg_database_size(current_database());
   select coalesce(sum(byte_size),0) into s.media_bytes from jt_private.beat_assets where verified_at is not null and final_key is not null;
   select count(*) filter(where sent_at>=date_trunc('day',now(),'UTC')),count(*)
    into s.daily,s.monthly from jt_private.access_email_jobs where sent_at>=date_trunc('month',now(),'UTC');
   pct:=greatest(s.db_bytes/5000000.0,s.media_bytes/100000000.0,s.daily,s.monthly/30.0);
   s.level:=case when pct>=95 then 95 when pct>=85 then 85 when pct>=70 then 70 else 0 end;
   if s.level>previous then notice_level:=s.level; end if;
   insert into jt_private.resource_state select s.*
    on conflict(singleton) do update set sampled=excluded.sampled,db_bytes=excluded.db_bytes,
     media_bytes=excluded.media_bytes,daily=excluded.daily,monthly=excluded.monthly,level=excluded.level;
   delete from jt_private.protection_hours where bucket<now()-interval '30 days';
  end if;
 end if;
 return jsonb_build_object('alert',notice_level,'dbHigh',s.db_bytes>=475000000,
  'emailHigh',s.daily>=95 or s.monthly>=2850,'level',s.level);
end $$;

create function public.jt_seller_security(p_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform jt_private.require_seller(p_hash);
 return jsonb_build_object(
  'held',(select count(*) from jt_private.access_email_jobs where sent_at is null and gmail_review_at is not null),
  'pending',(select count(*) from jt_private.access_email_jobs where sent_at is null and expires_at>now() and gmail_review_at is null),
  'sample',(select to_jsonb(s)-'singleton' from jt_private.resource_state s where singleton),
  'hours',(select coalesce(jsonb_agg(to_jsonb(h) order by bucket),'[]'::jsonb)
    from jt_private.protection_hours h where bucket>=date_trunc('hour',now(),'UTC')-interval '167 hours'));
end $$;
revoke all on function public.jt_protection_pulse(jsonb),public.jt_seller_security(text) from public,anon,authenticated;
grant execute on function public.jt_protection_pulse(jsonb),public.jt_seller_security(text) to service_role;
