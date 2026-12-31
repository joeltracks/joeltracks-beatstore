-- One opaque revision for all public catalog inputs. No buyer data is cached.
create table jt_private.catalog_revision(singleton boolean primary key check(singleton),revision uuid not null);
insert into jt_private.catalog_revision values(true,gen_random_uuid());
alter table jt_private.catalog_revision enable row level security;
revoke all on jt_private.catalog_revision from public,anon,authenticated,service_role;
create function jt_private.bump_catalog() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update jt_private.catalog_revision set revision=gen_random_uuid();
 return null;
end $$;
revoke all on function jt_private.bump_catalog() from public,anon,authenticated,service_role;
do $$
declare t text;
begin
 foreach t in array array['beat_publications','beat_assets','beat_seo','store_settings'] loop
   execute format('create trigger jt_invalidate after insert or update or delete or truncate on jt_private.%I for each statement execute function jt_private.bump_catalog()',t);
 end loop;
end $$;

create function public.jt_catalog_if_changed(p_revision uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when revision=p_revision then null else jsonb_build_object(
 'revision',revision,'rows',public.jt_search_catalog(),'settings',public.jt_store_settings()) end
 from jt_private.catalog_revision
$$;

-- Report only aggregates. Asset bytes are a lower bound on total account storage.
create function public.jt_seller_capacity(p_hash text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 perform jt_private.require_seller(p_hash);
 return jsonb_build_object(
 'databaseBytes',pg_database_size(current_database()),
 'assetBytes',(select coalesce(sum(byte_size),0) from jt_private.beat_assets where verified_at is not null and final_key is not null),
 'queued',(select count(*) from jt_private.access_email_jobs where sent_at is null and expires_at>now() and gmail_review_at is null),
 'review',(select count(*) from jt_private.access_email_jobs where sent_at is null and gmail_review_at is not null),
 'sentToday',(select count(*) from jt_private.access_email_jobs where sent_at>=date_trunc('day',now(),'UTC')),
 'sentMonth',(select count(*) from jt_private.access_email_jobs where sent_at>=date_trunc('month',now(),'UTC')));
end $$;
revoke all on function public.jt_seller_capacity(text),public.jt_catalog_if_changed(uuid) from public,anon,authenticated;
grant execute on function public.jt_seller_capacity(text),public.jt_catalog_if_changed(uuid) to service_role;

-- Prioritize paid receipts within the existing lease and uncertain-send safeguards.
CREATE OR REPLACE FUNCTION public.jt_claim_gmail_delivery()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare job jt_private.access_email_jobs;
begin
  -- An expired Gmail lease may already have submitted an email. Retain the claim
  -- so a late accepted response can still close it, and never lease it again.
  update jt_private.access_email_jobs set
    gmail_review_at=clock_timestamp(),gmail_review_reason='lease_expired',lease_until=null
    where id in (
      select id from jt_private.access_email_jobs
      where mail_provider='gmail' and sent_at is null and gmail_review_at is null
        and lease_until<=clock_timestamp()
      order by lease_until for update skip locked limit 20
    );

  select * into job from jt_private.access_email_jobs
  where sent_at is null and gmail_review_at is null and attempts<5
    and available_at<=clock_timestamp() and expires_at>clock_timestamp()
    and lease_until is null and gmail_claim is null
    and (mail_provider='gmail' or (mail_provider is null and attempts=0))
  order by exists(select 1 from jt_private.checkout_fulfillment_outbox f where f.confirmation_job_id=access_email_jobs.id) desc,
    available_at,id for update skip locked limit 1;
  if not found then return null; end if;
  update jt_private.access_email_jobs set mail_provider='gmail',
    attempts=attempts+1,lease_until=clock_timestamp()+interval '1 minute',gmail_claim=gen_random_uuid()
    where id=job.id returning * into job;
  return jsonb_build_object('id',job.id,'payload',job.payload,'attempts',job.attempts,'claim',job.gmail_claim);
end $function$
;

-- Preserve daily activity and the existing rolling window for each report.
create function jt_private.trim_analytics() returns void language plpgsql set search_path='' as $$
declare today date := (now() at time zone 'UTC')::date;
begin
 delete from jt_private.beat_event_ids where created_at<now()-interval '2 days';
 delete from jt_private.preview_listening_receipts where created_at<now()-interval '2 days';
 delete from jt_private.search_demand_event_ids where created_at<now()-interval '2 days';
 delete from jt_private.preview_listening_daily where day<today-59;
 delete from jt_private.search_demand_daily where day<today-29;
end $$;
revoke all on function jt_private.trim_analytics() from public,anon,authenticated,service_role;
select cron.schedule('jt-trim-analytics','17 3 * * *','select jt_private.trim_analytics()');
