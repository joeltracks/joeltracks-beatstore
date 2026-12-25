-- Run via psql in an empty local database with Supabase roles. No real orders.
\set ON_ERROR_STOP on
begin;
create schema jt_private;
create table jt_private.orders(id uuid primary key,status text,paid_at timestamptz,provider_capture_id text,total_cents bigint,currency text);
create table jt_private.checkout_payment_attempts(order_id uuid,reference text,status text,verified_at timestamptz);
create table jt_private.checkout_assents(order_id uuid,quote_id uuid);
create table jt_private.checkout_quotes(id uuid,snapshot jsonb);
grant usage on schema jt_private to service_role;
grant all on all tables in schema jt_private to service_role;
\i database/paystack-analytics.sql
\i database/paystack-analytics-v2.sql
set local role service_role;
do $$
declare
  oid uuid:=gen_random_uuid();
  sid uuid:=gen_random_uuid();
  result jsonb;
  state text;
begin
  assert not has_function_privilege('anon','public.jt_claim_paystack_analytics_v2()','execute');
  assert not has_function_privilege('authenticated','public.jt_claim_paystack_analytics_v2()','execute');
  insert into jt_private.orders values(oid,'pending',null,null,1657500,'KES');
  insert into jt_private.checkout_payment_attempts values(oid,'fixture','pending',null);
  insert into jt_private.checkout_assents values(oid,oid);
  insert into jt_private.checkout_quotes values(oid,'{"fx":{"totalCents":12750,"discountCents":7250,"welcomeDiscountCents":4250},"items":[{"beatId":"one","tierId":"premium","totalCents":828750},{"beatId":"two","tierId":"premium","totalCents":828750}]}');
  assert public.jt_claim_paystack_analytics_v2()='[]'::jsonb;
  foreach state in array array['failed','abandoned','paid'] loop
    update jt_private.orders set status='pending';
    update jt_private.checkout_payment_attempts set status='pending',verified_at=null;
    perform public.jt_attribute_paystack('fixture',gen_random_uuid(),sid);
    assert public.jt_claim_paystack_analytics_v2()='[]'::jsonb;
    update jt_private.checkout_payment_attempts set status=state;
    if state='paid' then
      update jt_private.orders set status='paid',paid_at=now(),provider_capture_id='paystack:test:123';
      assert public.jt_claim_paystack_analytics_v2()='[]'::jsonb;
      update jt_private.orders set provider_capture_id='paystack:live:123';
    else
      update jt_private.orders set status='cancelled';
      assert public.jt_claim_paystack_analytics_v2()='[]'::jsonb;
    end if;
    update jt_private.checkout_payment_attempts set verified_at=now();
    result:=public.jt_claim_paystack_analytics_v2();
    assert result#>>'{0,outcome}'=state and result#>>'{0,session}'=sid::text;
    assert result#>>'{0,bulkUsd}'='3000' and result#>>'{0,welcomeUsd}'='4250';
    assert result#>>'{0,totalUsd}'='12750' and result#>>'{0,totalKes}'='1657500';
    assert result#>>'{0,beatIds,1}'='two' and result#>>'{0,lineKes,1}'='828750';
    assert public.jt_claim_paystack_analytics_v2()='[]'::jsonb;
    update jt_private.purchase_analytics set retry_at=now();
    assert public.jt_claim_paystack_analytics_v2()=result;
    perform public.jt_ack_paystack_analytics(array[(result#>>'{0,purchase}')::uuid]);
    assert not exists(select from jt_private.purchase_analytics);
  end loop;
end $$;
rollback;
