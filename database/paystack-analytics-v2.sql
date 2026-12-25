-- Preserve the original RPC for existing deployments. Both lease the same rows.
create function public.jt_claim_paystack_analytics_v2()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare jobs jsonb;
begin
  delete from jt_private.purchase_analytics where created_at < now()-interval '30 days';
  with ready as (
    select x.order_id,coalesce(o.paid_at,a.verified_at) as occurred,a.status as outcome,
      q.snapshot, o.total_cents, coalesce((q.snapshot#>>'{fx,welcomeDiscountCents}')::bigint,0) as welcome_cents
    from jt_private.purchase_analytics x
    join jt_private.orders o on o.id=x.order_id
    join jt_private.checkout_payment_attempts a on a.order_id=o.id
    join jt_private.checkout_assents s on s.order_id=o.id
    join jt_private.checkout_quotes q on q.id=s.quote_id
    where x.retry_at<=now() and o.currency='KES' and q.snapshot ? 'fx'
      and ((a.status='paid' and o.status='paid' and o.provider_capture_id like 'paystack:live:%')
        or (a.status in ('failed','abandoned') and a.verified_at is not null
          and o.status='cancelled' and o.provider_capture_id is null))
    order by x.retry_at limit 20 for update of x skip locked
  ), leased as (
    update jt_private.purchase_analytics x set retry_at=now()+interval '2 minutes'
    from ready r where x.order_id=r.order_id
    returning x.*,r.occurred,r.snapshot,r.total_cents,r.outcome,r.welcome_cents
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'visitor',visitor,'session',session_id,'purchase',purchase_event,'coupon',coupon_event,
    'timestamp',occurred,'outcome',outcome,'welcome',welcome_cents>0,
    'totalKes',total_cents,'totalUsd',(snapshot#>>'{fx,totalCents}')::bigint,
    'welcomeUsd',welcome_cents,'bulkUsd',(snapshot#>>'{fx,discountCents}')::bigint-welcome_cents,
    'tiers',jsonb_path_query_array(snapshot,'$.items[*].tierId'),
    'beatIds',jsonb_path_query_array(snapshot,'$.items[*].beatId'),
    'lineKes',jsonb_path_query_array(snapshot,'$.items[*].totalCents')
  )),'[]'::jsonb) into jobs from leased;
  return jobs;
end $$;
revoke execute on function public.jt_claim_paystack_analytics_v2() from public,anon,authenticated;
grant execute on function public.jt_claim_paystack_analytics_v2() to service_role;
