-- Isolated PostgreSQL test only. Requires empty checkout tables and a $50 Basic license.
\set ON_ERROR_STOP on
begin;

insert into jt_private.beats(id,title,genre,bpm,musical_key,tags)
values ('10000000-0000-4000-8000-000000000001','Local test beat','R&B Beats',90,'A min','[]');

insert into jt_private.beat_assets(id,beat_id,kind,filename,content_type,byte_size,sha256,staging_key,final_key,status,is_current,verified_at)
values ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',
  'mp3','local-test.mp3','audio/mpeg',100,repeat('f',64),'staging/local-test',
  'beats/10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001','ready',true,now());

insert into jt_private.beat_publications(beat_id,version,snapshot,duration)
select id,'30000000-0000-4000-8000-000000000001',jt_private.beat_snapshot(id),30
from jt_private.beats where id='10000000-0000-4000-8000-000000000001';

insert into jt_private.checkout_policy(enabled,currency,pricing_version,quote_lifetime_seconds)
values (true,'USD','synthetic-test',300);

insert into jt_private.checkout_license_terms(pricing_version,tier_id,license_version,template_version,agreement,price_cents)
select 'synthetic-test','basic',version,'synthetic-test','Synthetic test fixture. No license is granted.',5000
from jt_private.store_settings where key='license.basic';


-- Two equal USD prices test the 15% allocation and a fractional-cent FX conversion.
do $$
declare
  other uuid := '10000000-0000-4000-8000-000000000002';
  asset uuid := '20000000-0000-4000-8000-000000000002';
begin
  insert into jt_private.beats(id,title,genre,bpm,musical_key,tags)
    values(other,'Second beat','R&B Beats',92,'A min','[]');
  insert into jt_private.beat_assets(id,beat_id,kind,filename,content_type,byte_size,sha256,staging_key,final_key,status,is_current,verified_at)
    values(asset,other,'mp3','other.mp3','audio/mpeg',100,repeat('e',64),'staging/second',
      'beats/'||other||'/'||asset,'ready',true,now());
  insert into jt_private.beat_publications(beat_id,version,snapshot,duration)
    values(other,gen_random_uuid(),jt_private.beat_snapshot(other),30);
end $$;

set local role service_role;
do $$
declare
  lines jsonb;
  q jsonb;
begin
  if not public.jt_checkout_sales_ready() or not public.jt_allow_checkout_request(repeat('a',64))
    then raise exception 'Sales readiness or rate limit unavailable'; end if;
  lines := public.jt_checkout_quote_sources('[
    {"beatId":"10000000-0000-4000-8000-000000000001","tierId":"basic"},
    {"beatId":"10000000-0000-4000-8000-000000000002","tierId":"basic"}
  ]'::jsonb)->'items';
  q := jsonb_build_object('pricingVersion','synthetic-test','currency','KES','expiresAt',clock_timestamp()+interval '4 minutes',
    'fx',jsonb_build_object('date',current_date,'source','Frankfurter','rateMicros',130067890,
      'subtotalCents',10000,'discountCents',1500,'totalCents',8500),
    'subtotalCents',1300679,'discountCents',195102,'totalCents',1105577,
    'items',jsonb_build_array(
       (lines->0) || '{"priceCents":650339,"discountCents":97550,"totalCents":552789}'::jsonb,
       (lines->1) || '{"priceCents":650340,"discountCents":97552,"totalCents":552788}'::jsonb));
  perform jt_private.checkout_require_current(q);
  begin
    perform jt_private.checkout_require_current(jsonb_set(q,'{fx,rateMicros}','130000000'));
    raise exception 'Mismatched FX amount accepted';
  exception when raise_exception then if sqlerrm <> 'CHECKOUT_STALE' then raise; end if; end;
  begin
    perform jt_private.checkout_require_current(q || jsonb_build_object('expiresAt',clock_timestamp()-interval '1 second'));
    raise exception 'Expired quote accepted';
  exception when raise_exception then if sqlerrm <> 'CHECKOUT_STALE' then raise; end if; end;
