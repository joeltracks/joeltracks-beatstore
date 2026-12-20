-- Explicit, one-time reminders. No addition to the marketing list.
create table jt_private.cart_reminders(
 id uuid primary key default gen_random_uuid(),
 email text not null unique, items jsonb not null, cancel_hash text not null unique,
 requested_at timestamptz not null default now(), ticket uuid unique, ticket_at timestamptz,
 claimed_at timestamptz, link_hash text unique, result text check(result in ('sent','review'))
);
create table jt_private.cart_suppression(email_hash text primary key);
alter table jt_private.cart_reminders enable row level security;
alter table jt_private.cart_suppression enable row level security;
revoke all on jt_private.cart_reminders,jt_private.cart_suppression from public,anon,authenticated;
grant select,insert,update,delete on jt_private.cart_reminders to service_role;
grant select,insert on jt_private.cart_suppression to service_role;

create function public.jt_request_cart(p_email text,p_items jsonb,p_cancel text,p_ip text)
returns boolean language plpgsql set search_path='' as $$
begin
 if not jt_private.allow_access_request('cart-ip:'||p_ip,5)
   or not jt_private.allow_access_request('cart-mail:'||encode(sha256(convert_to(p_email,'UTF8')),'hex'),3)
   then return false; end if;
 if jsonb_array_length(p_items) not between 1 and 30 or exists(
   select from jsonb_array_elements(p_items) i left join jt_private.beat_publications p on p.beat_id=(i->>'beatId')::uuid
   where p.is_published is not true or i->>'tierId' not in ('basic','premium','unlimited')
 ) then return false; end if;
 insert into jt_private.cart_reminders(email,items,cancel_hash) values(p_email,p_items,p_cancel)
 on conflict(email) do update set requested_at=now(),items=p_items,cancel_hash=p_cancel,ticket=null,ticket_at=null,
    claimed_at=null,link_hash=null,result=null
 where coalesce(cart_reminders.claimed_at,cart_reminders.requested_at)<now()-interval '7 days';
 return found;
end $$;

create function public.jt_cart_action(p_hash text,p_action text)
returns jsonb language plpgsql set search_path='' as $$
declare r jt_private.cart_reminders;
begin
 if p_action='cancel' then
   delete from jt_private.cart_reminders where cancel_hash=p_hash and claimed_at is null;
   return 'true';
 end if;
 select * into r from jt_private.cart_reminders where link_hash=p_hash and claimed_at>now()-interval '7 days' for update;
 if not found then return null; end if;
 if p_action='restore' then return r.items; end if;
 if p_action='unsubscribe' then
   insert into jt_private.cart_suppression values(encode(sha256(convert_to(r.email,'UTF8')),'hex')) on conflict do nothing;
   delete from jt_private.cart_reminders where id=r.id;
   return 'true';
 end if;
 return null;
end $$;

create function public.jt_claim_cart(p_ticket uuid,p_link text)
returns jsonb language plpgsql set search_path='' as $$
declare r jt_private.cart_reminders;
begin
 select * into r from jt_private.cart_reminders where ticket=p_ticket and ticket_at>=now()-interval '5 minutes'
   and claimed_at is null and requested_at<=now()-interval '24 hours' for update;
 if not found then return null; end if;
 if exists(select from jt_private.orders where lower(btrim(buyer_email))=r.email and paid_at>=r.requested_at)
   or exists(select from jt_private.marketing_subscribers where email=r.email and withdrawn_at is not null)
   or exists(select from jt_private.cart_suppression where email_hash=encode(sha256(convert_to(r.email,'UTF8')),'hex'))
   or not exists(select from jsonb_array_elements(r.items) i join jt_private.beat_publications p
     on p.beat_id=(i->>'beatId')::uuid and p.is_published)
 then
   delete from jt_private.cart_reminders where id=r.id;
   return null;
 end if;
 update jt_private.cart_reminders set claimed_at=now(),link_hash=p_link,ticket=null,result='review' where id=r.id;
 return jsonb_build_object('email',r.email,'id',r.id);
end $$;

create function public.jt_cart_sent(p_id uuid) returns void language sql set search_path='' as $$
 update jt_private.cart_reminders set result='sent' where id=p_id and claimed_at is not null
$$;
revoke all on function public.jt_request_cart(text,jsonb,text,text),public.jt_cart_action(text,text),
 public.jt_claim_cart(uuid,text),public.jt_cart_sent(uuid) from public,anon,authenticated;
grant execute on function public.jt_request_cart(text,jsonb,text,text),public.jt_cart_action(text,text),
 public.jt_claim_cart(uuid,text),public.jt_cart_sent(uuid) to service_role;

-- Queue only short-lived, single-use tickets. No recipient data or server keys in cron.
create function jt_private.dispatch_carts() returns void language plpgsql set search_path='' as $$
declare t uuid;
begin
 delete from jt_private.cart_reminders where coalesce(claimed_at,requested_at)<now()-interval '7 days';
 for t in update jt_private.cart_reminders set ticket=gen_random_uuid(),ticket_at=now() where id in (
   select id from jt_private.cart_reminders where claimed_at is null and requested_at<=now()-interval '24 hours'
   and (ticket_at is null or ticket_at<now()-interval '10 minutes') order by requested_at limit 10 for update skip locked
 ) returning ticket loop
   perform net.http_post(url:='https://joeltracks.vercel.app/api/internal/cart-reminder',
     body:=jsonb_build_object('ticket',t),headers:='{"Content-Type":"application/json","Origin":"https://joeltracks.vercel.app"}'::jsonb,
     timeout_milliseconds:=30000);
 end loop;
end $$;
revoke all on function jt_private.dispatch_carts() from public,anon,authenticated;
notify pgrst,'reload schema';
