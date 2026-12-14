-- Paystack production only. USD catalog and agreements, KES settlement. No sales enablement.
-- Requires the base Paystack, Gmail delivery and checkout delivery migrations.
begin;
do $$ begin
  if exists(select 1 from jt_private.checkout_policy where enabled)
    or exists(select 1 from jt_private.checkout_payment_attempts)
  then raise exception 'Expected a closed checkout with no payment attempts'; end if;
end $$;

create or replace function public.jt_checkout_quote_sources(p_cart jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare sources jsonb;
begin
  if jsonb_typeof(p_cart) is distinct from 'array' then raise exception 'CHECKOUT_STALE'; end if;
  if jsonb_array_length(p_cart) not between 1 and 25 or exists (
    select 1 from jsonb_array_elements(p_cart) as line
    where coalesce(line->>'beatId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or coalesce(line->>'tierId','') not in ('basic','premium','unlimited')
  ) then raise exception 'CHECKOUT_STALE'; end if;

  -- The publisher and uploader also lock beat rows first. Quote reads lock in UUID order.
  perform 1 from jt_private.beats b
    where b.id in (select (line->>'beatId')::uuid from jsonb_array_elements(p_cart) as line)
    order by b.id for share;
  perform 1 from jt_private.store_settings s
    where s.key in (select 'license.'||(line->>'tierId') from jsonb_array_elements(p_cart) as line)
    order by s.key for share;

  select jsonb_build_object('currency',policy.currency,'pricingVersion',policy.pricing_version,
    'items',coalesce((
      select jsonb_agg(jsonb_build_object(
        'beatId',p.beat_id,'tierId',terms.tier_id,'title',p.snapshot->>'title',
        'publicationVersion',p.version,'licenseName',s.value->>'name',
        'licenseVersion',terms.license_version,'templateVersion',terms.template_version,
        'agreement',terms.agreement,'exclusive',false,'priceCents',terms.price_cents,
        'delivery',s.value->'delivery','assets',files.assets
      ) order by cart.position)
      from jsonb_array_elements(p_cart) with ordinality as cart(line,position)
      join jt_private.beat_publications p on p.beat_id=(cart.line->>'beatId')::uuid and p.is_published
      join jt_private.checkout_license_terms terms on terms.pricing_version=policy.pricing_version
        and terms.tier_id=cart.line->>'tierId'
      join jt_private.store_settings s on s.key='license.'||terms.tier_id and s.version=terms.license_version
      cross join lateral (
        select case terms.tier_id when 'basic' then '["mp3"]'::jsonb
               when 'premium' then '["mp3","wav"]'::jsonb else '["mp3","wav","stems"]'::jsonb end as delivery
      ) package
      cross join lateral (
        select count(*) as count, jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind) order by d.position) as assets
        from jsonb_array_elements_text(package.delivery) with ordinality as d(kind,position)
        join jt_private.beat_assets a on a.id=(p.snapshot->'assets'->>d.kind)::uuid
          and a.beat_id=p.beat_id and a.kind=d.kind and a.status='ready'
          and a.verified_at is not null and a.final_key=('beats/'||p.beat_id||'/'||a.id)
      ) files
      where (s.value->>'price')::numeric * 100=terms.price_cents and s.value->'delivery'=package.delivery and files.count=jsonb_array_length(package.delivery)
        and length(trim(s.value->>'name')) > 0
    ),'[]'::jsonb))
  into sources from jt_private.checkout_policy policy where policy.enabled and policy.currency='USD';
  return sources;
end $$;

