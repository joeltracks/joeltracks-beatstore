-- Requires checkout-paypal.sql. Test locally before any hosted migration.
begin;

create table jt_private.checkout_paypal_events (
  id text primary key check (id ~ '^[A-Za-z0-9-]{8,96}$'),
  event_type text not null check (event_type in (
    'CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.COMPLETED',
    'PAYMENT.CAPTURE.DECLINED', 'PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED',
    'PAYMENT.REFUND.PENDING', 'PAYMENT.REFUND.FAILED', 'CUSTOMER.DISPUTE.CREATED',
    'CUSTOMER.DISPUTE.UPDATED', 'CUSTOMER.DISPUTE.RESOLVED'
  )),
  paypal_order_id text check (paypal_order_id ~ '^[A-Z0-9]{8,36}$'),
  paypal_capture_id text check (paypal_capture_id ~ '^[A-Z0-9]{8,36}$'),
  occurred_at timestamptz not null check (isfinite(occurred_at)),
  received_at timestamptz not null default clock_timestamp(),
  reference text references jt_private.checkout_payment_attempts(reference),
  disposition text not null default 'pending' check (disposition in ('pending','processed','review','unmatched')),
  processed_at timestamptz
);
alter table jt_private.checkout_paypal_events enable row level security;
revoke all on jt_private.checkout_paypal_events from public,anon,authenticated;
grant select,insert,update on jt_private.checkout_paypal_events to service_role;
create index on jt_private.checkout_paypal_events (disposition, received_at);

create function public.jt_checkout_record_paypal_event(p_event jsonb)
returns text language plpgsql security invoker set search_path='' as $$
declare event jt_private.checkout_paypal_events;
begin
  insert into jt_private.checkout_paypal_events
    (id,event_type,paypal_order_id,paypal_capture_id,occurred_at)
    values(p_event->>'id',p_event->>'type',p_event->>'orderId',p_event->>'captureId',(p_event->>'occurredAt')::timestamptz)
    on conflict(id) do nothing;
  select * into strict event from jt_private.checkout_paypal_events where id=p_event->>'id';
  if event.event_type is distinct from p_event->>'type'
    or event.paypal_order_id is distinct from p_event->>'orderId'
    or event.paypal_capture_id is distinct from p_event->>'captureId'
    or event.occurred_at is distinct from (p_event->>'occurredAt')::timestamptz
    then raise exception 'CHECKOUT_EVENT_CONFLICT'; end if;
  return event.disposition;
end $$;

create function jt_private.checkout_paypal_event_matches(
  p_latest jt_private.checkout_payment_attempts, p_event jt_private.checkout_paypal_events
)
returns boolean language sql immutable security invoker set search_path='' as $$
  select p_latest.provider='paypal' and (
    (p_event.paypal_order_id=p_latest.paypal_order_id and
      (p_event.paypal_capture_id is null or p_latest.paypal_capture_id is null or p_event.paypal_capture_id=p_latest.paypal_capture_id))
    or (p_event.paypal_order_id is null and p_event.paypal_capture_id=p_latest.paypal_capture_id)
  )
$$;

create function public.jt_checkout_paypal_attempt_for_event(p_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jt_private.checkout_attempt_json(a.reference)
  from jt_private.checkout_paypal_events e
  join jt_private.checkout_payment_attempts a on (
    a.paypal_order_id=e.paypal_order_id or (e.paypal_order_id is null and a.paypal_capture_id=e.paypal_capture_id))
  where e.id=p_id and jt_private.checkout_paypal_event_matches(a,e)
$$;

create function public.jt_checkout_claim_paypal_event_capture(p_reference text,p_order_id text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  update jt_private.checkout_payment_attempts a set paypal_capture_claimed_at=clock_timestamp()
    from jt_private.orders o
    where a.reference=p_reference and a.paypal_order_id=p_order_id
      and a.provider='paypal' and a.status='pending' and a.paypal_capture_claimed_at is null
      and o.id=a.order_id and o.status='pending';
  return found;
end $$;

create function public.jt_checkout_finish_paypal_event(
  p_id text,p_disposition text,p_reference text default null,p_observation jsonb default null
)
returns void language plpgsql security invoker set search_path='' as $$
declare
  event jt_private.checkout_paypal_events;
  target jt_private.checkout_payment_attempts;
  applied jsonb;
begin
  select * into strict event from jt_private.checkout_paypal_events where id=p_id for update;
  if event.disposition<>'pending' then return; end if;
  if coalesce(p_disposition,'') not in ('processed','review','unmatched') or
     (p_reference is null)<>(p_disposition='unmatched') or
     (p_observation is not null and p_reference is null) then raise exception 'CHECKOUT_EVENT_CONFLICT'; end if;
  if p_reference is not null then
    select * into strict target from jt_private.checkout_payment_attempts where reference=p_reference for update;
    if jt_private.checkout_paypal_event_matches(target,event) is distinct from true
      then raise exception 'CHECKOUT_EVENT_CONFLICT'; end if;
  end if;
  if p_observation is not null then
    if event.event_type not in ('CHECKOUT.ORDER.APPROVED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.DECLINED')
      or p_observation->>'providerOrderId' is distinct from target.paypal_order_id
      or (event.event_type<>'CHECKOUT.ORDER.APPROVED' and p_observation->>'status'<>'review' and
          (event.paypal_capture_id is null or event.paypal_capture_id is distinct from p_observation->>'captureId'))
      then raise exception 'CHECKOUT_EVENT_CONFLICT'; end if;
    applied := public.jt_checkout_apply_paypal_observation(p_reference,p_observation,clock_timestamp());
    if applied->>'status'='review' then p_disposition := 'review'; end if;
  end if;
  update jt_private.checkout_paypal_events set reference=p_reference,
    disposition=p_disposition,processed_at=clock_timestamp() where id=p_id;
end $$;

revoke all on function public.jt_checkout_record_paypal_event(jsonb),
  jt_private.checkout_paypal_event_matches(jt_private.checkout_payment_attempts,jt_private.checkout_paypal_events),
  public.jt_checkout_paypal_attempt_for_event(text),public.jt_checkout_claim_paypal_event_capture(text,text),
  public.jt_checkout_finish_paypal_event(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.jt_checkout_record_paypal_event(jsonb),
  jt_private.checkout_paypal_event_matches(jt_private.checkout_payment_attempts,jt_private.checkout_paypal_events),
  public.jt_checkout_paypal_attempt_for_event(text),public.jt_checkout_claim_paypal_event_capture(text,text),
  public.jt_checkout_finish_paypal_event(text,text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;
