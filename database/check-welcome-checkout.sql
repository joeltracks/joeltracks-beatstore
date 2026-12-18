-- The two existing $50 Basic beats are synthetic checkout fixtures. Roll back all test writes.
\set ON_ERROR_STOP on
begin;
set local role service_role;

do $$
declare
  buyer text:=gen_random_uuid()::text||'@example.test';
  code text:=repeat('7',64);
  shopper text:=repeat('a',64);
  digest text:=repeat('b',64);
  quote_id uuid:=gen_random_uuid();
  competing_id uuid:=gen_random_uuid();
  order_ref text:='JT-'||replace(gen_random_uuid()::text,'-','');
  competing_ref text:='JT-'||replace(gen_random_uuid()::text,'-','');
  payment_ref text:='JT-PS-'||replace(gen_random_uuid()::text,'-','');
  competitor_payment text:='JT-PS-'||replace(gen_random_uuid()::text,'-','');
  fixture_lines jsonb;
  sources jsonb;
  q jsonb;
  payment jsonb;
  purchased_order_id uuid;
  provider_id text:=(extract(epoch from clock_timestamp())*1000)::bigint::text;
begin
  assert not has_function_privilege('anon','public.jt_checkout_save_welcome_quote(text,uuid,text,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.jt_can_use_welcome_coupon(text,text)','execute');
  sources:=public.jt_checkout_quote_sources('[
    {"beatId":"10000000-0000-4000-8000-000000004101","tierId":"basic"},
    {"beatId":"10000000-0000-4000-8000-000000004102","tierId":"basic"}
  ]'::jsonb);
  assert jsonb_array_length(sources->'items')=2;
  assert (sources->'items'->0->>'priceCents')::bigint=5000;
  assert (sources->'items'->1->>'priceCents')::bigint=5000;
  fixture_lines:=jsonb_build_array(
    (sources->'items'->0)||'{"discountCents":1813,"totalCents":3187}'::jsonb,
    (sources->'items'->1)||'{"discountCents":1812,"totalCents":3188}'::jsonb);
  q:=jsonb_build_object('id',quote_id,'buyer',jsonb_build_object('name','Welcome coupon fixture','email',buyer),
    'currency',sources->>'currency','pricingVersion',sources->>'pricingVersion','items',fixture_lines,
    'subtotalCents',10000,'discountCents',3625,'totalCents',6375,'welcomeDiscountCents',2125,
    'welcomeCouponHash',code,'contentHash',digest,'expiresAt',clock_timestamp()+interval '4 minutes');
  assert public.jt_issue_welcome_coupon(buyer,code);
  assert public.jt_can_use_welcome_coupon(buyer,code);
  assert not public.jt_can_use_welcome_coupon('different@example.test',code);
  begin
    perform public.jt_checkout_save_welcome_quote(shopper,gen_random_uuid(),digest,q||'{"totalCents":1}'::jsonb);
    raise exception 'Tampered coupon total was accepted';
  exception when raise_exception then if sqlerrm<>'CHECKOUT_STALE' then raise; end if; end;

  perform public.jt_checkout_save_welcome_quote(shopper,gen_random_uuid(),digest,q);
  perform public.jt_checkout_accept_quote(shopper,quote_id,digest,order_ref,now());
  perform public.jt_checkout_save_welcome_quote(shopper,gen_random_uuid(),digest,q||jsonb_build_object('id',competing_id));
  perform public.jt_checkout_accept_quote(shopper,competing_id,digest,competing_ref,now());
  payment:=public.jt_checkout_reserve_attempt(shopper,order_ref,payment_ref,now());
  assert payment->>'initialize'='true' and (payment->'attempt'->'order'->>'totalCents')::bigint=6375;
  assert public.jt_checkout_reserve_attempt(shopper,order_ref,competitor_payment,now())->>'initialize'='false';
  begin
    perform public.jt_checkout_reserve_attempt(shopper,competing_ref,competitor_payment,now());
    raise exception 'The same coupon started a second payment';
  exception when raise_exception then if sqlerrm<>'WELCOME_COUPON_UNAVAILABLE' then raise; end if; end;

  perform public.jt_checkout_save_authorization_url(payment_ref,'https://checkout.paystack.com/local-welcome-test');
  payment:=public.jt_checkout_apply_observation(payment_ref,jsonb_build_object(
    'status','paid','providerDomain','test','providerStatus','success','providerTransactionId',provider_id,
    'checkedAt',clock_timestamp(),'paidAt',clock_timestamp()));
  assert payment->>'status'='paid', 'The synthetic provider verification should settle the discounted order';
  select o.id into strict purchased_order_id from jt_private.orders o where reference=order_ref;
  assert (select count(*) from jt_private.order_files f where f.order_id=purchased_order_id)=2;
  assert not public.jt_can_use_welcome_coupon(buyer,code);
  assert not public.jt_issue_welcome_coupon(buyer,code);
end $$;

rollback;
