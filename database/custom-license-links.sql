-- Requires paystack-live-kes and dashboard-sales-tally. No sales enablement.
create table jt_private.custom_proposals(
  offer_id uuid references jt_private.custom_offers(id),
  revision integer not null,
  token_hash text unique not null check(token_hash ~ '^[a-f0-9]{64}$'),
  line jsonb not null,
  issued_at timestamptz not null default now(),
  accepted_at timestamptz,
  quote_id uuid references jt_private.checkout_quotes(id),
  primary key(offer_id,revision)
);
alter table jt_private.custom_proposals enable row level security;
revoke all on jt_private.custom_proposals from public,anon,authenticated;
grant select,insert,update on jt_private.custom_proposals to service_role;

-- Only verified assets pinned to the exact published version can enter an offer.
create function jt_private.proposal_assets(p_beat uuid,p_version uuid,p_files jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind) order by f.position)
 from jt_private.beat_publications p
 cross join lateral jsonb_array_elements_text(p_files) with ordinality f(kind,position)
 join jt_private.beat_assets a on a.id=(p.snapshot->'assets'->>f.kind)::uuid and a.kind=f.kind and a.beat_id=p.beat_id
   and a.status='ready' and a.verified_at is not null and a.final_key='beats/'||p.beat_id||'/'||a.id
 where p.is_published and p.beat_id=p_beat and p.version=p_version and f.kind in ('mp3','wav','stems')
 having count(distinct f.kind)=jsonb_array_length(p_files) and count(*)>0
$$;

