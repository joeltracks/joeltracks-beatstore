-- Local sandbox only, run in a transaction and roll back.
do $$
declare rev uuid; receipt uuid; oid uuid; old_event uuid:=gen_random_uuid(); recent uuid:=gen_random_uuid();
begin
 assert not has_function_privilege('anon','public.jt_seller_capacity(text)','execute');
 assert not has_function_privilege('authenticated','public.jt_catalog_if_changed(uuid)','execute');
 begin
  perform public.jt_seller_capacity('bad');
  raise exception 'accepted invalid session';
 exception when insufficient_privilege then null; end;
 rev := (public.jt_catalog_if_changed(null)->>'revision')::uuid;
 assert rev is not null and public.jt_catalog_if_changed(rev) is null;
 update jt_private.store_settings set version=version where false;
 assert public.jt_catalog_if_changed(rev) is not null;
 insert into jt_private.beat_event_ids(id,created_at) values(old_event,now()-interval '3 days'),(recent,now());
 perform jt_private.trim_analytics();
 assert not exists(select from jt_private.beat_event_ids where id=old_event);
 assert exists(select from jt_private.beat_event_ids where id=recent);
 select order_id into oid from jt_private.checkout_fulfillment_outbox limit 1;
 assert oid is not null;
 insert into jt_private.access_email_jobs(payload,available_at) values('access',now()-interval '2 minutes');
 insert into jt_private.access_email_jobs(payload) values('receipt') returning id into receipt;
 update jt_private.checkout_fulfillment_outbox set confirmation_job_id=receipt where order_id=oid;
 assert (public.jt_claim_gmail_delivery()->>'id')::uuid=receipt;
 assert (public.jt_claim_gmail_delivery()->>'id')::uuid is distinct from receipt;
end $$;
select 'local capacity checks passed';