end $$;


do $$
declare
  beat uuid := '10000000-0000-4000-8000-000000000001';
  shopper text := repeat('a',64);
  digest text := repeat('b',64);
  item jsonb;
  q jsonb;
  quote_id uuid;
  intent_id uuid;
  order_ref text;
  payment_ref text;
  provider_id text;
  event jsonb;
  event_key text;
  o jsonb;
  a jsonb;
  existing_order_id uuid;
  outcome text;
begin
  if has_function_privilege('anon','public.jt_checkout_quote_sources(jsonb)','execute')
    or has_function_privilege('authenticated','public.jt_checkout_quote_sources(jsonb)','execute')
  then raise exception 'Unexpected browser access'; end if;

  item := public.jt_checkout_quote_sources(jsonb_build_array(jsonb_build_object('beatId',beat,'tierId','basic')))->'items'->0;
  if item->>'priceCents' is distinct from '5000' then raise exception 'Fixture quote source missing: %', item; end if;
  item := item || jsonb_build_object('priceCents',650300,'discountCents',0,'totalCents',650300);

  foreach outcome in array array['paid','failed','review','abandoned'] loop
    intent_id := gen_random_uuid();
    quote_id := gen_random_uuid();
    order_ref := 'JT-' || replace(gen_random_uuid()::text,'-','');
    payment_ref := 'JT-PS-' || replace(gen_random_uuid()::text,'-','');
    provider_id := case outcome when 'paid' then '101' when 'failed' then '102' when 'review' then '103' else '104' end;

    q := public.jt_checkout_save_quote(shopper,intent_id,digest,jsonb_build_object(
      'id',quote_id,'buyer',jsonb_build_object('name','Synthetic buyer','email','buyer@example.invalid'),
      'currency','KES','pricingVersion','synthetic-test','items',jsonb_build_array(item),
      'fx',jsonb_build_object('source','Frankfurter','date',current_date,'rateMicros',130060000,'subtotalCents',5000,'discountCents',0,'totalCents',5000),
      'subtotalCents',650300,'discountCents',0,'totalCents',650300,'expiresAt',clock_timestamp()+interval '4 minutes',
      'contentHash',digest));
    if public.jt_checkout_quote_for_intent(shopper,intent_id,digest) is distinct from q then
      raise exception 'Quote retry changed its snapshot';
    end if;
    begin
      perform jt_private.checkout_require_current(q || '{"totalCents":1}'::jsonb);
      raise exception 'Wrong amount accepted';
    exception when raise_exception then if sqlerrm <> 'CHECKOUT_STALE' then raise; end if; end;
    o := public.jt_checkout_accept_quote(shopper,quote_id,digest,order_ref,now());
    if o->>'reference' is distinct from order_ref or o->>'status' is distinct from 'pending'
      then raise exception 'Order creation failed: %',o; end if;
    if public.jt_checkout_accept_quote(shopper,quote_id,digest,order_ref,now()) is distinct from o
      then raise exception 'Duplicate assent created a different order'; end if;
    select id into strict existing_order_id from jt_private.orders where reference=order_ref;

    a := public.jt_checkout_reserve_attempt(shopper,order_ref,payment_ref,now());
    if a->>'initialize' is distinct from 'true' or a->'attempt'->>'reference' is distinct from payment_ref
      then raise exception 'Initial payment reservation failed: %',a; end if;
    a := public.jt_checkout_reserve_attempt(shopper,order_ref,payment_ref,now());
    if a->>'initialize' is distinct from 'false' then raise exception 'Duplicate initialization'; end if;
    if public.jt_checkout_shopper_attempt(repeat('c',64),payment_ref) is not null
      then raise exception 'Unrelated shopper could read payment'; end if;
    if not public.jt_checkout_claim_shopper_verification(shopper,payment_ref,now())
      or public.jt_checkout_claim_shopper_verification(shopper,payment_ref,now())
      then raise exception 'Verification cooldown failed'; end if;
    a := public.jt_checkout_save_authorization_url(payment_ref,'https://checkout.paystack.com/local-test');
    if a->>'status' is distinct from 'pending' then raise exception 'Expected pending state'; end if;

    if outcome='paid' then
      event_key := 'charge.success:'||payment_ref||':'||provider_id;
      event := jsonb_build_object('key',event_key,'type','charge.success','reference',payment_ref,
        'transactionId',provider_id,'bodyHash',digest);
      if public.jt_checkout_record_event(event) is distinct from 'pending'
        then raise exception 'Receipt was not recorded'; end if;
      a := public.jt_checkout_apply_observation(payment_ref,jsonb_build_object(
        'status','paid','providerDomain','live','providerStatus','success','providerTransactionId',provider_id,
        'checkedAt',clock_timestamp(),'paidAt',clock_timestamp()),event_key);
      if a->>'status' is distinct from 'paid' or a->'order'->>'status' is distinct from 'paid'
        then raise exception 'Settlement failed: %',a; end if;
      if public.jt_checkout_record_event(event) is distinct from 'processed'
        then raise exception 'Duplicate webhook was not deduplicated'; end if;
      a := public.jt_checkout_apply_observation(payment_ref,jsonb_build_object(
        'status','failed','providerStatus','failed','providerTransactionId',provider_id,'checkedAt',clock_timestamp()));
      if a->>'status' is distinct from 'paid' then raise exception 'Paid state was downgraded'; end if;
      if (select count(*) from jt_private.order_files where order_id=existing_order_id)<>1
        or (select count(*) from jt_private.checkout_fulfillment_outbox where order_id=existing_order_id)<>1
        then raise exception 'Wrong number of purchase entitlements or fulfillment jobs'; end if;
      if public.jt_checkout_next_confirmation()->>'reference' is distinct from order_ref
        or (select provider_capture_id from jt_private.orders where id=existing_order_id) <> 'paystack:live:101'
        then raise exception 'Incorrect receipt or capture'; end if;
      if not public.jt_checkout_queue_confirmation(existing_order_id,'buyer@example.invalid',repeat('d',64),'fixture')
        or public.jt_checkout_queue_confirmation(existing_order_id,'buyer@example.invalid',repeat('e',64),'fixture')
        then raise exception 'Confirmation not exactly once'; end if;
      if not public.jt_exchange_order_access(repeat('d',64),repeat('f',64))
        then raise exception 'Buyer access failed'; end if;
      if public.jt_get_access_order(repeat('f',64))#>>'{agreements,0,totalCents}' is distinct from '650300'
        then raise exception 'Frozen fee missing'; end if;
      if public.jt_claim_gmail_delivery() is null then raise exception 'Gmail job missing'; end if;
    else
      a := public.jt_checkout_apply_observation(payment_ref,jsonb_build_object(
        'status',outcome,'providerStatus',case when outcome='review' then 'success' else outcome end,
        'providerTransactionId',provider_id,'checkedAt',clock_timestamp(),
        'reason',case when outcome='review' then 'VERIFICATION_MISMATCH' end));
      if a->>'status' is distinct from outcome
        or a->'order'->>'status' is distinct from (case when outcome='review' then 'pending' else 'cancelled' end)
        then raise exception 'Incorrect failed, abandoned or mismatched outcome: %',a; end if;
      if exists(select 1 from jt_private.order_files where order_id=existing_order_id)
        or exists(select 1 from jt_private.checkout_fulfillment_outbox where order_id=existing_order_id)
        then raise exception 'Nonpaid order established entitlements'; end if;
    end if;
    raise notice 'Verified checkout outcome: %',outcome;
  end loop;
end $$;

rollback;
