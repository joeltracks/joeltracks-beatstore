-- Run only in the isolated USD PayPal sandbox. Every fixture change rolls back.
\set ON_ERROR_STOP on
begin;
set local role service_role;

do $$
declare
  shopper text := repeat('f',64);
  digest text := repeat('e',64);
  beat uuid := '10000000-0000-4000-8000-000000000001';
  quote_id uuid := gen_random_uuid();
  order_ref text := 'JT-' || replace(gen_random_uuid()::text,'-','');
  pp_ref text := 'JT-PP-' || replace(gen_random_uuid()::text,'-','');
  pp_order text := upper(replace(gen_random_uuid()::text,'-',''));
  pp_capture text := upper(replace(gen_random_uuid()::text,'-',''));
  event_id text := 'WH-' || gen_random_uuid()::text;
  refund_id text := 'WH-' || gen_random_uuid()::text;
  fixture_order_id uuid;
  line jsonb;
  event jsonb;
  refund jsonb;
  paid jsonb;
  disposition text;
  price bigint;
  seen_at timestamptz := clock_timestamp();
begin
  if has_function_privilege('anon','public.jt_checkout_record_paypal_event(jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.jt_checkout_finish_paypal_event(text,text,text,jsonb)','EXECUTE')
     or has_table_privilege('authenticated','jt_private.checkout_paypal_events','SELECT')
    then raise exception 'A browser role can access PayPal event records'; end if;
  line := public.jt_checkout_quote_sources(jsonb_build_array(jsonb_build_object('beatId',beat,'tierId','basic')))->'items'->0;
  price := (line->>'priceCents')::bigint;
  if price is null then raise exception 'The synthetic beat must be available'; end if;
  line := line || jsonb_build_object('discountCents',0,'totalCents',price);
  perform public.jt_checkout_save_quote(shopper,gen_random_uuid(),digest,jsonb_build_object(
    'id',quote_id,'buyer',jsonb_build_object('name','PayPal webhook fixture','email','webhook-fixture@example.invalid'),
    'currency','USD','pricingVersion','synthetic-test','items',jsonb_build_array(line),
    'subtotalCents',price,'discountCents',0,'totalCents',price,
    'expiresAt',clock_timestamp()+interval '5 minutes','contentHash',digest));
  perform public.jt_checkout_accept_quote(shopper,quote_id,digest,order_ref,now());
  select id into strict fixture_order_id from jt_private.orders where reference=order_ref;
  perform public.jt_checkout_reserve_paypal(shopper,order_ref,pp_ref);
  perform public.jt_checkout_save_paypal_order(pp_ref,pp_order,'https://www.sandbox.paypal.com/checkoutnow?token='||pp_order);
  event := jsonb_build_object('id',event_id,'type','CHECKOUT.ORDER.APPROVED','orderId',pp_order,'occurredAt',seen_at);
  disposition := public.jt_checkout_record_paypal_event(event);
  if disposition <> 'pending' or
     public.jt_checkout_paypal_attempt_for_event(event_id)->>'reference' is distinct from pp_ref
    then raise exception 'Event is not linked to the expected payment'; end if;
  if not public.jt_checkout_claim_paypal_event_capture(pp_ref,pp_order)
     or public.jt_checkout_claim_paypal_capture(shopper,pp_ref,pp_order)
     or public.jt_checkout_claim_paypal_event_capture(pp_ref,pp_order)
    then raise exception 'Capture claim was not shared across browser and webhook'; end if;

  paid := jsonb_build_object('status','paid','providerStatus','COMPLETED',
    'providerOrderId',pp_order,'captureId',pp_capture,'paidAt',seen_at);
  perform public.jt_checkout_finish_paypal_event(event_id,'processed',pp_ref,paid);
  perform public.jt_checkout_finish_paypal_event(event_id,'processed',pp_ref,paid);
  if public.jt_checkout_record_paypal_event(event)<>'processed' then raise exception 'Replay was not recognized'; end if;
  begin
    perform public.jt_checkout_record_paypal_event(event || jsonb_build_object('orderId','OTHERORDER000'));
    raise exception 'Changed event identity was accepted';
  exception when raise_exception then
    if sqlerrm<>'CHECKOUT_EVENT_CONFLICT' then raise; end if;
  end;
  refund := jsonb_build_object('id',refund_id,'type','PAYMENT.CAPTURE.REFUNDED','captureId',pp_capture,'occurredAt',seen_at);
  perform public.jt_checkout_record_paypal_event(refund);
  if public.jt_checkout_paypal_attempt_for_event(refund_id)->>'reference' is distinct from pp_ref
    then raise exception 'Refund did not map to the capture'; end if;
  perform public.jt_checkout_finish_paypal_event(refund_id,'review',pp_ref);
  if public.jt_checkout_record_paypal_event(refund)<>'review' then raise exception 'Refund was not held for review'; end if;
  if (select status from jt_private.orders where id=fixture_order_id)<>'paid' or
     (select count(*) from jt_private.order_files f where f.order_id=fixture_order_id)<>1 or
     (select count(*) from jt_private.checkout_fulfillment_outbox j where j.order_id=fixture_order_id)<>1
    then raise exception 'Invalid fulfillment after replay'; end if;
  raise notice 'Webhook ledger, shared capture claim, one entitlement, one fulfillment job, and refund review passed';
end $$;

rollback;
