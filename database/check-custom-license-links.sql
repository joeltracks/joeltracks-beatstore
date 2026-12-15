-- Only run on the local paystack-local sandbox, with the migration included below.
\set ON_ERROR_STOP on
begin;
create or replace function jt_private.require_seller(p_hash text) returns void language plpgsql as $$
begin if p_hash is distinct from 'fixture' then raise exception 'invalid fixture'; end if;end $$;
update jt_private.checkout_policy set currency='USD',quote_lifetime_seconds=300;
-- include local settlement fixture
-- include migration
set local role service_role;
do $$
declare
 b uuid; v uuid; oid uuid:=gen_random_uuid(); data jsonb; review jsonb; line jsonb; cart jsonb; q jsonb; result jsonb; payment text:='JT-PS-'||replace(gen_random_uuid()::text,'-','');
begin
 assert not has_function_privilege('anon','public.jt_review_proposal(text,boolean)','execute');
 select beat_id,version into b,v from jt_private.beat_publications
   where is_published and jt_private.proposal_assets(beat_id,version,'["mp3"]') is not null limit 1;
 assert b is not null;
 insert into jt_private.custom_offers(id,reference,beat_id,artist,email,price) values(oid,'TEST-'||oid,b,'Test','buyer@example.test',100);
 data:=jsonb_build_object('price',120,'master',70,'publishing',60,'terms','Custom test agreement',
  'delivery',jsonb_build_array('mp3'),'publicationVersion',v,'tokenHash',repeat('a',64),'status','Counter offered');
 result:=public.jt_issue_proposal('fixture',oid,data,1);
 review:=public.jt_review_proposal(repeat('a',64),false);
 assert review->>'acceptedAt' is null and not review?'assets';
 assert review->>'agreement'=result->>'agreement' and review->>'agreement' like '%Custom test agreement%';
 assert (review->>'priceCents')::numeric=12000;
 cart:=jsonb_build_array(jsonb_build_object('tierId','custom','beatId',b,'email','buyer@example.test','offerHash',repeat('a',64)));
 assert jsonb_array_length(public.jt_checkout_quote_sources(cart)->'items')=0;
 review:=public.jt_review_proposal(repeat('a',64),true);
 assert exists(select 1 from jsonb_array_elements(public.jt_seller_dashboard('fixture')->'offers') x
 where x->>'id'=oid::text and x->>'acceptedAt' is not null and x->>'email'='buyer@example.test');
 assert review->>'acceptedAt' is not null and review=public.jt_review_proposal(repeat('a',64),true);
 assert jsonb_array_length(public.jt_checkout_quote_sources(jsonb_set(cart,'{0,email}','"other@example.test"'))->'items')=0;
 line:=public.jt_checkout_quote_sources(cart)->'items'->0;
 assert line->>'agreement'=review->>'agreement' and jsonb_array_length(line->'assets')=1;
 q:=jsonb_build_object('id',gen_random_uuid(),'pricingVersion',(select pricing_version from jt_private.checkout_policy),
 'currency','KES','expiresAt',now()+interval '4 minutes','contentHash',repeat('b',64),
 'buyer',jsonb_build_object('name','Buyer','email','buyer@example.test'),
 'fx',jsonb_build_object('date',current_date,'source','Frankfurter','rateMicros',130000000,
 'subtotalCents',12000,'discountCents',0,'totalCents',12000),
 'subtotalCents',1560000,'discountCents',0,'totalCents',1560000,
 'items',jsonb_build_array(line||jsonb_build_object('priceCents',1560000,'totalCents',1560000,'discountCents',0)));
 perform public.jt_checkout_save_quote(repeat('c',64),gen_random_uuid(),repeat('d',64),q);
 perform public.jt_checkout_accept_quote(repeat('c',64),(q->>'id')::uuid,q->>'contentHash','JT-'||replace(oid::text,'-',''),now());
 assert (public.jt_review_proposal(repeat('a',64),false)->>'ordered')::boolean;
 perform jt_private.checkout_require_current(q);
 begin
   perform jt_private.checkout_require_current(jsonb_set(q,'{id}',to_jsonb(gen_random_uuid())));
   raise exception 'duplicate accepted';
 exception when others then if sqlerrm<>'CHECKOUT_STALE' then raise;end if;end;
 perform public.jt_checkout_reserve_attempt(repeat('c',64),'JT-'||replace(oid::text,'-',''),payment,now());
 -- In-transaction provider observation only. No provider or mail requests.
 result:=public.jt_checkout_apply_observation(payment,jsonb_build_object(
   'status','paid','providerDomain','live','providerStatus','success','providerTransactionId','98671234567890',
   'checkedAt',clock_timestamp(),'paidAt',clock_timestamp()),null);
 assert result->>'status'='paid';
 insert into jt_private.access_sessions(session_hash,order_id,expires_at)
 select repeat('9',64),order_id,now()+interval '10 minutes' from jt_private.checkout_assents where quote_id=(q->>'id')::uuid;
 result:=public.jt_get_access_order(repeat('9',64));
 assert result->'agreements'->0->>'text'=review->>'agreement';
 assert jsonb_array_length(result->'files')=1;
 assert result->'files'->0->>'key'='beats/'||b||'/'||(line->'assets'->0->>'id');
end $$;
rollback;
