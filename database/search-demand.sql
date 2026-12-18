-- Search demand stores daily counts, without sessions or visitor identifiers.
create table jt_private.search_demand_daily (
  day date not null,
  kind text not null check (kind in ('search','tag')),
  genre text not null check (genre in ('all','rnb','afro','trap')),
  term text not null check (char_length(term) between 2 and 56),
  events bigint not null check (events > 0),
  no_results bigint not null check (no_results between 0 and events and (kind='search' or no_results=0)),
  primary key (day,kind,genre,term)
);

create table jt_private.search_demand_event_ids (
  id uuid primary key,
  created_at timestamptz not null default now()
);
create index search_demand_event_ids_created_at on jt_private.search_demand_event_ids (created_at);

alter table jt_private.search_demand_daily enable row level security;
alter table jt_private.search_demand_event_ids enable row level security;
revoke all on jt_private.search_demand_daily, jt_private.search_demand_event_ids from public, anon, authenticated, service_role;
grant select, insert, update, delete on jt_private.search_demand_daily to service_role;
grant select, insert, delete on jt_private.search_demand_event_ids to service_role;

create function public.jt_record_search_demand(p_id uuid, p_kind text, p_term text, p_genre text, p_no_results boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_term text;
begin
  if p_id is null or p_kind is null or p_kind not in ('search','tag') or p_genre is null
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
  insert into jt_private.search_demand_event_ids (id) values (p_id) on conflict do nothing;
  if not found then return; end if;

  delete from jt_private.search_demand_daily where day < v_day - 29;
  insert into jt_private.search_demand_daily as daily (day,kind,genre,term,events,no_results)
  values (v_day,p_kind,p_genre,v_term,1,(p_kind='search' and p_no_results)::integer)
  on conflict (day,kind,genre,term) do update
    set events = daily.events + excluded.events, no_results = daily.no_results + excluded.no_results;
end $$;

create function public.jt_seller_search_demand(p_hash text, p_days integer, p_genre text)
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
    select kind, term, sum(events)::bigint as events, sum(no_results)::bigint as no_results
    from jt_private.search_demand_daily
    where day between v_day - (p_days - 1) and v_day and (p_genre='all' or genre=p_genre)
    group by kind, term
  ), queries as (
    select term,events as count from counts where kind='search' and events>=2 order by count desc,term limit 10
  ), missing as (
    select term,no_results as count from counts where kind='search' and no_results>=2 order by count desc,term limit 10
  ), tags as (
    select term,events as count from counts where kind='tag' order by count desc,term limit 10
  )
  select jsonb_build_object(
    'totals',jsonb_build_object(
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

revoke all on function public.jt_record_search_demand(uuid,text,text,text,boolean), public.jt_seller_search_demand(text,integer,text) from public, anon, authenticated;
grant execute on function public.jt_record_search_demand(uuid,text,text,text,boolean), public.jt_seller_search_demand(text,integer,text) to service_role;

notify pgrst, 'reload schema';
