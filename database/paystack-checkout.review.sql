-- DRAFT FOR REVIEW. Do not apply without separate approval for an isolated sandbox.
-- Depends on guest-order-access.sql, beat-uploads.sql, beat-publication.sql,
-- and dashboard-management.sql. Seeds no policy, prices, templates, or orders.
begin;

create table jt_private.checkout_policy (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  currency text not null check (currency in ('KES','USD')),
  pricing_version text not null unique check (length(trim(pricing_version)) > 0),
  quote_lifetime_seconds integer not null check (quote_lifetime_seconds between 60 and 1800)
);

create table jt_private.checkout_license_terms (
  pricing_version text not null references jt_private.checkout_policy(pricing_version),
  tier_id text not null check (tier_id in ('basic','premium','unlimited')),
  license_version integer not null check (license_version > 0),
  template_version text not null check (length(trim(template_version)) > 0),
  agreement text not null check (length(trim(agreement)) > 0),
  price_cents bigint not null check (price_cents between 1 and 90071992547409),
  primary key (pricing_version,tier_id)
);

create table jt_private.checkout_quotes (
  id uuid primary key,
  intent_id uuid not null unique,
  intent_hash text not null check (intent_hash ~ '^[0-9a-f]{64}$'),
  shopper_hash text not null check (shopper_hash ~ '^[0-9a-f]{64}$'),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp()
);

create table jt_private.checkout_assents (
  quote_id uuid primary key references jt_private.checkout_quotes(id),
  order_id uuid not null unique references jt_private.orders(id),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  accepted_at timestamptz not null default clock_timestamp()
);

create table jt_private.checkout_payment_attempts (
  reference text primary key check (reference ~ '^JT-PS-[0-9a-f]{32}$'),
  order_id uuid not null unique references jt_private.checkout_assents(order_id),
  status text not null default 'initializing'
    check (status in ('initializing','pending','paid','failed','abandoned','review')),
  authorization_url text,
  transaction_id text unique check (transaction_id ~ '^[1-9][0-9]{0,19}$'),
  observed_transaction_id text check (observed_transaction_id ~ '^[1-9][0-9]{0,19}$'),
  provider_status text,
  review_reason text,
  verified_at timestamptz,
  last_shopper_check_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (status <> 'paid' or (transaction_id is not null and verified_at is not null))
);

create table jt_private.checkout_payment_events (
  event_key text primary key,
  reference text not null check (reference ~ '^JT-PS-[0-9a-f]{32}$'),
  transaction_id text not null check (transaction_id ~ '^[1-9][0-9]{0,19}$'),
  body_hash text not null check (body_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default clock_timestamp(),
  processed_at timestamptz,
  check (event_key = 'charge.success:' || reference || ':' || transaction_id)
);

create table jt_private.checkout_fulfillment_outbox (
  order_id uuid primary key references jt_private.checkout_assents(order_id),
  created_at timestamptz not null default clock_timestamp()
);

do $$
declare relation text;
begin
  foreach relation in array array[
    'checkout_policy','checkout_license_terms','checkout_quotes','checkout_assents',
    'checkout_payment_attempts','checkout_payment_events','checkout_fulfillment_outbox'
  ] loop
    execute format('alter table jt_private.%I enable row level security',relation);
    execute format('create policy deny_direct_clients on jt_private.%I as restrictive for all to anon,authenticated using (false) with check (false)',relation);
    execute format('revoke all on jt_private.%I from public,anon,authenticated,service_role',relation);
    execute format('grant select on jt_private.%I to service_role',relation);
  end loop;
end $$;
grant insert on jt_private.checkout_quotes,jt_private.checkout_assents,jt_private.checkout_fulfillment_outbox to service_role;
grant insert,update on jt_private.checkout_payment_attempts,jt_private.checkout_payment_events to service_role;

create function public.jt_checkout_quote_sources(p_cart jsonb)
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
      where s.value->'delivery'=package.delivery and files.count=jsonb_array_length(package.delivery)
        and length(trim(s.value->>'name')) > 0
    ),'[]'::jsonb))
  into sources from jt_private.checkout_policy policy where policy.enabled;
  return sources;
end $$;

