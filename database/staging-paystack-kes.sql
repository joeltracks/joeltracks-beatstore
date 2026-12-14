-- Joel Tracks staging only. No order, price or provider settings are changed.
-- Require the sandbox policy and original validators to prevent a live install.
do $$ begin
  if not exists (select 1 from jt_private.checkout_policy
                 where enabled and currency='USD' and pricing_version='staging-usd-paypal-v1')
     or (select md5(prosrc) from pg_proc where oid='jt_private.checkout_require_current(jsonb)'::regprocedure)
        is distinct from '93fafa5f001638e3ce7f21852b9050fe'
     or (select md5(prosrc) from pg_proc where oid='public.jt_checkout_save_quote(text,uuid,text,jsonb)'::regprocedure)
        is distinct from '434ab128d0f9a7ff7f9852a6525af555'
  then raise exception 'Expected the original staging quote policy'; end if;
end $$;

create or replace function jt_private.checkout_require_current(p_snapshot jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  cart jsonb;
  lines jsonb;
  sources jsonb;
  fx jsonb := p_snapshot->'fx';
  micros bigint := (fx->>'rateMicros')::bigint;
  lifetime integer;
  item_count integer := jsonb_array_length(p_snapshot->'items');
  rate integer := case when item_count>=3 then 25 when item_count=2 then 15 else 0 end;
  valid boolean;
begin
  -- Keep the existing unconverted PayPal sandbox path.
  if p_snapshot->>'currency' = 'USD' and not (p_snapshot ? 'fx') then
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
    return;
  end if;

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
    and fx->'itemPricesCents' is not distinct from jsonb_agg(price order by position)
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
  -- KES discounts were verified in USD before conversion by checkout_require_current.
  if p_quote->>'currency' = 'USD' then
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
  end if;

  insert into jt_private.checkout_quotes(id,intent_id,intent_hash,shopper_hash,snapshot,expires_at)
  values ((p_quote->>'id')::uuid,p_intent_id,p_intent_hash,p_shopper_hash,p_quote,(p_quote->>'expiresAt')::timestamptz)
  on conflict (intent_id) do nothing;
  return public.jt_checkout_quote_for_intent(p_shopper_hash,p_intent_id,p_intent_hash);
end $$;
