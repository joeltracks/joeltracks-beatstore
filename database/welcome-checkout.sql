-- Checkout integration for the welcome offer. Apply after welcome-offer.sql and the checkout migrations.
begin;

create function public.jt_can_use_welcome_coupon(p_email text,p_code_hash text)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select from jt_private.welcome_coupons where email=lower(trim(p_email))
    and code_hash=p_code_hash and order_id is null)
  and not exists(select from jt_private.orders where lower(trim(buyer_email))=lower(trim(p_email))
    and (paid_at is not null or status in ('paid','refunded')))
$$;

create function public.jt_allow_welcome_request(p_email_hash text,p_ip_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if coalesce(p_email_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_ip_hash,'') !~ '^[a-f0-9]{64}$' then return false; end if;
  return jt_private.allow_access_request('welcome:global',50)
    and jt_private.allow_access_request('welcome:ip:'||p_ip_hash,8)
    and jt_private.allow_access_request('welcome:email:'||p_email_hash,2);
end $$;

-- Keep the installed validator for ordinary checkouts, including its currency and license rules.
alter function jt_private.checkout_require_current(jsonb) rename to checkout_require_current_before_welcome;
create function jt_private.checkout_require_current(p_snapshot jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  code text := p_snapshot->>'welcomeCouponHash';
  buyer text := p_snapshot->'buyer'->>'email';
  fx jsonb := p_snapshot->'fx';
  charged_rate numeric := case when fx is null then 1 else (fx->>'rateMicros')::numeric/1000000 end;
  bulk_rate integer;
  cart jsonb;
  sources jsonb;
  base_items jsonb;
  final_items jsonb;
  base_total bigint;
  final_total bigint;
  gross_total bigint;
  usd_gross bigint;
  usd_base bigint;
  usd_final bigint;
  base_quote jsonb;
begin
  if code is null then
    perform jt_private.checkout_require_current_before_welcome(p_snapshot);
    return;
  end if;
  if code !~ '^[a-f0-9]{64}$' or coalesce(jsonb_array_length(p_snapshot->'items'),0) not between 1 and 25
    or not exists(select from jt_private.welcome_coupons coupon
      left join jt_private.checkout_assents assent on assent.order_id=coupon.order_id
      where coupon.email=buyer and coupon.code_hash=code
        and (coupon.order_id is null or assent.quote_id::text=p_snapshot->>'id'))
    or exists(select from jt_private.orders where lower(trim(buyer_email))=buyer
      and (paid_at is not null or status in ('paid','refunded')))
  then raise exception 'WELCOME_COUPON_UNAVAILABLE'; end if;

  select jsonb_agg(jsonb_build_object('beatId',line->'beatId','tierId',line->'tierId',
      'offerHash',line->'offerHash','email',p_snapshot->'buyer'->'email') order by line->>'beatId')
    into cart from jsonb_array_elements(p_snapshot->'items') line;
  sources := public.jt_checkout_quote_sources(cart);
  bulk_rate := case when jsonb_array_length(cart)>=3 then 25 when jsonb_array_length(cart)=2 then 15 else 0 end;

  with prices as (
    select line,i,(line->>'priceCents')::bigint price
      from jsonb_array_elements(sources->'items') with ordinality as items(line,i)
  ), bulk as (
    select *, price*bulk_rate/100 rounded,
      row_number() over(order by price*bulk_rate%100 desc,i) priority from prices
  ), allocated as (
    select *,price-rounded-case when priority<=round(sum(price) over()*bulk_rate/100)-sum(rounded) over()
      then 1 else 0 end as net from bulk
  ), running as (
    select *,sum(price) over w as gross_usd,sum(net) over w as bulk_usd
      from allocated window w as(order by i)
  ), totals as (
    select *,round(gross_usd*charged_rate) gross, round(bulk_usd*charged_rate) base,
      bulk_usd-round(bulk_usd/4) net_usd, round((bulk_usd-round(bulk_usd/4))*charged_rate) final
      from running
  ), amounts as (
    select *, gross-lag(gross,1,0::numeric) over w price_cents,
      base-lag(base,1,0::numeric) over w base_cents, final-lag(final,1,0::numeric) over w final_cents
      from totals window w as(order by i)
  )
  select jsonb_agg(line||jsonb_build_object('priceCents',price_cents,'discountCents',price_cents-base_cents,'totalCents',base_cents) order by i),
    jsonb_agg(line||jsonb_build_object('priceCents',price_cents,'discountCents',price_cents-final_cents,'totalCents',final_cents) order by i),
    sum(price_cents),sum(base_cents),sum(final_cents),max(gross_usd),max(bulk_usd),max(net_usd)
    into base_items,final_items,gross_total,base_total,final_total,usd_gross,usd_base,usd_final
    from amounts having count(*)=jsonb_array_length(cart) and bool_and(final_cents>0);

  if final_items is null or gross_total not between 1 and 90071992547409 or usd_base<=usd_final
    or p_snapshot->'items' is distinct from final_items
    or p_snapshot->'subtotalCents' is distinct from to_jsonb(gross_total)
    or p_snapshot->'discountCents' is distinct from to_jsonb(gross_total-final_total)
    or p_snapshot->'totalCents' is distinct from to_jsonb(final_total)
  then raise exception 'CHECKOUT_STALE'; end if;

  base_quote := (p_snapshot - 'welcomeCouponHash' - 'welcomeDiscountCents') ||
    jsonb_build_object('items',base_items,'discountCents',gross_total-base_total,'totalCents',base_total);
  if fx is not null then
    if fx->'welcomeDiscountCents' is distinct from to_jsonb(usd_base-usd_final)
      or fx->'subtotalCents' is distinct from to_jsonb(usd_gross)
      or fx->'discountCents' is distinct from to_jsonb(usd_gross-usd_final)
      or fx->'totalCents' is distinct from to_jsonb(usd_final)
    then raise exception 'CHECKOUT_STALE'; end if;
    base_quote := base_quote || jsonb_build_object('fx',(fx-'welcomeDiscountCents') ||
      jsonb_build_object('discountCents',usd_gross-usd_base,'totalCents',usd_base));
  elsif p_snapshot->'welcomeDiscountCents' is distinct from to_jsonb(base_total-final_total) then
    raise exception 'CHECKOUT_STALE';
  end if;
  perform jt_private.checkout_require_current_before_welcome(base_quote);
end $$;

create function public.jt_checkout_save_welcome_quote(p_shopper_hash text,p_intent_id uuid,p_intent_hash text,p_quote jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare prior jsonb;
begin
  prior:=public.jt_checkout_quote_for_intent(p_shopper_hash,p_intent_id,p_intent_hash);
  if prior is not null then return prior; end if;
  if jsonb_typeof(p_quote->'items') is distinct from 'array'
    or coalesce(p_quote->>'welcomeCouponHash','') !~ '^[a-f0-9]{64}$'
    or coalesce(p_quote->>'contentHash','') !~ '^[a-f0-9]{64}$'
    or coalesce(length(trim(p_quote->'buyer'->>'name')),0) not between 1 and 100
    or coalesce(length(p_quote->'buyer'->>'email'),0) not between 3 and 254
    or p_quote->>'expiresAt' is null then raise exception 'CHECKOUT_STALE'; end if;
  perform jt_private.checkout_require_current(p_quote);
  insert into jt_private.checkout_quotes(id,intent_id,intent_hash,shopper_hash,snapshot,expires_at)
    values((p_quote->>'id')::uuid,p_intent_id,p_intent_hash,p_shopper_hash,p_quote,(p_quote->>'expiresAt')::timestamptz)
    on conflict(intent_id) do nothing;
  return public.jt_checkout_quote_for_intent(p_shopper_hash,p_intent_id,p_intent_hash);
end $$;

-- Reserve when a provider attempt is created. Both Paystack and PayPal use this ledger.
create function jt_private.claim_welcome_payment()
returns trigger language plpgsql security invoker set search_path='' as $$
declare buyer text; coupon text;
begin
  select lower(trim(o.buyer_email)),q.snapshot->>'welcomeCouponHash' into buyer,coupon
    from jt_private.orders o join jt_private.checkout_assents a on a.order_id=o.id
    join jt_private.checkout_quotes q on q.id=a.quote_id where o.id=new.order_id;
  if not found then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(buyer,87841));
  if exists(select from jt_private.welcome_coupons w join jt_private.checkout_payment_attempts p on p.order_id=w.order_id
    where w.email=buyer and w.order_id<>new.order_id and p.status in ('initializing','pending','review'))
  then raise exception 'WELCOME_PAYMENT_IN_PROGRESS'; end if;
  if coupon is not null then
    if exists(select from jt_private.checkout_payment_attempts p join jt_private.orders o on o.id=p.order_id
      where lower(trim(o.buyer_email))=buyer and o.id<>new.order_id and p.status in ('initializing','pending','review'))
    then raise exception 'WELCOME_PAYMENT_IN_PROGRESS'; end if;
    if not jt_private.reserve_welcome_coupon(new.order_id,coupon) then raise exception 'WELCOME_COUPON_UNAVAILABLE'; end if;
  end if;
  return new;
end $$;
create trigger claim_welcome_payment before insert on jt_private.checkout_payment_attempts
for each row execute function jt_private.claim_welcome_payment();

create function public.jt_welcome_offer_ready()
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select from jt_private.checkout_policy where enabled)
$$;

revoke all on function public.jt_can_use_welcome_coupon(text,text), public.jt_allow_welcome_request(text,text),
  public.jt_welcome_offer_ready(), public.jt_checkout_save_welcome_quote(text,uuid,text,jsonb),
  jt_private.checkout_require_current(jsonb), jt_private.claim_welcome_payment() from public,anon,authenticated;
grant execute on function public.jt_can_use_welcome_coupon(text,text), public.jt_allow_welcome_request(text,text),
  public.jt_welcome_offer_ready(), public.jt_checkout_save_welcome_quote(text,uuid,text,jsonb),
  jt_private.checkout_require_current(jsonb), jt_private.claim_welcome_payment() to service_role;
notify pgrst, 'reload schema';
commit;
