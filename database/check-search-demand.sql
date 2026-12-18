-- Run in the isolated local Search Demand database. Fixtures roll back.
begin;
do $$
declare
  v_owner uuid;
  v_owner_email text := 'seller@example.invalid';
  v_session uuid := gen_random_uuid();
begin
  if current_database() <> 'jt_search_demand_local' then
    raise exception 'Run this check only in jt_search_demand_local';
  end if;
  select id into v_owner from auth.users where lower(email)=v_owner_email limit 1;
  if v_owner is null then
    v_owner := gen_random_uuid();
    insert into auth.users (id,email,email_confirmed_at) values (v_owner,v_owner_email,now());
  else
    update auth.users set email_confirmed_at=now() where id=v_owner;
  end if;
  insert into auth.sessions (id,user_id) values (v_session,v_owner);
  insert into jt_private.seller_identity (singleton,user_id,email,enabled)
  values (true,v_owner,v_owner_email,true)
  on conflict (singleton) do update set user_id=excluded.user_id,email=excluded.email,enabled=true;
  insert into jt_private.seller_sessions (token_hash,user_id,auth_session_id,payload,mfa,expires_at)
  values (repeat('a',64),v_owner,v_session,'{}',true,now()+interval '10 minutes');
end $$;

set local role service_role;
set local timezone to 'Pacific/Auckland';

do $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_hash text := repeat('a',64);
  v_id uuid := gen_random_uuid();
  v_expired uuid := gen_random_uuid();
  v_report jsonb;
begin
  v_report := public.jt_seller_search_demand(v_hash,7,'all');
  assert v_report = '{"totals":{"searches":0,"noResults":0,"tags":0},"queries":[],"missing":[],"tags":[]}'::jsonb, 'empty chart shape';

  insert into jt_private.search_demand_daily values
    (v_day-10,'search','afro','older query',2,2),
    (v_day-30,'search','afro','expired query',2,2);
  insert into jt_private.search_demand_event_ids values (v_expired,now()-interval '3 days');

  perform public.jt_record_search_demand(v_id,'search','  Neo   Soul ','rnb',true);
  perform public.jt_record_search_demand(v_id,'search','Neo Soul','rnb',false);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','Neo Soul','rnb',true);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','Neo Soul','afro',false);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','Quiet drums','afro',true);
  perform public.jt_record_search_demand(gen_random_uuid(),'tag','808','afro',true);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','contact@example.test','afro',false);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','123 456 7890','afro',false);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','https://example.test','afro',true);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','long query','other',true);

  v_report := public.jt_seller_search_demand(v_hash,7,'all');
  assert v_report->'totals' = '{"searches":4,"noResults":3,"tags":1}'::jsonb, 'dedupe and filter unsafe input';
  assert v_report->'queries' = '[{"term":"neo soul","count":3}]'::jsonb, 'normalize, aggregate across categories and hide single searches';
  assert v_report->'missing' = '[{"term":"neo soul","count":2}]'::jsonb, 'hide single zero-result searches';
  assert v_report->'tags' = '[{"term":"808","count":1}]'::jsonb, 'count tags separately';

  v_report := public.jt_seller_search_demand(v_hash,7,'afro');
  assert v_report->'totals' = '{"searches":2,"noResults":1,"tags":1}'::jsonb, 'category filter';
  assert v_report->'queries' = '[]'::jsonb, 'search threshold within selected category';
  v_report := public.jt_seller_search_demand(v_hash,30,'afro');
  assert v_report->'totals' = '{"searches":4,"noResults":3,"tags":1}'::jsonb, '30-day window';
  assert v_report->'missing' = '[{"term":"older query","count":2}]'::jsonb, '30-day zero-result ranking';
  assert not exists(select 1 from jt_private.search_demand_daily where term='expired query'), 'prune expired counts';
  assert not exists(select 1 from jt_private.search_demand_event_ids where id=v_expired), 'prune expired dedupe IDs';

  begin
    perform public.jt_seller_search_demand(repeat('b',64),7,'all');
    raise exception 'Missing seller authorization';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.jt_seller_search_demand(v_hash,60,'all');
    raise exception 'Invalid filters accepted';
  exception when invalid_parameter_value then null;
  end;

  update jt_private.access_rate_limits set requests=300 where bucket='search-demand:global';
  perform public.jt_record_search_demand(gen_random_uuid(),'search','rate check','afro',true);
  assert not exists(select 1 from jt_private.search_demand_daily where term='rate check'), 'bounded writes';
end $$;

reset role;
do $$
declare
  v_role text;
begin
  foreach v_role in array array['anon','authenticated'] loop
    assert not has_table_privilege(v_role,'jt_private.search_demand_daily','select,insert,update,delete');
    assert not has_table_privilege(v_role,'jt_private.search_demand_event_ids','select,insert,update,delete');
    assert not has_function_privilege(v_role,'public.jt_record_search_demand(uuid,text,text,text,boolean)','execute');
    assert not has_function_privilege(v_role,'public.jt_seller_search_demand(text,integer,text)','execute');
  end loop;
end $$;

rollback;
select 'Local Search Demand checks passed' as result;
