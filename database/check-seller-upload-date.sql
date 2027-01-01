-- Local-only fixture. Roll back the session stub and synthetic beats.
begin;
create or replace function jt_private.require_seller(p_hash text) returns void language plpgsql as $$
begin
  if p_hash is distinct from 'fixture' then raise exception 'Unauthorized'; end if;
end $$;

do $$
declare
  song uuid:=gen_random_uuid();
  draft uuid:=gen_random_uuid();
  library jsonb;
begin
  insert into jt_private.beats(id,title,genre,bpm) values
    (song,'Date fixture','Trap Beats',100),(draft,'Empty fixture','Trap Beats',100);
  insert into jt_private.beat_assets(id,beat_id,kind,filename,content_type,byte_size,sha256,staging_key,final_key,status,is_current,verified_at)
  select gen_random_uuid(),song,kind,'test.'||kind,'audio/wav',1024,repeat('a',64),
    'staging/'||gen_random_uuid(),'beats/'||gen_random_uuid(),state,active,stamp::timestamptz
  from (values
    ('cover','ready',true,'2026-01-01 09:00Z'),
    ('mp3','failed',false,null),
    ('wav','ready',false,'2026-01-03 22:30Z'),
    ('mp3','ready',true,'2026-01-05 10:30Z'),
    ('wav','ready',true,'2026-01-06 09:00Z')
  ) as files(kind,state,active,stamp);
  insert into jt_private.beat_assets(id,beat_id,kind,filename,content_type,byte_size,sha256,staging_key,final_key,status,is_current,verified_at)
  values(gen_random_uuid(),draft,'cover','art.jpg','image/jpeg',1024,repeat('b',64),
    'staging/'||gen_random_uuid(),'beats/'||gen_random_uuid(),'ready',true,now());
  library:=public.jt_seller_beats('fixture');
  assert exists(select from jsonb_array_elements(library) b where b->>'id'=song::text
    and (b->>'uploadedAt')::timestamptz='2026-01-03 22:30Z' and jsonb_array_length(b->'assets')=3);
  assert exists(select from jsonb_array_elements(library) b where b->>'id'=draft::text and b->'uploadedAt'='null'::jsonb);
end $$;
rollback;
