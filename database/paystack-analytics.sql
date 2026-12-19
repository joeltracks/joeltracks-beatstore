-- One consented attribution per order. Settlement is read-only to this queue.
create table jt_private.purchase_analytics (
  order_id uuid primary key references jt_private.orders(id) on delete cascade,
  visitor uuid not null,
  session_id uuid not null,
  purchase_event uuid not null default gen_random_uuid(),
  coupon_event uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  retry_at timestamptz not null default now()
);
alter table jt_private.purchase_analytics enable row level security;
revoke all on jt_private.purchase_analytics from public, anon, authenticated;
grant select, insert, update, delete on jt_private.purchase_analytics to service_role;

create function public.jt_attribute_paystack(p_reference text, p_visitor uuid, p_session uuid)
returns void language sql security invoker set search_path='' as $$
  insert into jt_private.purchase_analytics(order_id,visitor,session_id)
  select a.order_id,p_visitor,p_session from jt_private.checkout_payment_attempts a
  join jt_private.orders o on o.id=a.order_id
  where a.reference=p_reference and a.status='pending' and o.status='pending'
  on conflict (order_id) do nothing;
$$;

create function public.jt_claim_paystack_analytics()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare jobs jsonb;
begin
  delete from jt_private.purchase_analytics where created_at < now()-interval '30 days';
  with ready as (
    select x.order_id,o.paid_at,q.snapshot
    from jt_private.purchase_analytics x
    join jt_private.orders o on o.id=x.order_id
    join jt_private.checkout_assents s on s.order_id=o.id
    join jt_private.checkout_quotes q on q.id=s.quote_id
    where x.retry_at<=now() and o.status='paid' and o.provider_capture_id like 'paystack:live:%'
    order by x.retry_at limit 20 for update of x skip locked
  ), leased as (
    update jt_private.purchase_analytics x set retry_at=now()+interval '2 minutes'
    from ready r where x.order_id=r.order_id
    returning x.*,r.paid_at,r.snapshot
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'visitor',visitor,'session',session_id,'purchase',purchase_event,'coupon',coupon_event,
    'timestamp',paid_at,'welcome',coalesce((snapshot#>>'{fx,welcomeDiscountCents}')::bigint,
      (snapshot->>'welcomeDiscountCents')::bigint,0)>0,
    'tiers', (select jsonb_agg(item->>'tierId' order by ordinal)
      from jsonb_array_elements(snapshot->'items') with ordinality as lines(item,ordinal))
  )),'[]'::jsonb) into jobs from leased;
  return jobs;
end $$;

create function public.jt_ack_paystack_analytics(p_events uuid[])
returns void language sql security invoker set search_path='' as $$
  delete from jt_private.purchase_analytics where purchase_event=any(p_events);
$$;
revoke execute on function public.jt_attribute_paystack(text,uuid,uuid),
  public.jt_claim_paystack_analytics(),public.jt_ack_paystack_analytics(uuid[]) from public,anon,authenticated;
grant execute on function public.jt_attribute_paystack(text,uuid,uuid),
  public.jt_claim_paystack_analytics(),public.jt_ack_paystack_analytics(uuid[]) to service_role;
