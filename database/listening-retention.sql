-- New denominators keep older clients and historical days out of conversion rates.
alter table jt_private.preview_listening_receipts add column depth smallint check (depth between 0 and 5);
alter table jt_private.preview_listening_daily
  add column measured bigint not null default 0,
  add column heard10 bigint not null default 0,
  add column heard25 bigint not null default 0,
  add column heard50 bigint not null default 0,
  add column heard75 bigint not null default 0,
  add column finished bigint not null default 0,
  add check (starts>=measured and measured>=heard10 and heard10>=heard25 and heard25>=heard50 and heard50>=heard75 and heard75>=finished and finished>=0);

alter table jt_private.search_demand_daily
  add column measured bigint not null default 0,
  add column converted bigint not null default 0,
  add check (events>=measured and measured>=converted and converted>=0);
alter table jt_private.search_demand_event_ids
  add column search_term text, add column category text, add column converted boolean not null default false;
grant update(converted) on jt_private.search_demand_event_ids to service_role;

create function public.jt_record_preview_depth(p_id uuid, p_beat uuid, p_reached_30 boolean, p_completed boolean, p_depth integer)
returns void language plpgsql security invoker set search_path='' as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_receipt jt_private.preview_listening_receipts%rowtype;
  v_new_30 boolean;
  v_new_completion boolean;
begin
  if p_depth is null or p_depth not between 0 and 5 or (p_depth=5)<>p_completed or p_id is null or p_beat is null or p_reached_30 is null or p_completed is null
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

  insert into jt_private.preview_listening_receipts (id,beat_id,reached_30,completed,depth)
  values (p_id,p_beat,p_reached_30,p_completed,p_depth) on conflict do nothing;
  if found then
    insert into jt_private.preview_listening_daily as daily (day,beat_id,starts,reached_30,completed,measured,heard10,heard25,heard50,heard75,finished)
    values (v_day,p_beat,1,p_reached_30::integer,p_completed::integer,1,(p_depth>=1)::int,(p_depth>=2)::int,(p_depth>=3)::int,(p_depth>=4)::int,(p_depth>=5)::int)
    on conflict (beat_id,day) do update set
      starts=daily.starts+1, reached_30=daily.reached_30+excluded.reached_30, completed=daily.completed+excluded.completed,
      measured=daily.measured+excluded.measured,
      heard10=daily.heard10+excluded.heard10,
      heard25=daily.heard25+excluded.heard25,
      heard50=daily.heard50+excluded.heard50,
      heard75=daily.heard75+excluded.heard75,
      finished=daily.finished+excluded.finished;
    return;
  end if;

  select * into v_receipt from jt_private.preview_listening_receipts where id=p_id for update;
  if not found or v_receipt.beat_id<>p_beat or v_receipt.depth is null then return; end if;
  v_new_30 := p_reached_30 and not v_receipt.reached_30;
  v_new_completion := p_completed and not v_receipt.completed;
  if not (v_new_30 or v_new_completion or p_depth>v_receipt.depth) then return; end if;

  update jt_private.preview_listening_receipts set
    depth=greatest(depth,p_depth), reached_30=reached_30 or p_reached_30, completed=completed or p_completed where id=p_id;
  update jt_private.preview_listening_daily set
    reached_30=reached_30+v_new_30::integer, completed=completed+v_new_completion::integer,
    heard10=heard10+(v_receipt.depth<1 and p_depth>=1)::int,
    heard25=heard25+(v_receipt.depth<2 and p_depth>=2)::int,
    heard50=heard50+(v_receipt.depth<3 and p_depth>=3)::int,
    heard75=heard75+(v_receipt.depth<4 and p_depth>=4)::int,
    finished=finished+(v_receipt.depth<5 and p_depth>=5)::int
    where beat_id=p_beat and day=(v_receipt.created_at at time zone 'UTC')::date;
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
      sum(measured) as measured, sum(heard10) as heard10, sum(heard25) as heard25, sum(heard50) as heard50, sum(heard75) as heard75, sum(finished) as finished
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
    'retention',jsonb_build_array(coalesce(l.measured,0),coalesce(l.heard10,0),coalesce(l.heard25,0),coalesce(l.heard50,0),coalesce(l.heard75,0),coalesce(l.finished,0))
  ) order by d.day)) into v_report
  from dates d left join actions a using (day) left join listening l using (day) left join revenue r using (day);
  return v_report;
end $$;