-- Rebuild the discounted USD lines from the current published versions. Compare the
-- KES gross and net running totals to avoid a rounding discrepancy on multi-beat orders.
create or replace function jt_private.checkout_require_current(p_snapshot jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  cart jsonb;
  sources jsonb;
  fx jsonb := p_snapshot->'fx';
  micros bigint := (fx->>'rateMicros')::bigint;
  lifetime integer;
  item_count integer := jsonb_array_length(p_snapshot->'items');
  rate integer := case when item_count>=3 then 25 when item_count=2 then 15 else 0 end;
  valid boolean;
begin
  if p_snapshot->>'currency' is distinct from 'KES' or fx->>'source' is distinct from 'Frankfurter'
    or micros is null or micros not between 50000000 and 300000000
    or fx->'rateMicros' is distinct from to_jsonb(micros)
    or coalesce(fx->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (fx->>'date')::date not between (timezone('UTC',now())::date-4) and timezone('UTC',now())::date
    or item_count is null or item_count not between 1 and 25
  then raise exception 'CHECKOUT_STALE'; end if;
  select jsonb_agg(jsonb_build_object('beatId',line->'beatId','tierId',line->'tierId') order by line->>'beatId')
    into cart from jsonb_array_elements(p_snapshot->'items') as line;
  sources := public.jt_checkout_quote_sources(cart);
  select quote_lifetime_seconds into lifetime from jt_private.checkout_policy
    where enabled and currency='USD' and pricing_version=p_snapshot->>'pricingVersion';
  if sources is null or lifetime is null or jsonb_array_length(sources->'items')<>item_count
    or sources->'pricingVersion' is distinct from p_snapshot->'pricingVersion'
    or p_snapshot->>'expiresAt' is null
    or (p_snapshot->>'expiresAt')::timestamptz <= clock_timestamp()
    or (p_snapshot->>'expiresAt')::timestamptz > clock_timestamp() + make_interval(secs => least(300,lifetime))
  then raise exception 'CHECKOUT_STALE'; end if;

  with priced as (
    select line,position,(line->>'priceCents')::bigint as price
    from jsonb_array_elements(sources->'items') with ordinality as items(line,position)
  ), rounded as (
    select *, price*rate/100 as base,
      row_number() over (order by (price*rate)%100 desc,position) as priority from priced
  ), allocated as (
    select *,base + case when priority <= round(sum(price) over ()*rate/100)
      - sum(base) over () then 1 else 0 end as discount from rounded
  ), amounts as (
    select *, round(sum(price) over w*micros/1000000) gross,
      round(sum(price-discount) over w*micros/1000000) net
      from allocated window w as (order by position)
  ), converted as (
    select *, gross-lag(gross,1,0::numeric) over w as kes_price,
      net-lag(net,1,0::numeric) over w as kes_total
      from amounts window w as (order by position)
  )
  select count(distinct line->>'beatId')=item_count
    and jsonb_agg(line || jsonb_build_object('priceCents',kes_price,'totalCents',kes_total,
      'discountCents',kes_price-kes_total) order by position) is not distinct from p_snapshot->'items'
    and fx->'subtotalCents' is not distinct from to_jsonb(sum(price))
    and fx->'discountCents' is not distinct from to_jsonb(sum(discount))
    and fx->'totalCents' is not distinct from to_jsonb(sum(price-discount))
    and sum(kes_price) between 1 and 90071992547409
    and p_snapshot->'subtotalCents' is not distinct from to_jsonb(sum(kes_price))
    and p_snapshot->'discountCents' is not distinct from to_jsonb(sum(kes_price-kes_total))
    and p_snapshot->'totalCents' is not distinct from to_jsonb(sum(kes_total))
    into valid from converted;
  if valid is distinct from true then raise exception 'CHECKOUT_STALE'; end if;
end $$;

create or replace function public.jt_checkout_save_quote(p_shopper_hash text,p_intent_id uuid,p_intent_hash text,p_quote jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  prior jsonb;
begin
  prior := public.jt_checkout_quote_for_intent(p_shopper_hash,p_intent_id,p_intent_hash);
  if prior is not null then return prior; end if;
  if jsonb_typeof(p_quote->'items') is distinct from 'array'
    or coalesce(p_quote->>'contentHash','') !~ '^[0-9a-f]{64}$'
    or coalesce(length(trim(p_quote->'buyer'->>'name')),0) not between 1 and 100
    or coalesce(length(p_quote->'buyer'->>'email'),0) not between 3 and 254
    or coalesce(p_quote->'buyer'->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or p_quote->>'expiresAt' is null
  then raise exception 'CHECKOUT_STALE'; end if;
  perform jt_private.checkout_require_current(p_quote);

  insert into jt_private.checkout_quotes(id,intent_id,intent_hash,shopper_hash,snapshot,expires_at)
  values ((p_quote->>'id')::uuid,p_intent_id,p_intent_hash,p_shopper_hash,p_quote,(p_quote->>'expiresAt')::timestamptz)
  on conflict (intent_id) do nothing;
  return public.jt_checkout_quote_for_intent(p_shopper_hash,p_intent_id,p_intent_hash);
end $$;

create or replace function public.jt_checkout_apply_observation(
  p_reference text,p_observation jsonb,p_event_key text default null
)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  receipt jt_private.checkout_payment_events;
  attempt jt_private.checkout_payment_attempts;
  order_record jt_private.orders;
  snapshot jsonb;
  next_status text := p_observation->>'status';
  provider_status text := p_observation->>'providerStatus';
  provider_id text := p_observation->>'providerTransactionId';
  checked_at timestamptz := (p_observation->>'checkedAt')::timestamptz;
  verified_paid_at timestamptz := (p_observation->>'paidAt')::timestamptz;
  reason text := p_observation->>'reason';
  capture text;
  file_count integer;
  ready_count integer;
  files jsonb;
begin
  if coalesce(next_status,'') not in ('pending','paid','failed','abandoned','review')
     or coalesce(provider_id,'') !~ '^[1-9][0-9]{0,19}$'
     or checked_at is null or not isfinite(checked_at)
     or coalesce(length(provider_status),0) not between 1 and 48
  then raise exception 'CHECKOUT_STALE'; end if;

  -- Receipt, attempt, then order. Polling omits the receipt and uses the same remaining order.
  if p_event_key is not null then
    select * into receipt from jt_private.checkout_payment_events where event_key=p_event_key for update;
    if not found or receipt.reference is distinct from p_reference
      then raise exception 'CHECKOUT_NOT_FOUND'; end if;
    if receipt.processed_at is not null then return jt_private.checkout_attempt_json(p_reference); end if;
  end if;
  select * into attempt from jt_private.checkout_payment_attempts where reference=p_reference for update;
  if not found then raise exception 'CHECKOUT_NOT_FOUND'; end if;
  select * into order_record from jt_private.orders where id=attempt.order_id for update;

  if attempt.status<>'paid' and order_record.status in ('pending','cancelled') and (
    next_status='paid' or (
      (attempt.verified_at is null or checked_at>=attempt.verified_at)
      and (next_status<>'pending' or attempt.status in ('initializing','pending'))
    )
  ) then
    if next_status='paid' and (
      p_observation->>'providerDomain' is distinct from 'live' or order_record.currency<>'KES'
      or provider_status<>'success' or verified_paid_at is null or not isfinite(verified_paid_at)
      or (p_event_key is not null and provider_id is distinct from receipt.transaction_id)
    ) then
      next_status := 'review';
      reason := 'INVALID_SUCCESS_OBSERVATION';
    end if;

    if next_status='paid' then
      select q.snapshot into snapshot from jt_private.checkout_quotes q
        join jt_private.checkout_assents s on s.quote_id=q.id and s.content_hash=q.snapshot->>'contentHash'
        where s.order_id=order_record.id;
      if snapshot is null or order_record.total_cents is distinct from (snapshot->>'totalCents')::bigint
         or order_record.currency is distinct from snapshot->>'currency'
         or order_record.buyer_email is distinct from snapshot->'buyer'->>'email' then
        next_status := 'review';
        reason := 'ORDER_QUOTE_MISMATCH';
      end if;
    end if;

    if next_status='paid' then
      capture := 'paystack:live:'||provider_id;
      -- A provider capture can only settle one order, even across concurrent references.
      perform pg_advisory_xact_lock(hashtextextended(capture,706));
      if exists (select 1 from jt_private.orders where provider_capture_id=capture and id<>order_record.id)
         or exists (select 1 from jt_private.checkout_payment_attempts where transaction_id=provider_id and reference<>p_reference) then
        next_status := 'review';
        reason := 'CAPTURE_ALREADY_BOUND';
      end if;
    end if;

    if next_status='paid' then
      -- Finalize against the assented asset IDs, including versions superseded since initialization.
      perform 1 from jt_private.beats b
        where b.id in (select (line->>'beatId')::uuid from jsonb_array_elements(snapshot->'items') as line)
        order by b.id for share;
      select count(*),count(a.id),jsonb_agg(jsonb_build_object(
        'filename',a.filename,'contentType',a.content_type,'key',a.final_key
      ))
      into file_count,ready_count,files
      from jsonb_array_elements(snapshot->'items') as line
      cross join lateral jsonb_array_elements(line->'assets') as pinned
      left join jt_private.beat_assets a on a.id=(pinned->>'id')::uuid
        and a.beat_id=(line->>'beatId')::uuid and a.kind=pinned->>'kind'
        and a.status='ready' and a.verified_at is not null and a.final_key=('beats/'||a.beat_id||'/'||a.id);
      if file_count=0 or ready_count<>file_count then
        next_status := 'review';
        reason := 'DELIVERY_ASSET_UNAVAILABLE';
      else
        update jt_private.orders set status='paid',provider_capture_id=capture,paid_at=verified_paid_at
          where id=order_record.id;
        insert into jt_private.order_files(order_id,filename,content_type,object_key)
          select order_record.id,file->>'filename',file->>'contentType',file->>'key'
          from jsonb_array_elements(files) as file;
        insert into jt_private.checkout_fulfillment_outbox(order_id) values(order_record.id);
      end if;
    end if;

    if next_status in ('failed','abandoned') then
      update jt_private.orders set status='cancelled' where id=order_record.id and status='pending';
    end if;
    update jt_private.checkout_payment_attempts set
      status=next_status,transaction_id=case when next_status='paid' then provider_id end,
      observed_transaction_id=provider_id,
      provider_status=p_observation->>'providerStatus',verified_at=greatest(attempt.verified_at,checked_at),
      review_reason=case when next_status='review' then coalesce(reason,'VERIFICATION_REVIEW') end
      where reference=p_reference;
  end if;
  if p_event_key is not null then
    update jt_private.checkout_payment_events set processed_at=clock_timestamp() where event_key=p_event_key;
  end if;
  return jt_private.checkout_attempt_json(p_reference);
end $$;

-- Keep verification and fulfillment available while new purchases are paused.
create function public.jt_checkout_sales_ready()
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from jt_private.checkout_policy p
    join jt_private.checkout_license_terms t on t.pricing_version=p.pricing_version
    join jt_private.store_settings s on s.key='license.'||t.tier_id and s.version=t.license_version
    where p.enabled and p.currency='USD' and p.quote_lifetime_seconds=300
      and (s.value->>'price')::numeric*100=t.price_cents)
$$;
create function public.jt_allow_checkout_request(p_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if coalesce(p_hash,'') !~ '^[0-9a-f]{64}$' then return false; end if;
  return jt_private.allow_access_request('checkout:'||p_hash,60);
end $$;
revoke all on function public.jt_checkout_sales_ready(),public.jt_allow_checkout_request(text) from public,anon,authenticated;
grant execute on function public.jt_checkout_sales_ready(),public.jt_allow_checkout_request(text) to service_role;
notify pgrst,'reload schema';
commit;