create function public.jt_issue_proposal(p_hash text,p_id uuid,p_data jsonb,p_version integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o jt_private.custom_offers; pub jt_private.beat_publications; files jsonb; result jsonb; agreement text;
begin
 perform jt_private.require_seller(p_hash);
 select * into o from jt_private.custom_offers where id=p_id and revision=p_version for update;
 if not found or o.status='Declined' or exists(select from jt_private.custom_proposals where offer_id=p_id and accepted_at is not null)
 then raise exception 'VERSION_CHANGED';end if;
 if p_data->>'status'='Declined' then return public.jt_update_custom_offer(p_hash,p_id,p_data,p_version);end if;
 select * into pub from jt_private.beat_publications where beat_id=o.beat_id and is_published for share;
 if not found or pub.version::text is distinct from p_data->>'publicationVersion' then raise exception 'VERSION_CHANGED';end if;
 files:=jt_private.proposal_assets(o.beat_id,pub.version,p_data->'delivery');
 if files is null or nullif(trim(p_data->>'terms'),'') is null or p_data->>'publishing' is null or p_data->>'master' is null
 then raise exception 'PROPOSAL_INCOMPLETE';end if;
 result:=public.jt_update_custom_offer(p_hash,p_id,p_data,p_version);
 select * into o from jt_private.custom_offers where id=p_id;
 agreement:=concat_ws(chr(10),'JOEL TRACKS CUSTOM LICENSE',o.reference||' / revision '||o.revision,
   'Beat: '||(pub.snapshot->>'title')||' ('||o.beat_id||')','Artist / label: '||o.artist,
   'Buyer contact: '||o.email,'Agreed price: USD '||o.price,
   'Files: '||(select string_agg(upper(kind),' + ' order by position) from jsonb_array_elements_text(p_data->'delivery') with ordinality f(kind,position)),
   'Publishing: '||o.publishing||'% artist / '||(100-o.publishing)||'% JT',
   'Master: '||o.master||'% artist / '||(100-o.master)||'% JT','','Custom terms',o.terms);
 insert into jt_private.custom_proposals(offer_id,revision,token_hash,line)
 values(o.id,o.revision,p_data->>'tokenHash',jsonb_build_object(
   'beatId',o.beat_id,'tierId','custom','title',pub.snapshot->>'title','publicationVersion',pub.version,
   'licenseName','Custom License','licenseVersion',o.revision,'templateVersion',o.reference||'-'||o.revision,
   'agreement',agreement,'priceCents',(o.price*100)::bigint,'exclusive',false,'delivery',p_data->'delivery','assets',files));
 return result||jsonb_build_object('agreement',agreement);
end $$;

-- Explicit POST acceptance. Opening the link is read-only and cannot accept or order.
create function public.jt_review_proposal(p_token_hash text,p_accept boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o jt_private.custom_offers; p jt_private.custom_proposals;
begin
 select c.* into o from jt_private.custom_offers c join jt_private.custom_proposals r on r.offer_id=c.id
 where r.token_hash=p_token_hash and c.revision=r.revision for update of c;
 if not found then raise exception 'PROPOSAL_UNAVAILABLE';end if;
 select * into p from jt_private.custom_proposals where token_hash=p_token_hash for update;
 if p.line->'assets' is distinct from jt_private.proposal_assets(o.beat_id,(p.line->>'publicationVersion')::uuid,p.line->'delivery')
 then raise exception 'PROPOSAL_UNAVAILABLE'; end if;
 if p_accept and p.accepted_at is null then
   update jt_private.custom_proposals set accepted_at=now() where token_hash=p_token_hash returning * into p;
   update jt_private.custom_offers set status='Terms agreed',unread=true,updated_at=now() where id=o.id;
 end if;
 return (p.line-'assets')||jsonb_build_object('reference',o.reference,'email',o.email,'artist',o.artist,
   'acceptedAt',p.accepted_at,'ordered',p.quote_id is not null);
end $$;

-- Seller status
create or replace function public.jt_seller_dashboard(p_hash text) returns jsonb language plpgsql security invoker set search_path='' as $$begin
 perform jt_private.require_seller(p_hash);
 return jsonb_build_object('settings',public.jt_store_settings(),'catalog',public.jt_public_catalog(),
 'unread',jsonb_build_object('offers',(select count(*) from jt_private.custom_offers where unread),'payments',(select count(*) from jt_private.orders where status='paid' and paid_at>coalesce((select seen_at from jt_private.dashboard_seen where kind='payments'),'epoch'::timestamptz))),
 'totals',jsonb_build_object('beats',(select count(*) from jt_private.beats),'published',(select count(*) from jt_private.beat_publications where is_published),'plays',(select coalesce(sum(plays),0) from jt_private.beat_activity_daily),'favorites',(select coalesce(sum(favorites),0) from jt_private.beat_activity_daily),'cart',(select coalesce(sum(cart),0) from jt_private.beat_activity_daily)),
 'paymentGroups',(select coalesce(jsonb_agg(g),'[]') from(select currency,status,count(*) as count,sum(total_cents) as cents from jt_private.orders group by currency,status)g),
 'payments',(select coalesce(jsonb_agg(p order by p.created desc),'[]') from(select o.reference,o.status,o.currency,o.total_cents as cents,o.created_at as created,o.buyer_email as email,(select coalesce(jsonb_agg(jsonb_build_object('title',i.beat_title,'license',i.license_name)),'[]') from jt_private.order_items i where i.order_id=o.id) as items from jt_private.orders o order by created_at desc limit 100)p),
 'salesByBeat',(select coalesce(jsonb_agg(t order by t.count desc),'[]') from(select i.beat_id as id,coalesce(max(b.title),max(i.beat_title)) as title,count(distinct o.id) as count from jt_private.order_items i join jt_private.orders o on o.id=i.order_id left join jt_private.beats b on b.id=i.beat_id where o.status='paid' group by i.beat_id,case when i.beat_id is null then i.beat_title else null end having count(distinct o.id)>0)t),
 'activity',(select coalesce(jsonb_agg(t order by t.day),'[]') from(select d::date as day,coalesce((select sum(a.plays) from jt_private.beat_activity_daily a where a.day=d::date),0) as plays,coalesce((select sum(o.total_cents) from jt_private.orders o where o.status='paid' and o.currency='USD' and o.paid_at::date=d::date),0) as cents from generate_series(current_date-29,current_date,interval '1 day')d)t),
 'perBeat',(select coalesce(jsonb_agg(t order by t.plays desc),'[]') from(select b.id,b.title,coalesce(sum(a.plays),0) as plays,coalesce(sum(a.favorites),0) as favorites,coalesce(sum(a.cart),0) as cart from jt_private.beats b left join jt_private.beat_activity_daily a on a.beat_id=b.id group by b.id,b.title)t),
 'offers',(select coalesce(jsonb_agg(o order by o.created desc),'[]') from(select r.accepted_at as "acceptedAt",r.line->'delivery' as delivery,c.id,c.reference,c.artist,c.email,c.price,c.publishing,c.master,c.terms,c.status,c.revision,c.unread,c.created_at as created,b.title,c.beat_id as "beatId" from jt_private.custom_offers c left join jt_private.custom_proposals r on r.offer_id=c.id and r.revision=c.revision join jt_private.beats b on b.id=c.beat_id order by c.created_at desc limit 100)o));
end $$;

create or replace function public.jt_checkout_quote_sources(p_cart jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare sources jsonb;
begin
  if jsonb_typeof(p_cart) is distinct from 'array' then raise exception 'CHECKOUT_STALE'; end if;
  if jsonb_array_length(p_cart) not between 1 and 25 or exists (
    select 1 from jsonb_array_elements(p_cart) as line
    where coalesce(line->>'beatId','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       or coalesce(line->>'tierId','') not in ('basic','premium','unlimited','custom')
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
  if exists(select from jsonb_array_elements(p_cart) l where l->>'tierId'='custom') then
    perform 1 from jt_private.custom_proposals r
      where r.token_hash in (select l->>'offerHash' from jsonb_array_elements(p_cart) l)
      order by r.token_hash for update;
    -- Keep the same line order for USD discount allocation and KES rounding.
    select jsonb_set(sources,'{items}',coalesce(jsonb_agg(matched.item order by cart.position),'[]'::jsonb))
    into sources
    from jsonb_array_elements(p_cart) with ordinality cart(item,position)
    cross join lateral (
      select fixed as item from jsonb_array_elements(sources->'items') fixed
        where fixed->>'beatId'=cart.item->>'beatId' and fixed->>'tierId'=cart.item->>'tierId'
      union all
      select r.line||jsonb_build_object('offerHash',r.token_hash)
      from jt_private.custom_proposals r join jt_private.custom_offers o on o.id=r.offer_id and o.revision=r.revision
      where cart.item->>'tierId'='custom' and o.beat_id=(cart.item->>'beatId')::uuid
        and o.email=cart.item->>'email' and o.status='Terms agreed' and r.accepted_at is not null
        and r.token_hash=cart.item->>'offerHash'
        and r.line->'assets'=jt_private.proposal_assets(o.beat_id,(r.line->>'publicationVersion')::uuid,r.line->'delivery')
    ) matched;
  end if;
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
  select jsonb_agg(jsonb_build_object('beatId',line->'beatId','tierId',line->'tierId','offerHash',line->'offerHash','email',p_snapshot->'buyer'->'email') order by line->>'beatId')
    into cart from jsonb_array_elements(p_snapshot->'items') as line;
  sources := public.jt_checkout_quote_sources(cart);
  if exists(select from jsonb_array_elements(cart) l join jt_private.custom_proposals r on r.token_hash=l->>'offerHash'
    where r.quote_id is not null and r.quote_id::text is distinct from p_snapshot->>'id')
  then raise exception 'CHECKOUT_STALE';end if;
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


-- Two browsers cannot reserve separate orders for one accepted proposal.
create function jt_private.claim_custom_proposals()
returns trigger language plpgsql security invoker set search_path='' as $$
declare item jsonb;
begin
 for item in select l from jt_private.checkout_quotes q cross join lateral jsonb_array_elements(q.snapshot->'items') l
     where q.id=new.quote_id and l->>'tierId'='custom' order by l->>'offerHash'
 loop
   update jt_private.custom_proposals set quote_id=new.quote_id
     where token_hash=item->>'offerHash' and accepted_at is not null and quote_id is null;
   if not found then raise exception 'CHECKOUT_STALE';end if;
 end loop;
 return new;
end $$;
create trigger claim_custom_proposals before insert on jt_private.checkout_assents
for each row execute function jt_private.claim_custom_proposals();
revoke all on function jt_private.claim_custom_proposals(),jt_private.proposal_assets(uuid,uuid,jsonb),
 public.jt_issue_proposal(text,uuid,jsonb,integer), public.jt_review_proposal(text,boolean) from public,anon,authenticated;
grant execute on function jt_private.proposal_assets(uuid,uuid,jsonb),
 public.jt_issue_proposal(text,uuid,jsonb,integer), public.jt_review_proposal(text,boolean) to service_role;

notify pgrst, 'reload schema';
