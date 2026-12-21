begin;
create table jt_private.campaigns (
  id uuid primary key, subject text not null, message text not null,
  created_at timestamptz not null default now()
);
create table jt_private.campaign_deliveries (
  campaign_id uuid references jt_private.campaigns(id), email text,
  confirmed_at timestamptz not null, unsubscribe_hash text unique,
  state text not null default 'queued' check(state in ('queued','sending','sent','review','skipped')),
  primary key(campaign_id,email)
);
alter table jt_private.campaigns enable row level security;
alter table jt_private.campaign_deliveries enable row level security;
grant select,insert on jt_private.campaigns to service_role;
grant select,insert,update on jt_private.campaign_deliveries to service_role;

create function public.jt_audience(p_hash text) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 perform jt_private.require_seller(p_hash);
 return jsonb_build_object(
 'subscribers',coalesce((select jsonb_agg(jsonb_build_object('email',email,'requested',requested_at,
 'confirmed',confirmed_at,'status',case when withdrawn_at>=requested_at then 'Unsubscribed'
 when withdrawn_at is null and confirmed_at is not null then 'Confirmed' else 'Pending' end)
 order by requested_at desc) from jt_private.marketing_subscribers),'[]'),
 'orders',coalesce((select jsonb_agg(jsonb_build_object('email',lower(trim(o.buyer_email)),
 'reference',o.reference,'date',o.paid_at,'currency',o.currency,'cents',o.total_cents,
 'items',(select string_agg(i.beat_title||' · '||i.license_name,', ') from jt_private.order_items i where i.order_id=o.id))
 order by o.paid_at desc) from jt_private.orders o where o.status='paid'),'[]'),
 'leads',coalesce((select jsonb_agg(l order by l.acquired desc) from (
 select email,issued_at acquired,'Welcome coupon' as source,exists(select 1 from jt_private.orders o
 where o.status='paid' and lower(trim(o.buyer_email))=w.email and o.paid_at>=w.issued_at) converted
 from jt_private.welcome_coupons w union all
 select lower(trim(email)),min(created_at),'Custom offer',null from jt_private.custom_offers group by lower(trim(email))) l),'[]'),
 'campaigns',coalesce((select jsonb_agg(c order by c.created desc) from (
 select a.id,a.subject,a.created_at created,count(*) filter(where state='queued') queued,
 count(*) filter(where state='sent') sent,count(*) filter(where state='skipped') skipped,
 count(*) filter(where state in ('review','sending')) review
 from jt_private.campaigns a join jt_private.campaign_deliveries d on a.id=d.campaign_id group by a.id) c),'[]'));
end $$;

-- Freeze recipients at review confirmation. Never accept recipient addresses from the browser.
create function public.jt_campaign_start(p_hash text,p_id uuid,p_subject text,p_message text,p_count integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 perform jt_private.require_seller(p_hash);
 insert into jt_private.campaigns(id,subject,message) values(p_id,p_subject,p_message)
 on conflict do nothing;
 if not found then return false; end if;
 insert into jt_private.campaign_deliveries(campaign_id,email,confirmed_at)
 select p_id,email,confirmed_at from jt_private.active_marketing_subscribers;
 get diagnostics n=row_count;
 if n=0 or n<>p_count then raise exception 'AUDIENCE_CHANGED'; end if;
 return true;
end $$;

-- Claim once. Never retry an uncertain Gmail submission.
create function public.jt_campaign_next(p_hash text,p_id uuid,p_token text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare recipient text;
begin
 perform jt_private.require_seller(p_hash);
 update jt_private.campaign_deliveries d set state='skipped'
 where campaign_id=p_id and state='queued' and not exists(
 select from jt_private.active_marketing_subscribers s where s.email=d.email and s.confirmed_at=d.confirmed_at);
 update jt_private.campaign_deliveries d set state='sending',unsubscribe_hash=p_token
 where campaign_id=p_id and state='queued' and email=(
 select q.email from jt_private.campaign_deliveries q where q.campaign_id=p_id and q.state='queued'
 order by q.email limit 1 for update skip locked) returning email into recipient;
 if recipient is null then return null; end if;
 return (select jsonb_build_object('email',recipient,'subject',subject,'message',message)
 from jt_private.campaigns where id=p_id);
end $$;

create function public.jt_campaign_finish(p_token text,p_sent boolean) returns void
language sql security invoker set search_path='' as $$
 update jt_private.campaign_deliveries set state=case when p_sent then 'sent' else 'review' end
 where unsubscribe_hash=p_token and state='sending';
$$;

create function public.jt_campaign_unsubscribe(p_token text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 update jt_private.marketing_subscribers s set withdrawn_at=clock_timestamp()
 from jt_private.campaign_deliveries d where d.unsubscribe_hash=p_token and d.email=s.email
 and s.confirmed_at=d.confirmed_at and s.withdrawn_at is null;
 return found;
end $$;

revoke all on function public.jt_audience(text), public.jt_campaign_start(text,uuid,text,text,integer),
 public.jt_campaign_next(text,uuid,text),public.jt_campaign_finish(text,boolean),
 public.jt_campaign_unsubscribe(text) from public,anon,authenticated;
grant execute on function public.jt_audience(text), public.jt_campaign_start(text,uuid,text,text,integer),
 public.jt_campaign_next(text,uuid,text),public.jt_campaign_finish(text,boolean),
 public.jt_campaign_unsubscribe(text) to service_role;
commit;
