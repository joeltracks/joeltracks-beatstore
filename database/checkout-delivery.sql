-- Requires checkout-paypal.sql and gmail-delivery.sql. First apply in the isolated sandbox.
begin;

alter table jt_private.checkout_fulfillment_outbox
  add column confirmation_job_id uuid unique references jt_private.access_email_jobs(id);

create function public.jt_checkout_next_confirmation()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('orderId',o.id,'email',o.buyer_email,'reference',o.reference,'currency',o.currency,
    'totalCents',o.total_cents,'items',
    (select jsonb_agg(jsonb_build_object('title', line->>'title','license',line->>'licenseName') order by position)
     from jsonb_array_elements(q.snapshot->'items') with ordinality as items(line,position)))
  from jt_private.checkout_fulfillment_outbox j
  join jt_private.orders o on o.id=j.order_id
  join jt_private.checkout_assents s on s.order_id=o.id
  join jt_private.checkout_quotes q on q.id=s.quote_id and s.content_hash=q.snapshot->>'contentHash'
  where j.confirmation_job_id is null and o.status='paid'
    and o.buyer_email=q.snapshot->'buyer'->>'email'
    and o.total_cents=(q.snapshot->>'totalCents')::bigint and o.currency=q.snapshot->>'currency'
    and exists (select 1 from jt_private.order_files f where f.order_id=o.id and f.revoked_at is null)
  order by j.created_at limit 1
$$;

create function public.jt_checkout_queue_confirmation(
  p_order_id uuid,p_email text,p_token_hash text,p_payload text
)
returns boolean language plpgsql security invoker set search_path='' as $$
declare job_id uuid;
begin
  if coalesce(p_token_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(length(p_payload),0) not between 1 and 65536
    then raise exception 'CHECKOUT_CONFIRMATION_INVALID'; end if;
  -- Take the order lock before the outbox lock. The payment transaction uses that order too.
  perform 1 from jt_private.orders o join jt_private.checkout_assents s on s.order_id=o.id
    join jt_private.checkout_quotes q on q.id=s.quote_id and s.content_hash=q.snapshot->>'contentHash'
    where o.id=p_order_id and o.status='paid' and o.buyer_email=p_email
      and o.buyer_email=q.snapshot->'buyer'->>'email'
      and o.total_cents=(q.snapshot->>'totalCents')::bigint and o.currency=q.snapshot->>'currency'
      and exists (select 1 from jt_private.order_files f where f.order_id=o.id and f.revoked_at is null)
    for update of o;
  if not found then return false; end if;
  perform 1 from jt_private.checkout_fulfillment_outbox
    where order_id=p_order_id and confirmation_job_id is null for update;
  if not found then return false; end if;

  insert into jt_private.access_tokens(token_hash,order_id,expires_at)
    values(p_token_hash,p_order_id,now()+interval '15 minutes');
  insert into jt_private.access_email_jobs(payload,mail_provider)
    values(p_payload,'gmail') returning id into job_id;
  update jt_private.checkout_fulfillment_outbox set confirmation_job_id=job_id where order_id=p_order_id;
  return true;
end $$;

create or replace function public.jt_get_access_order(p_session_hash text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'id',o.id,'reference',o.reference,'currency',o.currency,'totalCents',o.total_cents,'paidAt',o.paid_at,
    'items',coalesce((select jsonb_agg(jsonb_build_object('title',i.beat_title,'license',i.license_name) order by i.id)
      from jt_private.order_items i where i.order_id=o.id),'[]'::jsonb),
    'files',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.filename,'type',f.content_type,'key',f.object_key) order by f.id)
      from jt_private.order_files f where f.order_id=o.id and f.revoked_at is null),'[]'::jsonb),
    'agreements',coalesce((select jsonb_agg(jsonb_build_object(
      'id',line->>'beatId','title',line->>'title','license',line->>'licenseName','text',line->>'agreement',
      'templateVersion',line->>'templateVersion','acceptedAt',s.accepted_at,'contentHash',s.content_hash,
      'totalCents',line->'totalCents','buyerName',q.snapshot->'buyer'->>'name'
    ) order by position)
      from jt_private.checkout_assents s join jt_private.checkout_quotes q on q.id=s.quote_id
        and s.content_hash=q.snapshot->>'contentHash'
      cross join lateral jsonb_array_elements(q.snapshot->'items') with ordinality as items(line,position)
      where s.order_id=o.id),'[]'::jsonb))
  from jt_private.access_sessions a join jt_private.orders o on o.id=a.order_id
  where a.session_hash=p_session_hash and a.revoked_at is null and a.expires_at>now() and o.status='paid'
$$;

grant update(confirmation_job_id) on jt_private.checkout_fulfillment_outbox to service_role;
revoke all on function public.jt_checkout_next_confirmation(),
  public.jt_checkout_queue_confirmation(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.jt_checkout_next_confirmation(),
  public.jt_checkout_queue_confirmation(uuid,text,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
