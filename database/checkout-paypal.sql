-- Requires paystack-checkout.review.sql. Apply first to the isolated checkout sandbox.
begin;

alter table jt_private.checkout_payment_attempts
  drop constraint checkout_payment_attempts_reference_check,
  drop constraint checkout_payment_attempts_check,
  add column provider text not null default 'paystack',
  add column paypal_order_id text unique check (paypal_order_id ~ '^[A-Z0-9]{8,36}$'),
  add column paypal_capture_id text unique check (paypal_capture_id ~ '^[A-Z0-9]{8,36}$'),
  add column paypal_capture_claimed_at timestamptz,
  add constraint checkout_provider_identity check (
    (provider='paystack' and reference ~ '^JT-PS-[0-9a-f]{32}$'
      and paypal_order_id is null and paypal_capture_id is null and paypal_capture_claimed_at is null)
    or (provider='paypal' and reference ~ '^JT-PP-[0-9a-f]{32}$'
      and transaction_id is null and observed_transaction_id is null)
  ),
  add constraint checkout_paid_capture check (
    status<>'paid' or (verified_at is not null and (
      (provider='paystack' and transaction_id is not null)
      or (provider='paypal' and paypal_order_id is not null and paypal_capture_id is not null)
    ))
  );

create or replace function jt_private.checkout_attempt_json(p_reference text)
returns jsonb language sql security invoker set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object('reference',a.reference,'status',a.status,
    'provider',a.provider,'paypalOrderId',a.paypal_order_id,
    'authorizationUrl',case when a.status='pending' and o.status='pending' then a.authorization_url end,
    'order',jt_private.checkout_order_json(o,s.quote_id)))
  from jt_private.checkout_payment_attempts a
  join jt_private.checkout_assents s on s.order_id=a.order_id
  join jt_private.orders o on o.id=a.order_id where a.reference=p_reference
$$;

create function jt_private.checkout_reserve_provider(
  p_shopper_hash text,p_order_reference text,p_provider_reference text,p_provider text
)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  q jt_private.checkout_quotes;
  o jt_private.orders;
  prior jt_private.checkout_payment_attempts;
begin
  if not (
    (p_provider is not distinct from 'paystack' and coalesce(p_provider_reference,'') ~ '^JT-PS-[0-9a-f]{32}$')
    or (p_provider is not distinct from 'paypal' and coalesce(p_provider_reference,'') ~ '^JT-PP-[0-9a-f]{32}$')
  ) then raise exception 'CHECKOUT_STALE'; end if;

  select quote.* into q from jt_private.checkout_quotes quote
    join jt_private.checkout_assents s on s.quote_id=quote.id join jt_private.orders orders on orders.id=s.order_id
    where orders.reference=p_order_reference and quote.shopper_hash=p_shopper_hash
      and quote.created_at+interval '30 minutes'>clock_timestamp();
  if not found then raise exception 'CHECKOUT_NOT_FOUND'; end if;

  perform pg_advisory_xact_lock(hashtextextended(q.id::text,705));
  select * into o from jt_private.orders where reference=p_order_reference;
  select * into prior from jt_private.checkout_payment_attempts where order_id=o.id;
  if found then
    if prior.provider<>p_provider then raise exception 'CHECKOUT_PROVIDER_CONFLICT'; end if;
    return jsonb_build_object('attempt',jt_private.checkout_attempt_json(prior.reference),'initialize',false);
  end if;
  if o.status is distinct from 'pending' or (p_provider='paypal' and o.currency<>'USD')
    then raise exception 'CHECKOUT_STALE'; end if;
  perform jt_private.checkout_require_current(q.snapshot);
  insert into jt_private.checkout_payment_attempts(reference,order_id,provider)
    values(p_provider_reference,o.id,p_provider);
  return jsonb_build_object('attempt',jt_private.checkout_attempt_json(p_provider_reference),'initialize',true);
end $$;

create or replace function public.jt_checkout_reserve_attempt(
  p_shopper_hash text,p_order_reference text,p_provider_reference text,p_now timestamptz
)
returns jsonb language sql security invoker set search_path='' as $$
  select jt_private.checkout_reserve_provider(p_shopper_hash,p_order_reference,p_provider_reference,'paystack')
$$;

create function public.jt_checkout_reserve_paypal(
  p_shopper_hash text,p_order_reference text,p_provider_reference text
)
returns jsonb language sql security invoker set search_path='' as $$
  select jt_private.checkout_reserve_provider(p_shopper_hash,p_order_reference,p_provider_reference,'paypal')
$$;

