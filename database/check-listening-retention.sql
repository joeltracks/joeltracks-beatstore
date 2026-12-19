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
begin
  if current_database() <> 'jt_retention_local' then
    raise exception 'Run this check only in jt_retention_local';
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
  perform public.jt_record_preview_listening(gen_random_uuid(),v_first_beat,true,true);
  perform public.jt_record_preview_depth(v_session,v_first_beat,false,false,0);
  perform public.jt_record_preview_depth(v_session,v_first_beat,true,false,3);
  perform public.jt_record_preview_depth(v_session,v_first_beat,false,false,1);
  perform public.jt_record_preview_depth(v_session,v_first_beat,true,false,3);
  perform public.jt_record_preview_depth(v_first_beat,v_first_beat,true,true,5);
  perform public.jt_record_preview_depth(v_first_beat,v_first_beat,true,true,5);
  perform public.jt_record_search_demand(gen_random_uuid(),'search','older','all',false);
  perform public.jt_record_search_outcome(v_session,'search','keys','trap',false,false);
  perform public.jt_record_search_outcome(v_session,'search','keys','trap',false,true);
  perform public.jt_record_search_outcome(v_session,'search','keys','trap',false,true);
  perform public.jt_record_search_outcome(v_first_beat,'search','keys','trap',false,true);
  perform public.jt_record_search_outcome(v_first_beat,'search','keys','trap',false,false);
  perform public.jt_record_search_outcome(v_second_beat,'search','nothing','all',true,false);
  perform public.jt_record_search_outcome(v_second_beat,'search','nothing','all',false,true);
  perform public.jt_record_search_outcome(gen_random_uuid(),'tag','tag','all',false,true);
end $$;
set local role service_role;
do $$
declare
  v_row jsonb := public.jt_seller_beat_trends(repeat('a',64),7,null)#>'{rows,-1}';
  v_report jsonb := public.jt_seller_search_demand(repeat('a',64),30,'all');
begin
  if v_row->'retention' is distinct from '[2,2,2,2,1,1]'::jsonb or v_row->>'listeningStarts'<>'3'
    then raise exception 'Bad retention %',v_row; end if;
  if v_report->'totals' is distinct from '{"measured":3,"converted":2,"searches":4,"tags":1,"noResults":1}'::jsonb
    or v_report#>>'{queries,0,converted}' is distinct from '2'
    then raise exception 'Bad conversion %',v_report; end if;
end $$;
rollback;
