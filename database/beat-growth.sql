-- Only sessions recorded by the new client are eligible for skip rates.
alter table jt_private.preview_listening_receipts add column skipped boolean;
alter table jt_private.preview_listening_daily add column skip_starts bigint not null default 0,
  add column skipped bigint not null default 0, add check(skipped between 0 and skip_starts and skip_starts<=starts);
create function public.jt_record_listen(p_id uuid,p_beat uuid,p_reached_30 boolean,p_completed boolean,p_depth integer,p_skip boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare prior jt_private.preview_listening_receipts;
begin
  if p_skip is null or (p_skip and (p_completed or p_reached_30)) then return; end if;
  perform public.jt_record_preview_depth(p_id,p_beat,p_reached_30,p_completed,p_depth);
  select * into prior from jt_private.preview_listening_receipts where id=p_id and beat_id=p_beat for update;
  if not found or prior.depth is null or prior.skipped or (prior.skipped=false and not p_skip) then return; end if;
  update jt_private.preview_listening_receipts set skipped=p_skip where id=p_id;
  update jt_private.preview_listening_daily set skip_starts=skip_starts+(prior.skipped is null)::int,
    skipped=skipped+p_skip::int where beat_id=p_beat and day=(prior.created_at at time zone 'UTC')::date;
end $$;
create or replace function public.jt_seller_beat_trends(p_hash text, p_days integer, p_beat uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_first date;
  v_report jsonb;
begin
  perform jt_private.require_seller(p_hash);
  if p_days is null or p_days not in (7,30) then
    raise exception 'Invalid beat trend period' using errcode='22023';
  end if;
  v_first := v_today - (2*p_days-1);

  with dates as (
    select v_first+i as day from generate_series(0,2*p_days-1) as s(i)
  ), actions as (
    select day, sum(plays) as plays, sum(favorites) as favorites, sum(cart) as cart
    from jt_private.beat_activity_daily
    where day between v_first and v_today and (p_beat is null or beat_id=p_beat)
    group by day
  ), listening as (
    select day, sum(starts) as starts, sum(reached_30) as reached_30, sum(completed) as completed,
      sum(measured) as measured, sum(heard10) as heard10, sum(heard25) as heard25, sum(heard50) as heard50, sum(heard75) as heard75, sum(finished) as finished, sum(skip_starts) as eligible, sum(skipped) as skips
    from jt_private.preview_listening_daily
    where day between v_first and v_today and (p_beat is null or beat_id=p_beat)
    group by day
  ), paid_orders as (
    select id, currency, total_cents, (paid_at at time zone 'UTC')::date as day
    from jt_private.orders
    where status='paid' and currency in ('USD','KES')
      and paid_at >= (v_first::timestamp at time zone 'UTC')
      and paid_at < ((v_today+1)::timestamp at time zone 'UTC')
  ), revenue_lines as (
    select day,currency,total_cents from paid_orders where p_beat is null
    union all
    select o.day,o.currency,
      case when line->>'totalCents' ~ '^[0-9]{1,18}$' then (line->>'totalCents')::bigint end
    from paid_orders o
    join jt_private.checkout_assents assent on assent.order_id=o.id
    join jt_private.checkout_quotes quote on quote.id=assent.quote_id
      and quote.snapshot->>'contentHash'=assent.content_hash
      and quote.snapshot->>'currency'=o.currency and quote.snapshot->>'totalCents'=o.total_cents::text
    cross join lateral jsonb_array_elements(case when jsonb_typeof(quote.snapshot->'items')='array' then quote.snapshot->'items' else '[]'::jsonb end) as items(line)
    where p_beat is not null and line->>'beatId'=p_beat::text
  ), revenue as (
    select day, sum(total_cents) filter (where currency='USD') as usd,
      sum(total_cents) filter (where currency='KES') as kes from revenue_lines group by day
  )
  select jsonb_build_object('rows',jsonb_agg(jsonb_build_object(
    'day',d.day,'plays',coalesce(a.plays,0),'favorites',coalesce(a.favorites,0),'cart',coalesce(a.cart,0),
    'usd',coalesce(r.usd,0),'kes',coalesce(r.kes,0),'listeningStarts',coalesce(l.starts,0),
    'reached30',coalesce(l.reached_30,0),'completed',coalesce(l.completed,0),
    'skipStarts',coalesce(l.eligible,0),'skips',coalesce(l.skips,0),
    'retention',jsonb_build_array(coalesce(l.measured,0),coalesce(l.heard10,0),coalesce(l.heard25,0),coalesce(l.heard50,0),coalesce(l.heard75,0),coalesce(l.finished,0))
  ) order by d.day)) into v_report
  from dates d left join actions a using (day) left join listening l using (day) left join revenue r using (day);
  return v_report;
end $$;


create table jt_private.release_schedule(
 beat_id uuid primary key references jt_private.beats on delete cascade,
 due timestamptz not null, snapshot jsonb not null, duration double precision not null,
 previous uuid, blocked boolean not null default false
);
alter table jt_private.release_schedule enable row level security;
revoke all on jt_private.release_schedule from public,anon,authenticated;
grant select,insert,update,delete on jt_private.release_schedule to service_role;

create or replace function public.jt_publication_states(p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  perform jt_private.require_seller(p_hash);
  return (select coalesce(jsonb_object_agg(coalesce(p.beat_id,s.beat_id),jsonb_build_object(
    'isPublished',coalesce(p.is_published,false),'version',p.version,'publishedAt',p.published_at,
    'scheduledAt',s.due,'blocked',s.blocked,'needsUpdate',p.snapshot is distinct from jt_private.beat_snapshot(p.beat_id))),'{}'::jsonb)
    from jt_private.beat_publications p full join jt_private.release_schedule s using(beat_id));
end $$;

create function public.jt_schedule_release(p_hash text,p_id uuid,p_due timestamptz,p_snapshot jsonb,p_duration double precision,p_previous uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
 perform jt_private.require_seller(p_hash);
 perform 1 from jt_private.beats where id=p_id for update;
 if not found then raise exception 'BEAT_NOT_FOUND'; end if;
 if p_due is null then delete from jt_private.release_schedule where beat_id=p_id; return; end if;
 if p_due<=now() or p_due>now()+interval '1 year' or p_duration is null or not (p_duration>0 and p_duration<=86400)
   or exists(select from jt_private.beat_publications where beat_id=p_id and is_published)
   or (select version from jt_private.beat_publications where beat_id=p_id) is distinct from p_previous
   or p_snapshot is distinct from jt_private.beat_snapshot(p_id)
   or jt_private.publication_asset(p_id,p_snapshot#>>'{assets,mp3}','mp3') is null
   or exists(select from jt_private.beat_assets where beat_id=p_id and status in ('initializing','uploading','verifying'))
   then raise exception 'PUBLICATION_CHANGED'; end if;
 insert into jt_private.release_schedule(beat_id,due,snapshot,duration,previous)
 values(p_id,p_due,p_snapshot,p_duration,p_previous)
 on conflict(beat_id) do update set due=p_due,snapshot=p_snapshot,duration=p_duration,previous=p_previous,blocked=false;
end $$;

create function jt_private.clear_release() returns trigger language plpgsql set search_path='' as $$
begin
 delete from jt_private.release_schedule where beat_id=new.beat_id;
 return new;
end $$;
create trigger release_changed after insert or update of version,is_published on jt_private.beat_publications
 for each row execute function jt_private.clear_release();

create function jt_private.release_due() returns void language plpgsql set search_path='' as $$
declare s jt_private.release_schedule;
begin
 for s in select r.* from jt_private.release_schedule r join jt_private.beats b on r.beat_id=b.id
   where not r.blocked and r.due<=now() order by r.due limit 20 for update of b,r skip locked loop
   if s.snapshot is distinct from jt_private.beat_snapshot(s.beat_id)
     or (select version from jt_private.beat_publications where beat_id=s.beat_id) is distinct from s.previous
     or exists(select from jt_private.beat_assets where beat_id=s.beat_id and status in ('initializing','uploading','verifying'))
     or jt_private.publication_asset(s.beat_id,s.snapshot#>>'{assets,mp3}','mp3') is null then
     update jt_private.release_schedule set blocked=true where beat_id=s.beat_id;
   else
     insert into jt_private.beat_publications(beat_id,version,snapshot,duration)
     values(s.beat_id,gen_random_uuid(),s.snapshot,s.duration)
     on conflict(beat_id) do update set version=excluded.version,snapshot=excluded.snapshot,duration=excluded.duration,
       is_published=true,published_at=now(),updated_at=now();
   end if;
 end loop;
end $$;
revoke all on function jt_private.release_due(),jt_private.clear_release() from public,anon,authenticated;
revoke all on function public.jt_schedule_release(text,uuid,timestamptz,jsonb,double precision,uuid),
 public.jt_record_listen(uuid,uuid,boolean,boolean,integer,boolean) from public,anon,authenticated;
grant execute on function public.jt_schedule_release(text,uuid,timestamptz,jsonb,double precision,uuid),
 public.jt_record_listen(uuid,uuid,boolean,boolean,integer,boolean) to service_role;
notify pgrst,'reload schema';