create function public.jt_checkout_save_paypal_order(p_reference text,p_paypal_order_id text,p_url text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  if coalesce(p_paypal_order_id,'') !~ '^[A-Z0-9]{8,36}$' or coalesce(length(p_url),0)>2048
     or coalesce(p_url,'') !~ '^https://www\.sandbox\.paypal\.com/checkoutnow\?[^[:space:][:cntrl:]#]+$'
     or p_url !~ ('[?&]token='||p_paypal_order_id||'(&|$)')
  then raise exception 'CHECKOUT_STALE'; end if;
  update jt_private.checkout_payment_attempts
    set status='pending',paypal_order_id=p_paypal_order_id,authorization_url=p_url
    where reference=p_reference and provider='paypal' and status='initializing' and paypal_order_id is null;
  if not found and not exists(
    select 1 from jt_private.checkout_payment_attempts
    where reference=p_reference and provider='paypal' and paypal_order_id=p_paypal_order_id
  ) then raise exception 'CHECKOUT_STALE'; end if;
  return jt_private.checkout_attempt_json(p_reference);
end $$;

create function public.jt_checkout_claim_paypal_capture(p_shopper_hash text,p_reference text,p_paypal_order_id text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  -- A lost response must be reconciled against this order before a new capture can be authorized.
  update jt_private.checkout_payment_attempts a set paypal_capture_claimed_at=clock_timestamp()
    from jt_private.checkout_assents s join jt_private.checkout_quotes q on q.id=s.quote_id
    join jt_private.orders o on o.id=s.order_id
    where a.reference=p_reference and a.order_id=s.order_id and a.provider='paypal'
      and a.paypal_order_id=p_paypal_order_id and a.paypal_capture_claimed_at is null
      and q.shopper_hash=p_shopper_hash and q.created_at+interval '30 minutes'>clock_timestamp()
      and a.status='pending' and o.status='pending';
  return found;
end $$;

-- Both providers call this only after an independent verification, with their attempt locked.
create function jt_private.checkout_settle_capture(p_order_id uuid,p_capture text,p_paid_at timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare
  o jt_private.orders;
  snapshot jsonb;
  required_files integer;
  ready_files integer;
  files jsonb;
begin
  select * into o from jt_private.orders where id=p_order_id for update;
  if not found or o.status not in ('pending','cancelled') or o.provider_capture_id is not null then
    return 'ORDER_NOT_PAYABLE';
  end if;
  select q.snapshot into snapshot from jt_private.checkout_quotes q
    join jt_private.checkout_assents s on s.quote_id=q.id and s.content_hash=q.snapshot->>'contentHash'
    where s.order_id=o.id;
  if snapshot is null or o.total_cents is distinct from (snapshot->>'totalCents')::bigint
     or o.currency is distinct from snapshot->>'currency'
     or o.buyer_email is distinct from snapshot->'buyer'->>'email' then
    return 'ORDER_QUOTE_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_capture,706));
  if exists(select 1 from jt_private.orders where provider_capture_id=p_capture) then
    return 'CAPTURE_ALREADY_BOUND';
  end if;

  perform 1 from jt_private.beats b
    where b.id in (select (line->>'beatId')::uuid from jsonb_array_elements(snapshot->'items') as line)
    order by b.id for share;
  select count(*),count(a.id),jsonb_agg(jsonb_build_object('filename',a.filename,'contentType',a.content_type,'key',a.final_key))
    into required_files,ready_files,files
    from jsonb_array_elements(snapshot->'items') as line
    cross join lateral jsonb_array_elements(line->'assets') as pinned
    left join jt_private.beat_assets a on a.id=(pinned->>'id')::uuid
      and a.beat_id=(line->>'beatId')::uuid and a.kind=pinned->>'kind' and a.status='ready'
      and a.verified_at is not null and a.final_key=('beats/'||a.beat_id||'/'||a.id);
  if required_files=0 or ready_files<>required_files then return 'DELIVERY_ASSET_UNAVAILABLE'; end if;
  update jt_private.orders set status='paid',provider_capture_id=p_capture,paid_at=p_paid_at where id=o.id;
  insert into jt_private.order_files(order_id,filename,content_type,object_key)
    select o.id,file->>'filename',file->>'contentType',file->>'key' from jsonb_array_elements(files) as file;
  insert into jt_private.checkout_fulfillment_outbox(order_id) values(o.id);
  return null;
end $$;

create or replace function public.jt_checkout_apply_observation(
  p_reference text,p_observation jsonb,p_event_key text default null
)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  receipt jt_private.checkout_payment_events;
  attempt jt_private.checkout_payment_attempts;
  order_status text;
  next_status text := p_observation->>'status';
  observed_status text := p_observation->>'providerStatus';
  provider_id text := p_observation->>'providerTransactionId';
  checked_at timestamptz := (p_observation->>'checkedAt')::timestamptz;
  verified_paid_at timestamptz := (p_observation->>'paidAt')::timestamptz;
  reason text := p_observation->>'reason';
begin
  if coalesce(next_status,'') not in ('pending','paid','failed','abandoned','review')
     or coalesce(provider_id,'') !~ '^[1-9][0-9]{0,19}$'
     or checked_at is null or not isfinite(checked_at)
     or coalesce(length(observed_status),0) not between 1 and 48
  then raise exception 'CHECKOUT_STALE'; end if;
  if p_event_key is not null then
    select * into receipt from jt_private.checkout_payment_events where event_key=p_event_key for update;
    if not found or receipt.reference is distinct from p_reference then raise exception 'CHECKOUT_NOT_FOUND'; end if;
    if receipt.processed_at is not null then return jt_private.checkout_attempt_json(p_reference); end if;
  end if;
  select * into attempt from jt_private.checkout_payment_attempts where reference=p_reference and provider='paystack' for update;
  if not found then raise exception 'CHECKOUT_NOT_FOUND'; end if;
  select status into order_status from jt_private.orders where id=attempt.order_id for update;
  if attempt.status<>'paid' and order_status in ('pending','cancelled') and (
    next_status='paid' or ((attempt.verified_at is null or checked_at>=attempt.verified_at)
      and (next_status<>'pending' or attempt.status in ('initializing','pending')))
  ) then
    if next_status='paid' then
      if observed_status<>'success' or verified_paid_at is null or not isfinite(verified_paid_at)
        or (p_event_key is not null and provider_id is distinct from receipt.transaction_id) then
        reason := 'INVALID_SUCCESS_OBSERVATION';
      else
        reason := jt_private.checkout_settle_capture(attempt.order_id,'paystack:test:'||provider_id,verified_paid_at);
      end if;
      if reason is not null then next_status := 'review'; end if;
    end if;
    if next_status in ('failed','abandoned') then
      update jt_private.orders set status='cancelled' where id=attempt.order_id and status='pending';
    end if;
    update jt_private.checkout_payment_attempts set
      status=next_status,transaction_id=case when next_status='paid' then provider_id end,
      observed_transaction_id=provider_id,provider_status=observed_status,
      verified_at=greatest(attempt.verified_at,checked_at),
      review_reason=case when next_status='review' then coalesce(reason,'VERIFICATION_REVIEW') end
      where reference=p_reference;
  end if;
  if p_event_key is not null then
    update jt_private.checkout_payment_events set processed_at=clock_timestamp() where event_key=p_event_key;
  end if;
  return jt_private.checkout_attempt_json(p_reference);
end $$;

create function public.jt_checkout_apply_paypal_observation(p_reference text,p_observation jsonb,p_checked_at timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  attempt jt_private.checkout_payment_attempts;
  order_status text;
  next_status text := p_observation->>'status';
  observed_status text := p_observation->>'providerStatus';
  capture_id text := p_observation->>'captureId';
  verified_paid_at timestamptz := (p_observation->>'paidAt')::timestamptz;
  reason text := p_observation->>'reason';
begin
  if coalesce(next_status,'') not in ('pending','paid','failed','abandoned','review')
     or coalesce(length(observed_status),0) not between 1 and 48
     or p_checked_at is null or not isfinite(p_checked_at)
  then raise exception 'CHECKOUT_STALE'; end if;
  select * into attempt from jt_private.checkout_payment_attempts where reference=p_reference and provider='paypal' for update;
  if not found or attempt.paypal_order_id is null
     or attempt.paypal_order_id is distinct from p_observation->>'providerOrderId' then raise exception 'CHECKOUT_NOT_FOUND'; end if;
  select status into order_status from jt_private.orders where id=attempt.order_id for update;
  if attempt.status<>'paid' and order_status in ('pending','cancelled') and (
    next_status='paid' or ((attempt.verified_at is null or p_checked_at>=attempt.verified_at)
      and (next_status<>'pending' or attempt.status='pending'))
  ) then
    if next_status='paid' then
      if observed_status<>'COMPLETED' or coalesce(capture_id,'') !~ '^[A-Z0-9]{8,36}$'
        or verified_paid_at is null or not isfinite(verified_paid_at) or attempt.paypal_capture_claimed_at is null then
        reason := 'INVALID_SUCCESS_OBSERVATION';
      else
        reason := jt_private.checkout_settle_capture(attempt.order_id,'paypal:test:'||capture_id,verified_paid_at);
      end if;
      if reason is not null then next_status := 'review'; end if;
    end if;
    if next_status in ('failed','abandoned') then
      update jt_private.orders set status='cancelled' where id=attempt.order_id and status='pending';
    end if;
    update jt_private.checkout_payment_attempts set
      status=next_status,paypal_capture_id=case when next_status='paid' then capture_id end,
      provider_status=observed_status,verified_at=greatest(attempt.verified_at,p_checked_at),
      review_reason=case when next_status='review' then coalesce(reason,'VERIFICATION_REVIEW') end
      where reference=p_reference;
  end if;
  return jt_private.checkout_attempt_json(p_reference);
end $$;

revoke all on function jt_private.checkout_reserve_provider(text,text,text,text),
  jt_private.checkout_settle_capture(uuid,text,timestamptz),
  public.jt_checkout_reserve_paypal(text,text,text),
  public.jt_checkout_save_paypal_order(text,text,text),
  public.jt_checkout_claim_paypal_capture(text,text,text),
  public.jt_checkout_apply_paypal_observation(text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function jt_private.checkout_reserve_provider(text,text,text,text),
  jt_private.checkout_settle_capture(uuid,text,timestamptz),
  public.jt_checkout_reserve_paypal(text,text,text),
  public.jt_checkout_save_paypal_order(text,text,text),
  public.jt_checkout_claim_paypal_capture(text,text,text),
  public.jt_checkout_apply_paypal_observation(text,jsonb,timestamptz) to service_role;

notify pgrst, 'reload schema';
commit;
