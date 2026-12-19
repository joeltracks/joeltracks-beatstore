-- Local sandbox with a pending synthetic Paystack attempt. Roll back all fixture changes.
\set ON_ERROR_STOP on
begin;
set local role service_role;
do $$
declare
  a jt_private.checkout_payment_attempts;
  visitor uuid:=gen_random_uuid();
  sid uuid:=gen_random_uuid();
  job jsonb;
begin
  assert not has_function_privilege('anon','public.jt_claim_paystack_analytics()','execute');
  assert not has_function_privilege('authenticated','public.jt_attribute_paystack(text,uuid,uuid)','execute');
  select p.* into strict a from jt_private.checkout_payment_attempts p
    join jt_private.orders o on o.id=p.order_id where o.status='pending' and p.status='pending' limit 1;
  perform public.jt_attribute_paystack(a.reference,visitor,sid);
  perform public.jt_attribute_paystack(a.reference,gen_random_uuid(),gen_random_uuid());
  assert public.jt_claim_paystack_analytics()='[]'::jsonb;
  update jt_private.orders set status='paid',paid_at=now(),provider_capture_id='paystack:test:123' where id=a.order_id;
  assert public.jt_claim_paystack_analytics()='[]'::jsonb;
  update jt_private.orders set provider_capture_id='paystack:live:123456789123' where id=a.order_id;
  job:=public.jt_claim_paystack_analytics();
  assert jsonb_array_length(job)=1 and job#>>'{0,visitor}'=visitor::text and job#>>'{0,session}'=sid::text;
  assert job#>>'{0,tiers,0}' is not null;
  assert public.jt_claim_paystack_analytics()='[]'::jsonb;
  update jt_private.purchase_analytics set retry_at=now() where order_id=a.order_id;
  assert public.jt_claim_paystack_analytics()=job;
  perform public.jt_ack_paystack_analytics(array[(job#>>'{0,purchase}')::uuid]);
  perform public.jt_attribute_paystack(a.reference,visitor,sid);
  assert public.jt_claim_paystack_analytics()='[]'::jsonb;
end $$;
rollback;
