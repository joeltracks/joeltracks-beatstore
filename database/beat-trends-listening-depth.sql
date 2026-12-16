-- Anonymous listening milestones are aggregated by beat and UTC start day.
create table jt_private.preview_listening_daily (
  day date not null,
  beat_id uuid not null references jt_private.beats(id) on delete cascade,
  starts bigint not null check (starts > 0),
  reached_30 bigint not null check (reached_30 between 0 and starts),
  completed bigint not null check (completed between 0 and starts),
  primary key (beat_id, day)
);
create index preview_listening_daily_day on jt_private.preview_listening_daily (day);

create table jt_private.preview_listening_receipts (
  id uuid primary key,
  beat_id uuid not null references jt_private.beats(id) on delete cascade,
  created_at timestamptz not null default now(),
  reached_30 boolean not null,
  completed boolean not null
);
create index preview_listening_receipts_created_at on jt_private.preview_listening_receipts (created_at);
create index preview_listening_receipts_beat_id on jt_private.preview_listening_receipts (beat_id);

alter table jt_private.preview_listening_daily enable row level security;
alter table jt_private.preview_listening_receipts enable row level security;
revoke all on jt_private.preview_listening_daily, jt_private.preview_listening_receipts from public, anon, authenticated, service_role;
grant select, insert, update, delete on jt_private.preview_listening_daily, jt_private.preview_listening_receipts to service_role;

create function public.jt_record_preview_listening(p_id uuid, p_beat uuid, p_reached_30 boolean, p_completed boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_receipt jt_private.preview_listening_receipts%rowtype;
  v_new_30 boolean;
  v_new_completion boolean;
begin
  if p_id is null or p_beat is null or p_reached_30 is null or p_completed is null
     or not exists (select 1 from jt_private.beat_publications where beat_id=p_beat and is_published) then
    return;
  end if;
  if not jt_private.allow_access_request('preview-listening:' || p_beat::text,300) then return; end if;

  delete from jt_private.preview_listening_receipts where id in (
    select id from jt_private.preview_listening_receipts
    where created_at < now() - interval '2 days'
    order by created_at limit 1000 for update skip locked
  );
  delete from jt_private.preview_listening_daily where day < v_day - 59;

  insert into jt_private.preview_listening_receipts (id,beat_id,reached_30,completed)
  values (p_id,p_beat,p_reached_30,p_completed) on conflict do nothing;
  if found then
    insert into jt_private.preview_listening_daily as daily (day,beat_id,starts,reached_30,completed)
    values (v_day,p_beat,1,p_reached_30::integer,p_completed::integer)
    on conflict (beat_id,day) do update set
      starts=daily.starts+1, reached_30=daily.reached_30+excluded.reached_30, completed=daily.completed+excluded.completed;
    return;
  end if;

  select * into v_receipt from jt_private.preview_listening_receipts where id=p_id for update;
  if not found or v_receipt.beat_id<>p_beat then return; end if;
  v_new_30 := p_reached_30 and not v_receipt.reached_30;
  v_new_completion := p_completed and not v_receipt.completed;
  if not (v_new_30 or v_new_completion) then return; end if;

  update jt_private.preview_listening_receipts set
    reached_30=reached_30 or p_reached_30, completed=completed or p_completed where id=p_id;
  update jt_private.preview_listening_daily set
    reached_30=reached_30+v_new_30::integer, completed=completed+v_new_completion::integer
    where beat_id=p_beat and day=(v_receipt.created_at at time zone 'UTC')::date;
end $$;

create function public.jt_seller_beat_trends(p_hash text, p_days integer, p_beat uuid)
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
    select day, sum(starts) as starts, sum(reached_30) as reached_30, sum(completed) as completed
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
    'reached30',coalesce(l.reached_30,0),'completed',coalesce(l.completed,0)
  ) order by d.day)) into v_report
  from dates d left join actions a using (day) left join listening l using (day) left join revenue r using (day);
  return v_report;
end $$;

revoke all on function public.jt_record_preview_listening(uuid,uuid,boolean,boolean), public.jt_seller_beat_trends(text,integer,uuid) from public, anon, authenticated;
grant execute on function public.jt_record_preview_listening(uuid,uuid,boolean,boolean), public.jt_seller_beat_trends(text,integer,uuid) to service_role;

notify pgrst, 'reload schema';
