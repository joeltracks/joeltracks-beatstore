\set ON_ERROR_STOP on
begin;

do $$
begin
  if has_table_privilege('anon','jt_private.welcome_coupons','select')
    or has_table_privilege('authenticated','jt_private.marketing_subscribers','select')
    or has_table_privilege('authenticated','jt_private.active_marketing_subscribers','select')
    or has_function_privilege('anon','public.jt_issue_welcome_coupon(text,text)','execute')
    or has_function_privilege('authenticated','public.jt_confirm_marketing_opt_in(text)','execute')
    or has_function_privilege('authenticated','public.jt_unsubscribe_marketing(text)','execute') then
    raise exception 'Welcome offer data is accessible to a browser role';
  end if;
end $$;

set local role service_role;

do $$
declare
  buyer text := gen_random_uuid()::text||'@example.test';
  repeat_buyer text := gen_random_uuid()::text||'@example.test';
  different text := gen_random_uuid()::text||'@example.test';
  first_order uuid := gen_random_uuid();
  another_order uuid := gen_random_uuid();
  wrong_buyer_order uuid := gen_random_uuid();
  code_hash text := replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','');
begin
  insert into jt_private.orders(id,reference,buyer_email,status,currency,total_cents)
    values(first_order,'JT-'||replace(first_order::text,'-',''),buyer,'pending','USD',3750),
          (another_order,'JT-'||replace(another_order::text,'-',''),buyer,'pending','USD',3750),
          (wrong_buyer_order,'JT-'||replace(wrong_buyer_order::text,'-',''),different,'pending','USD',3750);
  insert into jt_private.orders(reference,buyer_email,status,currency,total_cents,paid_at,provider_capture_id)
    values('JT-'||replace(gen_random_uuid()::text,'-',''),upper(repeat_buyer),'paid','USD',5000,now(),gen_random_uuid()::text);

  assert public.jt_issue_welcome_coupon(upper(buyer),code_hash), 'new buyer can claim a coupon';
  assert public.jt_issue_welcome_coupon(buyer,code_hash), 'safe retry uses the same code';
  assert not public.jt_issue_welcome_coupon(buyer,repeat('9',64)), 'retry never creates a second code';
  assert not public.jt_issue_welcome_coupon(repeat_buyer,repeat('1',64)), 'returning buyer is ineligible';
  assert not jt_private.reserve_welcome_coupon(wrong_buyer_order,code_hash), 'code belongs to the recipient';
  assert not jt_private.reserve_welcome_coupon(first_order,repeat('2',64)), 'incorrect code cannot reserve an order';
  assert jt_private.reserve_welcome_coupon(first_order,code_hash), 'first order reserves the code';
  assert jt_private.reserve_welcome_coupon(first_order,code_hash), 'same order can retry its reservation';
  assert not jt_private.reserve_welcome_coupon(another_order,code_hash), 'a second order cannot reuse the code';
  assert not exists(select from jt_private.marketing_subscribers where email=buyer), 'coupon alone does not enroll buyer';

  assert public.jt_request_marketing_opt_in(buyer,repeat('3',64),repeat('4',64));
  assert exists(select from jt_private.marketing_subscribers where email=buyer and confirmed_at is null);
  assert not exists(select from jt_private.active_marketing_subscribers where email=buyer);
  assert not public.jt_confirm_marketing_opt_in(repeat('a',64)), 'confirmation requires the emailed token';
  assert public.jt_confirm_marketing_opt_in(repeat('3',64));
  assert exists(select from jt_private.active_marketing_subscribers where email=buyer);
  assert not public.jt_confirm_marketing_opt_in(repeat('3',64)), 'confirmation is single-use';
  assert public.jt_unsubscribe_marketing(repeat('4',64));
  assert not exists(select from jt_private.active_marketing_subscribers where email=buyer);
  assert exists(select from jt_private.marketing_subscribers where email=buyer and withdrawn_at is not null);
  assert not public.jt_confirm_marketing_opt_in(repeat('3',64)), 'old link cannot reverse opt-out';
  assert public.jt_request_marketing_opt_in(buyer,repeat('5',64),repeat('6',64));
  assert exists(select from jt_private.marketing_subscribers where email=buyer and withdrawn_at is not null);
  assert public.jt_confirm_marketing_opt_in(repeat('5',64)), 'new consent can reactivate subscription';
  assert exists(select from jt_private.marketing_subscribers where email=buyer and withdrawn_at is null);
end $$;

rollback;