create function public.jt_record_search_outcome(p_id uuid, p_kind text, p_term text, p_genre text, p_no_results boolean,p_played boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_term text;
begin
  if p_played is null or p_id is null or p_kind is null or p_kind not in ('search','tag') or p_genre is null
     or p_genre not in ('all','rnb','afro','trap') or p_term is null or char_length(p_term)>112
     or p_no_results is null then
    return;
  end if;

  v_term := lower(ltrim(btrim(regexp_replace(normalize(p_term, NFKC), '[[:space:]]+', ' ', 'g')), '#'));
  if char_length(v_term) not between 2 and 56 or cardinality(string_to_array(v_term,' ')) > 6
     or v_term !~ '^[[:alnum:]]+([ &''’-]+[[:alnum:]]+)*$'
     or char_length(regexp_replace(v_term, '[^[:digit:]]', '', 'g')) > 6 then
    return;
  end if;

  if not jt_private.allow_access_request('search-demand:global',300) then
    return;
  end if;

  delete from jt_private.search_demand_event_ids where created_at < now() - interval '2 days';
  -- A quick play can arrive before its search. Either event can insert the same receipt.
  p_played := p_played and p_kind='search' and not p_no_results;
  insert into jt_private.search_demand_event_ids (id,search_term,category,converted)
    values (p_id,case when p_kind='search' and not p_no_results then v_term end,p_genre,p_played)
    on conflict do nothing;
  if not found then
    if p_played then
      update jt_private.search_demand_event_ids set converted=true
        where id=p_id and search_term=v_term and category=p_genre and not converted
          and created_at>=now()-interval '10 minutes'
        returning (created_at at time zone 'UTC')::date into v_day;
      if found then
        update jt_private.search_demand_daily set converted=converted+1
          where day=v_day and genre=p_genre and term=v_term and kind='search';
      end if;
    end if;
    return;
  end if;

  delete from jt_private.search_demand_daily where day < v_day - 29;
  insert into jt_private.search_demand_daily as daily (day,kind,genre,term,events,no_results,measured,converted)
  values (v_day,p_kind,p_genre,v_term,1,(p_kind='search' and p_no_results)::integer,(p_kind='search')::int,p_played::int)
  on conflict (day,kind,genre,term) do update
    set events = daily.events + excluded.events, no_results = daily.no_results + excluded.no_results,
        measured=daily.measured+excluded.measured, converted=daily.converted+excluded.converted;
end $$;

create or replace function public.jt_seller_search_demand(p_hash text, p_days integer, p_genre text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_report jsonb;
begin
  perform jt_private.require_seller(p_hash);
  if p_days is null or p_days not in (7,30) or p_genre is null or p_genre not in ('all','rnb','afro','trap') then
    raise exception 'Invalid search demand filters' using errcode='22023';
  end if;

  with counts as (
    select kind, term, sum(events)::bigint as events, sum(no_results)::bigint as no_results,
      sum(measured) as measured,sum(converted) as converted
    from jt_private.search_demand_daily
    where day between v_day - (p_days - 1) and v_day and (p_genre='all' or genre=p_genre)
    group by kind, term
  ), queries as (
    select term,events as count,measured,converted from counts where kind='search' and events>=2 order by count desc,term limit 10
  ), missing as (
    select term,no_results as count from counts where kind='search' and no_results>=2 order by count desc,term limit 10
  ), tags as (
    select term,events as count from counts where kind='tag' order by count desc,term limit 10
  )
  select jsonb_build_object(
    'totals',jsonb_build_object(
      'measured',coalesce(sum(measured),0),'converted',coalesce(sum(converted),0),
      'searches',coalesce(sum(events) filter (where kind='search'),0),
      'noResults',coalesce(sum(no_results),0),
      'tags',coalesce(sum(events) filter (where kind='tag'),0)
    ),
    'queries',(select coalesce(jsonb_agg(to_jsonb(queries) order by count desc,term),'[]'::jsonb) from queries),
    'missing',(select coalesce(jsonb_agg(to_jsonb(missing) order by count desc,term),'[]'::jsonb) from missing),
    'tags',(select coalesce(jsonb_agg(to_jsonb(tags) order by count desc,term),'[]'::jsonb) from tags)
  ) into v_report from counts;
  return v_report;
end $$;

revoke all on function public.jt_record_search_outcome(uuid,text,text,text,boolean,boolean), public.jt_record_preview_depth(uuid,uuid,boolean,boolean,integer) from public, anon, authenticated;
grant execute on function public.jt_record_search_outcome(uuid,text,text,text,boolean,boolean), public.jt_record_preview_depth(uuid,uuid,boolean,boolean,integer) to service_role;
notify pgrst, 'reload schema';
