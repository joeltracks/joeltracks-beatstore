-- Fixture check for the isolated PostgreSQL copy; all rows roll back.
begin;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:='902d8ad0-b171-453f-be67-3b3d44968931';
  h text:=repeat('a',64);
  t uuid:=gen_random_uuid();
  items jsonb:=jsonb_build_array(jsonb_build_object('beatId',b,'tierId','basic'));
  v_owner uuid;
  v_session uuid := gen_random_uuid();
  v_owner_email text := 'seller@example.invalid';
  v_first_beat uuid := '902d8ad0-b171-453f-be67-3b3d44968931';
  v_second_beat uuid := '902d8ad0-b171-453f-be67-3b3d44968932';
  v_today date := (now() at time zone 'UTC')::date;
begin
  if current_database() <> 'jt_growth_local' then
    raise exception 'Run this check only in jt_growth_local';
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
  insert into jt_private.beat_assets(id,beat_id,kind,filename,content_type,byte_size,sha256,staging_key,final_key,status,is_current,verified_at)
    values(a,b,'mp3','transaction-test.mp3','audio/mpeg',100,repeat('0',64),'staging/transaction/'||a::text,'beats/'||b::text||'/'||a::text,'ready',true,now());

  perform public.jt_schedule_release(h,b,now()+interval '1 hour',jt_private.beat_snapshot(b),60,null);
  assert public.jt_publication_states(h)->b::text->>'scheduledAt' is not null;
  perform jt_private.release_due();
  assert not exists(select from jt_private.beat_publications where beat_id=b);
  perform public.jt_schedule_release(h,b,null,null,null,null);
  assert not exists(select from jt_private.release_schedule where beat_id=b);
  perform public.jt_schedule_release(h,b,now()+interval '1 hour',jt_private.beat_snapshot(b),60,null);
  update jt_private.beats set title='Changed' where id=b;
  update jt_private.release_schedule set due=now();
  perform jt_private.release_due();
  assert exists(select from jt_private.release_schedule where blocked);
  perform public.jt_schedule_release(h,b,now()+interval '1 hour',jt_private.beat_snapshot(b),60,null);
  update jt_private.release_schedule set due=now();
  perform jt_private.release_due();
  assert exists(select from jt_private.beat_publications where beat_id=b and is_published);
  assert not exists(select from jt_private.release_schedule);
  perform public.jt_record_listen(a,b,false,false,0,true);
  perform public.jt_record_listen(a,b,false,false,0,false);
  perform public.jt_record_listen(a,b,false,false,0,true);
  perform public.jt_record_listen(t,b,true,true,5,false);
  assert public.jt_seller_beat_trends(h,7,b)#>>'{rows,-1,skips}'='1';
  assert public.jt_seller_beat_trends(h,7,b)#>>'{rows,-1,skipStarts}'='2';
  assert public.jt_request_cart('test@example.invalid',items,h,h);
  perform public.jt_cart_action(h,'cancel');
  assert not exists(select from jt_private.cart_reminders);
  assert public.jt_request_cart('test@example.invalid',items,h,h);
  update jt_private.cart_reminders set ticket=t,ticket_at=now();
  assert public.jt_claim_cart(t,h) is null;
  update jt_private.cart_reminders set requested_at=now()-interval '25 hours';
  assert public.jt_claim_cart(t,h)->>'email'='test@example.invalid';
  assert public.jt_claim_cart(t,h) is null;
  assert public.jt_cart_action(h,'restore')=items;
  perform public.jt_cart_action(h,'unsubscribe');
  assert public.jt_request_cart('test@example.invalid',items,h,h);
  update jt_private.cart_reminders set requested_at=now()-interval '25 hours',ticket=t,ticket_at=now();
  assert public.jt_claim_cart(t,h) is null;
  assert not exists(select from jt_private.cart_reminders);
  assert public.jt_request_cart('paid@example.invalid',items,h,h);
  update jt_private.cart_reminders set requested_at=now()-interval '25 hours',ticket=t,ticket_at=now();
  insert into jt_private.orders(id,reference,buyer_email,status,currency,total_cents,provider_capture_id,paid_at)
    values(gen_random_uuid(),'JT-TEST-LOCAL','paid@example.invalid','paid','USD',5000,'cart-local',now());
  assert public.jt_claim_cart(t,h) is null;
end $$;
rollback;
