-- Local test database only. Roll back all fixtures and the session stub.
begin;
do $$ begin
 if has_function_privilege('anon','public.jt_audience(text)','execute') then raise exception 'Public access'; end if;
 begin
 perform public.jt_audience('invalid');
 raise exception 'Invalid seller accepted';
 exception when insufficient_privilege then null; end;
end $$;
create or replace function jt_private.require_seller(p_hash text) returns void
language plpgsql as $$ begin if p_hash <> 'test' then raise exception 'Invalid seller'; end if; end $$;
insert into jt_private.marketing_subscribers(email,confirmation_hash,unsubscribe_hash,confirmed_at)
select 'audience'||n||'@example.invalid',repeat(md5(n::text||'audience'),2),repeat(md5(n::text||'withdraw'),2),
case when n<3 then now() end from generate_series(1,3)n;
insert into jt_private.welcome_coupons(email,code_hash) values('audience1@example.invalid',repeat(md5('audience-code'),2));
insert into jt_private.orders(reference,buyer_email,status,currency,total_cents,provider_capture_id,paid_at)
values('JT-AUDIENCE-TEST','Audience1@example.invalid','paid','KES',5000,'audience-test',clock_timestamp());
set local role service_role;
do $$
declare id uuid:=gen_random_uuid(); n int; report jsonb; recipient jsonb;
begin
 report:=public.jt_audience('test');
 assert report->'leads' @> '[{"email":"audience1@example.invalid","converted":true}]';
 assert report->'orders' @> '[{"reference":"JT-AUDIENCE-TEST","cents":5000}]';
 select count(*) into n from jt_private.active_marketing_subscribers;
 assert public.jt_campaign_start('test',id,'Test','Mock',n);
 assert not public.jt_campaign_start('test',id,'Test','Mock',n);
 assert not exists(select from jt_private.campaign_deliveries where campaign_id=id and email='audience3@example.invalid');
 perform public.jt_unsubscribe_marketing(repeat(md5('2withdraw'),2));
 recipient:=public.jt_campaign_next('test',id,'test-only');
 assert recipient is not null and recipient->>'email'<>'audience2@example.invalid';
 perform public.jt_campaign_finish('test-only',true);
 assert public.jt_campaign_unsubscribe('test-only');
 assert not public.jt_campaign_unsubscribe('test-only');
 assert public.jt_audience('test')->'campaigns' @> '[{"sent":1,"skipped":1}]';
end $$;
rollback;