create function jt_private.checkout_require_current(p_snapshot jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  cart jsonb;
  lines jsonb;
  sources jsonb;
  lifetime integer;
begin
  select jsonb_agg(jsonb_build_object('beatId',line->'beatId','tierId',line->'tierId') order by position),
         jsonb_agg(line - 'discountCents' - 'totalCents' order by position)
    into cart, lines from jsonb_array_elements(p_snapshot->'items') with ordinality as items(line,position);
  sources := public.jt_checkout_quote_sources(cart);
  select quote_lifetime_seconds into lifetime from jt_private.checkout_policy
    where enabled and pricing_version=p_snapshot->>'pricingVersion';
  if sources is null or lifetime is null
     or sources->'currency' is distinct from p_snapshot->'currency'
     or sources->'pricingVersion' is distinct from p_snapshot->'pricingVersion'
     or sources->'items' is distinct from lines
     or (p_snapshot->>'expiresAt')::timestamptz <= clock_timestamp()
     or (p_snapshot->>'expiresAt')::timestamptz > clock_timestamp() + make_interval(secs => lifetime)
  then raise exception 'CHECKOUT_STALE'; end if;
end $$;

create function public.jt_checkout_quote_for_intent(p_shopper_hash text,p_intent_id uuid,p_intent_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q jt_private.checkout_quotes;
begin
  select * into q from jt_private.checkout_quotes where intent_id=p_intent_id;
  if not found then return null; end if;
  if q.shopper_hash is distinct from p_shopper_hash or q.intent_hash is distinct from p_intent_hash
  then raise exception 'CHECKOUT_INTENT_CONFLICT'; end if;
  if q.expires_at <= clock_timestamp() then raise exception 'CHECKOUT_STALE'; end if;
  return q.snapshot;
end $$;

create function public.jt_checkout_save_quote(p_shopper_hash text,p_intent_id uuid,p_intent_hash text,p_quote jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  prior jsonb;
  item_count integer;
  rate integer;
  totals_valid boolean;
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
  item_count := jsonb_array_length(p_quote->'items');
  rate := case when item_count>=3 then 25 when item_count=2 then 15 else 0 end;

  -- Match the service's largest-remainder allocation in canonical beat-ID order.
  with priced as (
    select line,position,(line->>'priceCents')::bigint as price
    from jsonb_array_elements(p_quote->'items') with ordinality as items(line,position)
  ), rounded as (
    select *, price*rate/100 as base,
      row_number() over (order by (price*rate)%100 desc,position) as priority
    from priced
  ), allocated as (
    select *, base + case when priority <= round(sum(price) over ()*rate/100)
      - sum(base) over () then 1 else 0 end as discount
    from rounded
  )
  select count(distinct line->>'beatId')=item_count
    and bool_and(line->'discountCents' is not distinct from to_jsonb(discount)
             and line->'totalCents' is not distinct from to_jsonb(price-discount))
    and sum(price) between 1 and 90071992547409
    and p_quote->'subtotalCents' is not distinct from to_jsonb(sum(price))
    and p_quote->'discountCents' is not distinct from to_jsonb(sum(discount))
    and p_quote->'totalCents' is not distinct from to_jsonb(sum(price-discount))
  into totals_valid from allocated;
  if totals_valid is distinct from true then raise exception 'CHECKOUT_STALE'; end if;

  insert into jt_private.checkout_quotes(id,intent_id,intent_hash,shopper_hash,snapshot,expires_at)
  values ((p_quote->>'id')::uuid,p_intent_id,p_intent_hash,p_shopper_hash,p_quote,(p_quote->>'expiresAt')::timestamptz)
  on conflict (intent_id) do nothing;
  return public.jt_checkout_quote_for_intent(p_shopper_hash,p_intent_id,p_intent_hash);
end $$;

create function jt_private.checkout_order_json(p_order jt_private.orders,p_quote_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
  select jsonb_build_object('reference',p_order.reference,'quoteId',p_quote_id,'buyerEmail',p_order.buyer_email,
    'currency',p_order.currency,'totalCents',p_order.total_cents,'status',p_order.status)
$$;

create function jt_private.checkout_attempt_json(p_reference text)
returns jsonb language sql security invoker set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object('reference',a.reference,'status',a.status,
    'authorizationUrl',case when a.status='pending' and o.status='pending' then a.authorization_url end,
    'order',jt_private.checkout_order_json(o,s.quote_id)))
  from jt_private.checkout_payment_attempts a
  join jt_private.checkout_assents s on s.order_id=a.order_id
  join jt_private.orders o on o.id=a.order_id where a.reference=p_reference
$$;

create function public.jt_checkout_accept_quote(
  p_shopper_hash text,p_quote_id uuid,p_content_hash text,p_order_reference text,p_now timestamptz
)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q jt_private.checkout_quotes; o jt_private.orders;
begin
  -- Quote snapshots are insert-only to the backend role. A transaction lock serializes assent.
  perform pg_advisory_xact_lock(hashtextextended(p_quote_id::text,705));
  select * into q from jt_private.checkout_quotes where id=p_quote_id and shopper_hash=p_shopper_hash
    and created_at+interval '30 minutes'>clock_timestamp();
  if not found then raise exception 'CHECKOUT_NOT_FOUND'; end if;
  if p_content_hash is distinct from q.snapshot->>'contentHash' then raise exception 'CHECKOUT_STALE'; end if;
  select orders.* into o from jt_private.orders orders join jt_private.checkout_assents s on s.order_id=orders.id
    where s.quote_id=q.id;
  if found then return jt_private.checkout_order_json(o,q.id); end if;
  perform jt_private.checkout_require_current(q.snapshot);
  if coalesce(p_order_reference,'') !~ '^JT-[0-9a-f]{32}$' then raise exception 'CHECKOUT_STALE'; end if;
  insert into jt_private.orders(reference,buyer_email,status,currency,total_cents)
    values (p_order_reference,q.snapshot->'buyer'->>'email','pending',q.snapshot->>'currency',(q.snapshot->>'totalCents')::bigint)
    returning * into o;
  insert into jt_private.order_items(order_id,beat_id,beat_title,license_name)
    select o.id,(line->>'beatId')::uuid,line->>'title',line->>'licenseName'
    from jsonb_array_elements(q.snapshot->'items') as line;
  insert into jt_private.checkout_assents(quote_id,order_id,content_hash) values(q.id,o.id,p_content_hash);
  return jt_private.checkout_order_json(o,q.id);
end $$;

create function public.jt_checkout_reserve_attempt(
  p_shopper_hash text,p_order_reference text,p_provider_reference text,p_now timestamptz
)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare q jt_private.checkout_quotes; o jt_private.orders; prior_reference text;
begin
  select quote.* into q from jt_private.checkout_quotes quote
    join jt_private.checkout_assents s on s.quote_id=quote.id join jt_private.orders orders on orders.id=s.order_id
    where orders.reference=p_order_reference and quote.shopper_hash=p_shopper_hash
      and quote.created_at+interval '30 minutes'>clock_timestamp();
  if not found then raise exception 'CHECKOUT_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended(q.id::text,705));
  select * into o from jt_private.orders where reference=p_order_reference;
  select reference into prior_reference from jt_private.checkout_payment_attempts where order_id=o.id;
  if found then return jsonb_build_object('attempt',jt_private.checkout_attempt_json(prior_reference),'initialize',false); end if;
  if o.status is distinct from 'pending' then raise exception 'CHECKOUT_STALE'; end if;
  perform jt_private.checkout_require_current(q.snapshot);
  insert into jt_private.checkout_payment_attempts(reference,order_id) values(p_provider_reference,o.id);
  return jsonb_build_object('attempt',jt_private.checkout_attempt_json(p_provider_reference),'initialize',true);
end $$;

create function public.jt_checkout_save_authorization_url(p_reference text,p_url text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
  if length(p_url)>2080 or coalesce(p_url,'') !~ '^https://checkout\.paystack\.com/[^[:space:][:cntrl:]]+$'
  then raise exception 'CHECKOUT_STALE'; end if;
  -- A concurrent verifier may already have observed a state beyond initialization.
  update jt_private.checkout_payment_attempts set authorization_url=p_url,
    status=case when status='initializing' then 'pending' else status end
    where reference=p_reference and status in ('initializing','pending') and authorization_url is null;
  return jt_private.checkout_attempt_json(p_reference);
end $$;

create function public.jt_checkout_mark_initialization_uncertain(p_reference text)
returns void language sql security invoker set search_path='' as $$
  update jt_private.checkout_payment_attempts set status='pending'
    where reference=p_reference and status='initializing'
$$;

create function public.jt_checkout_shopper_attempt(p_shopper_hash text,p_reference text)
returns jsonb language sql security invoker set search_path='' as $$
  select jt_private.checkout_attempt_json(a.reference)
  from jt_private.checkout_payment_attempts a join jt_private.checkout_assents s on s.order_id=a.order_id
  join jt_private.checkout_quotes q on q.id=s.quote_id
  where a.reference=p_reference and q.shopper_hash=p_shopper_hash
    and q.created_at+interval '30 minutes'>clock_timestamp()
$$;

create function public.jt_checkout_provider_attempt(p_reference text)
returns jsonb language sql security invoker set search_path='' as $$
  select jt_private.checkout_attempt_json(p_reference)
$$;

create function public.jt_checkout_claim_shopper_verification(p_shopper_hash text,p_reference text,p_now timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  update jt_private.checkout_payment_attempts a set last_shopper_check_at=clock_timestamp()
    from jt_private.checkout_assents s join jt_private.checkout_quotes q on q.id=s.quote_id
    where a.reference=p_reference and s.order_id=a.order_id and a.status<>'paid'
      and q.shopper_hash=p_shopper_hash and q.created_at+interval '30 minutes'>clock_timestamp()
      and (a.last_shopper_check_at is null or a.last_shopper_check_at<=clock_timestamp()-interval '10 seconds');
  return found;
end $$;

create function public.jt_checkout_record_event(p_event jsonb)
returns text language plpgsql security invoker set search_path='' as $$
begin
  if p_event->>'type' is distinct from 'charge.success' then raise exception 'CHECKOUT_STALE'; end if;
  insert into jt_private.checkout_payment_events(event_key,reference,transaction_id,body_hash)
    values(p_event->>'key',p_event->>'reference',p_event->>'transactionId',p_event->>'bodyHash')
    on conflict (event_key) do nothing;
  return (select case when processed_at is null then 'pending' else 'processed' end
    from jt_private.checkout_payment_events where event_key=p_event->>'key');
end $$;

create function public.jt_checkout_ignore_event(p_event_key text)
returns void language sql security invoker set search_path='' as $$
  update jt_private.checkout_payment_events e set processed_at=clock_timestamp()
    where event_key=p_event_key and processed_at is null
    and not exists (select 1 from jt_private.checkout_payment_attempts a where a.reference=e.reference)
$$;

create function public.jt_checkout_apply_observation(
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
      provider_status<>'success' or verified_paid_at is null or not isfinite(verified_paid_at)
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
      capture := 'paystack:test:'||provider_id;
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

revoke all on function jt_private.checkout_require_current(jsonb),
  jt_private.checkout_order_json(jt_private.orders,uuid),jt_private.checkout_attempt_json(text),
  public.jt_checkout_quote_sources(jsonb),public.jt_checkout_quote_for_intent(text,uuid,text),
  public.jt_checkout_save_quote(text,uuid,text,jsonb),
  public.jt_checkout_accept_quote(text,uuid,text,text,timestamptz),
  public.jt_checkout_reserve_attempt(text,text,text,timestamptz),
  public.jt_checkout_save_authorization_url(text,text),
  public.jt_checkout_mark_initialization_uncertain(text),
  public.jt_checkout_shopper_attempt(text,text),public.jt_checkout_provider_attempt(text),
  public.jt_checkout_claim_shopper_verification(text,text,timestamptz),
  public.jt_checkout_record_event(jsonb),public.jt_checkout_ignore_event(text),
  public.jt_checkout_apply_observation(text,jsonb,text)
  from public,anon,authenticated;
grant execute on function jt_private.checkout_require_current(jsonb),
  jt_private.checkout_order_json(jt_private.orders,uuid),jt_private.checkout_attempt_json(text),
  public.jt_checkout_quote_sources(jsonb),public.jt_checkout_quote_for_intent(text,uuid,text),
  public.jt_checkout_save_quote(text,uuid,text,jsonb),
  public.jt_checkout_accept_quote(text,uuid,text,text,timestamptz),
  public.jt_checkout_reserve_attempt(text,text,text,timestamptz),
  public.jt_checkout_save_authorization_url(text,text),
  public.jt_checkout_mark_initialization_uncertain(text),
  public.jt_checkout_shopper_attempt(text,text),public.jt_checkout_provider_attempt(text),
  public.jt_checkout_claim_shopper_verification(text,text,timestamptz),
  public.jt_checkout_record_event(jsonb),public.jt_checkout_ignore_event(text),
  public.jt_checkout_apply_observation(text,jsonb,text)
  to service_role;

notify pgrst, 'reload schema';
commit;
