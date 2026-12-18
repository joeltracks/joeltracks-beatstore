-- Welcome coupon and confirmed marketing list. Apply to the local checkout database first.
begin;

create table jt_private.welcome_coupons (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(btrim(email)) and length(email) between 3 and 254),
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  issued_at timestamptz not null default now(),
  order_id uuid unique references jt_private.orders(id)
);
alter table jt_private.welcome_coupons enable row level security;

create table jt_private.marketing_subscribers (
  email text primary key check (email = lower(btrim(email)) and length(email) between 3 and 254),
  confirmation_hash text not null unique check (confirmation_hash ~ '^[a-f0-9]{64}$'),
  unsubscribe_hash text not null unique check (unsubscribe_hash ~ '^[a-f0-9]{64}$'),
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz,
  withdrawn_at timestamptz
);
alter table jt_private.marketing_subscribers enable row level security;

create view jt_private.active_marketing_subscribers with (security_invoker=true) as
  select email, confirmed_at from jt_private.marketing_subscribers
  where confirmed_at is not null and withdrawn_at is null;

revoke all on jt_private.welcome_coupons, jt_private.marketing_subscribers from public, anon, authenticated;
grant select, insert, update on jt_private.welcome_coupons, jt_private.marketing_subscribers to service_role;
revoke all on jt_private.active_marketing_subscribers from public, anon, authenticated;
grant select on jt_private.active_marketing_subscribers to service_role;

create function public.jt_issue_welcome_coupon(p_email text, p_code_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare buyer text := lower(btrim(p_email));
begin
  if buyer is null or length(buyer) not between 3 and 254 or
     coalesce(p_code_hash,'') !~ '^[a-f0-9]{64}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(buyer,87841));
  if exists (select from jt_private.orders where lower(btrim(buyer_email))=buyer
             and (paid_at is not null or status in ('paid','refunded'))) then return false; end if;
  insert into jt_private.welcome_coupons(email,code_hash) values(buyer,p_code_hash)
    on conflict(email) do nothing;
  return exists(select from jt_private.welcome_coupons where email=buyer and code_hash=p_code_hash and order_id is null);
end $$;

-- Call as part of accepting a frozen discounted quote, in the order transaction.
create function jt_private.reserve_welcome_coupon(p_order_id uuid, p_code_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare buyer text;
begin
  select lower(btrim(o.buyer_email)) into buyer from jt_private.orders o
    where o.id=p_order_id and o.status='pending' for update;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(buyer,87841));
  if exists (select from jt_private.orders where lower(btrim(buyer_email))=buyer
             and (paid_at is not null or status in ('paid','refunded'))) then return false; end if;
  update jt_private.welcome_coupons set order_id=p_order_id
    where email=buyer and code_hash=p_code_hash and (order_id is null or order_id=p_order_id);
  return found;
end $$;

-- A request by itself does not make the address eligible to receive marketing.
create function public.jt_request_marketing_opt_in(p_email text, p_confirmation_hash text, p_unsubscribe_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare buyer text := lower(btrim(p_email));
begin
  if buyer is null or length(buyer) not between 3 and 254 or
     coalesce(p_confirmation_hash,'') !~ '^[a-f0-9]{64}$' or
     coalesce(p_unsubscribe_hash,'') !~ '^[a-f0-9]{64}$' or
     p_confirmation_hash=p_unsubscribe_hash then return false; end if;
  insert into jt_private.marketing_subscribers(email,confirmation_hash,unsubscribe_hash)
    values(buyer,p_confirmation_hash,p_unsubscribe_hash)
    on conflict(email) do update set confirmation_hash=excluded.confirmation_hash,
      unsubscribe_hash=excluded.unsubscribe_hash, requested_at=clock_timestamp()
    where marketing_subscribers.confirmed_at is null or marketing_subscribers.withdrawn_at is not null;
  return found;
end $$;

create function public.jt_confirm_marketing_opt_in(p_confirmation_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  update jt_private.marketing_subscribers set confirmed_at=clock_timestamp(), withdrawn_at=null
    where confirmation_hash=p_confirmation_hash and (confirmed_at is null or requested_at>confirmed_at)
      and (withdrawn_at is null or requested_at>withdrawn_at);
  return found;
end $$;

create function public.jt_unsubscribe_marketing(p_unsubscribe_hash text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  update jt_private.marketing_subscribers set withdrawn_at=clock_timestamp()
    where unsubscribe_hash=p_unsubscribe_hash and (withdrawn_at is null or requested_at>withdrawn_at);
  return found;
end $$;

revoke all on function public.jt_issue_welcome_coupon(text,text), jt_private.reserve_welcome_coupon(uuid,text),
  public.jt_request_marketing_opt_in(text,text,text), public.jt_confirm_marketing_opt_in(text),
  public.jt_unsubscribe_marketing(text) from public, anon, authenticated;
grant execute on function public.jt_issue_welcome_coupon(text,text), jt_private.reserve_welcome_coupon(uuid,text),
  public.jt_request_marketing_opt_in(text,text,text), public.jt_confirm_marketing_opt_in(text),
  public.jt_unsubscribe_marketing(text) to service_role;

notify pgrst, 'reload schema';
commit;
