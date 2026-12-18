-- Fixture check for the isolated PostgreSQL copy; all rows roll back.
begin;
do $$
declare
  v_owner uuid;
  v_session uuid := gen_random_uuid();
  v_owner_email text := 'seller@example.invalid';
  v_first_beat uuid := '902d8ad0-b171-453f-be67-3b3d44968931';
  v_second_beat uuid := '902d8ad0-b171-453f-be67-3b3d44968932';
  v_today date := (now() at time zone 'UTC')::date;
  v_currency text;
  v_order uuid;
  v_quote uuid;
  v_total bigint;
  v_first_amount bigint;
  v_content_hash text := repeat('c',64);
begin
  if current_database() <> 'jt_beat_trends_local' then
    raise exception 'Run this check only in jt_beat_trends_local';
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

  insert into jt_private.beats (id,title,genre,bpm) values
    (v_first_beat,'Local trends beat one','R&B Beats',90),
    (v_second_beat,'Local trends beat two','Afro Beats',112);
  insert into jt_private.beat_publications (beat_id,version,snapshot,duration) values
    (v_first_beat,gen_random_uuid(),'{}',90),(v_second_beat,gen_random_uuid(),'{}',60);
  insert into jt_private.beat_activity_daily (beat_id,day,plays,favorites,cart) values
    (v_first_beat,v_today,8,2,1),(v_second_beat,v_today,5,1,3),
    (v_first_beat,v_today-7,4,0,0),(v_first_beat,v_today-59,2,0,0),
    (v_first_beat,v_today-60,99,0,0);

  foreach v_currency in array array['USD','KES'] loop
    v_order := gen_random_uuid();
    v_quote := gen_random_uuid();
    v_total := case when v_currency='USD' then 10000 else 125000 end;
    v_first_amount := case when v_currency='USD' then 6000 else 45000 end;
    insert into jt_private.orders (id,reference,buyer_email,status,currency,total_cents,provider_capture_id,paid_at)
    values (v_order,'TEST-'||v_order,'buyer@example.invalid','paid',v_currency,v_total,'local-only-'||v_order,now());
    insert into jt_private.checkout_quotes (id,intent_id,intent_hash,shopper_hash,snapshot,expires_at) values (
      v_quote,gen_random_uuid(),repeat('d',64),repeat('e',64),
      jsonb_build_object('contentHash',v_content_hash,'currency',v_currency,'totalCents',v_total,'items',jsonb_build_array(
        jsonb_build_object('beatId',v_first_beat,'totalCents',v_first_amount),
        jsonb_build_object('beatId',v_second_beat,'totalCents',v_total-v_first_amount))),now()+interval '5 minutes'
    );
    insert into jt_private.checkout_assents (quote_id,order_id,content_hash) values (v_quote,v_order,v_content_hash);
  end loop;
  insert into jt_private.orders (reference,buyer_email,status,currency,total_cents,provider_capture_id,paid_at) values
    ('TEST-LOCAL-LEGACY-USD','buyer@example.invalid','paid','USD',998,'local-only-legacy',now()),
    ('TEST-LOCAL-REFUND','buyer@example.invalid','refunded','USD',999900,'local-only-refund',now()),
    ('TEST-LOCAL-PENDING','buyer@example.invalid','pending','KES',999900,null,null);
end $$;

set local role service_role;
set local timezone to 'Pacific/Auckland';
do $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_first_beat uuid := '902d8ad0-b171-453f-be67-3b3d44968931';
  v_second_beat uuid := '902d8ad0-b171-453f-be67-3b3d44968932';
  v_play uuid := gen_random_uuid();
  v_yesterday uuid := gen_random_uuid();
  v_expired uuid := gen_random_uuid();
  v_hash text := repeat('a',64);
  v_report jsonb;
  v_row jsonb;
begin
  insert into jt_private.preview_listening_daily values (v_today-1,v_first_beat,1,0,0),(v_today-60,v_first_beat,1,0,0);
  insert into jt_private.preview_listening_receipts values
    (v_yesterday,v_first_beat,now()-interval '1 day',false,false),
    (v_expired,v_first_beat,now()-interval '3 days',false,false);

  perform public.jt_record_preview_listening(v_play,v_first_beat,false,false);
  perform public.jt_record_preview_listening(v_play,v_first_beat,true,false);
  perform public.jt_record_preview_listening(v_play,v_first_beat,true,true);
  perform public.jt_record_preview_listening(v_play,v_first_beat,false,false);
  perform public.jt_record_preview_listening(v_play,v_second_beat,true,true);
  perform public.jt_record_preview_listening(v_yesterday,v_first_beat,true,true);
  perform public.jt_record_preview_listening(gen_random_uuid(),v_second_beat,false,true);
  perform public.jt_record_preview_listening(gen_random_uuid(),gen_random_uuid(),true,true);

  v_report := public.jt_seller_beat_trends(v_hash,7,v_first_beat);
  assert jsonb_array_length(v_report->'rows')=14, 'two seven-day windows';
  assert v_report->'rows'->-1 = jsonb_build_object('day',v_today,'plays',8,'favorites',2,'cart',1,
    'usd',6000,'kes',45000,'listeningStarts',1,'reached30',1,'completed',1), 'per-beat paid amounts and idempotent milestones';
  assert (v_report->'rows'->6->>'plays')::integer=4, 'previous period';
  assert (v_report->'rows'->-2->>'completed')::integer=1, 'late milestone belongs to the original start day';

  v_report := public.jt_seller_beat_trends(v_hash,30,null);
  assert jsonb_array_length(v_report->'rows')=60, 'two thirty-day windows';
  assert (v_report->'rows'->0->>'plays')::integer=2, '60-day lower bound';
  v_row := v_report->'rows'->-1;
  assert v_row = jsonb_build_object('day',v_today,'plays',13,'favorites',3,'cart',4,
    'usd',10998,'kes',125000,'listeningStarts',2,'reached30',1,'completed',2), 'store sums, distinct currencies and paid orders only';
  assert not exists(select 1 from jt_private.preview_listening_receipts where id=v_expired), 'prune expired receipt';
  assert not exists(select 1 from jt_private.preview_listening_daily where day=v_today-60), 'prune expired listening totals';

  update jt_private.access_rate_limits set requests=300 where bucket='preview-listening:'||v_first_beat::text;
  perform public.jt_record_preview_listening(gen_random_uuid(),v_first_beat,true,true);
  assert (select starts from jt_private.preview_listening_daily where day=v_today and beat_id=v_first_beat)=1, 'limit accepted writes';

  begin
    perform public.jt_seller_beat_trends(repeat('b',64),7,null);
    raise exception 'Missing seller authorization';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.jt_seller_beat_trends(v_hash,90,null);
    raise exception 'Invalid period accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

reset role;
do $$
declare v_role text;
begin
  foreach v_role in array array['anon','authenticated'] loop
    assert not has_table_privilege(v_role,'jt_private.preview_listening_daily','select,insert,update,delete');
    assert not has_table_privilege(v_role,'jt_private.preview_listening_receipts','select,insert,update,delete');
    assert not has_function_privilege(v_role,'public.jt_record_preview_listening(uuid,uuid,boolean,boolean)','execute');
    assert not has_function_privilege(v_role,'public.jt_seller_beat_trends(text,integer,uuid)','execute');
  end loop;
end $$;
rollback;
select 'Local Beat Trends and Listening Depth checks passed' as result;
