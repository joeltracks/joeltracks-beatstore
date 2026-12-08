-- Apply to the approved local sandbox. Existing Resend jobs keep their original retry behavior.
begin;

alter table jt_private.access_email_jobs
  add column mail_provider text check (mail_provider in ('resend','gmail')),
  add column gmail_claim uuid,
  add column gmail_message_id text unique check (gmail_message_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  add column gmail_review_at timestamptz,
  add column gmail_review_reason text check (gmail_review_reason in (
    'authorization_required','rejected','uncertain','lease_expired','retry_exhausted'
  )),
  add constraint access_email_gmail_fields check (
    (gmail_claim is null and gmail_message_id is null and gmail_review_at is null and gmail_review_reason is null)
    or mail_provider is not distinct from 'gmail'
  );

create or replace function public.jt_claim_access_email()
returns jsonb language plpgsql security invoker set search_path='' as $$
declare job jt_private.access_email_jobs;
begin
  select * into job from jt_private.access_email_jobs
  where mail_provider is distinct from 'gmail' and sent_at is null and attempts<5
    and available_at<=now() and expires_at>now() and (lease_until is null or lease_until<now())
  order by available_at for update skip locked limit 1;
  if not found then return null; end if;
  update jt_private.access_email_jobs set
    mail_provider='resend',attempts=attempts+1,lease_until=now()+interval '1 minute'
    where id=job.id;
  return jsonb_build_object('id',job.id,'payload',job.payload,'attempts',job.attempts+1);
end $$;

create or replace function public.jt_complete_access_email(p_id uuid)
returns void language sql security invoker set search_path='' as $$
  update jt_private.access_email_jobs set sent_at=now(),payload='',lease_until=null
    where id=p_id and mail_provider is distinct from 'gmail'
$$;

create or replace function public.jt_fail_access_email(p_id uuid)
returns void language sql security invoker set search_path='' as $$
  update jt_private.access_email_jobs set lease_until=null,
    available_at=now()+least(300,15*power(2,attempts))*interval '1 second'
    where id=p_id and sent_at is null and mail_provider is distinct from 'gmail'
$$;

create function public.jt_claim_gmail_delivery()
returns jsonb language plpgsql security invoker set search_path='' as $$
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
  order by available_at for update skip locked limit 1;
  if not found then return null; end if;
  update jt_private.access_email_jobs set mail_provider='gmail',
    attempts=attempts+1,lease_until=clock_timestamp()+interval '1 minute',gmail_claim=gen_random_uuid()
    where id=job.id returning * into job;
  return jsonb_build_object('id',job.id,'payload',job.payload,'attempts',job.attempts,'claim',job.gmail_claim);
end $$;

create function public.jt_finish_gmail_delivery(
  p_id uuid,p_claim uuid,p_outcome text,p_message_id text default null
)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if coalesce(p_outcome,'') not in ('sent','retry','authorization_required','rejected','uncertain')
     or (p_outcome='sent' and coalesce(p_message_id,'') !~ '^[A-Za-z0-9_-]{1,128}$')
     or (p_outcome<>'sent' and p_message_id is not null)
  then raise exception 'GMAIL_DELIVERY_RESULT_INVALID'; end if;
  update jt_private.access_email_jobs set
    sent_at=case when p_outcome='sent' then clock_timestamp() else sent_at end,
    payload=case when p_outcome='sent' then '' else payload end,
    gmail_message_id=p_message_id,
    lease_until=null,
    gmail_claim=null,
    available_at=case when p_outcome='retry' then clock_timestamp()+least(300,15*power(2,attempts))*interval '1 second'
      else available_at end,
    gmail_review_at=case when p_outcome<>'sent' and (p_outcome<>'retry' or attempts>=5)
      then clock_timestamp() end,
    gmail_review_reason=case when p_outcome='retry' and attempts>=5 then 'retry_exhausted'
      when p_outcome in ('authorization_required','rejected','uncertain') then p_outcome end
    where id=p_id and gmail_claim=p_claim and mail_provider='gmail' and sent_at is null
      and (gmail_review_at is null or (p_outcome='sent' and gmail_review_reason='lease_expired'));
  return found;
end $$;

revoke all on function public.jt_claim_gmail_delivery(),public.jt_finish_gmail_delivery(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.jt_claim_gmail_delivery(),public.jt_finish_gmail_delivery(uuid,uuid,text,text)
  to service_role;
notify pgrst, 'reload schema';
commit;
