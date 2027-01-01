create or replace function public.jt_seller_beats(p_hash text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  perform jt_private.require_seller(p_hash);
  select coalesce(jsonb_agg(b order by b.created desc),'[]'::jsonb) into result from (
    select id,title,genre,bpm,musical_key as key,tags,'Draft' as status,extract(epoch from created_at)*1000 as created,
      audio.first_verified as "uploadedAt",
      (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'kind',a.kind,'filename',a.filename,'size',a.byte_size,'sha256',a.sha256,'status',a.status,'current',a.is_current,'expiresAt',a.expires_at) order by a.created_at desc),'[]'::jsonb)
        from jt_private.beat_assets a where a.beat_id=beats.id and (a.is_current or a.status in ('initializing','uploading','verifying'))) as assets,
      jsonb_build_object('mp3',exists(select 1 from jt_private.beat_assets where beat_id=beats.id and kind='mp3' and is_current),
        'wav',exists(select 1 from jt_private.beat_assets where beat_id=beats.id and kind='wav' and is_current),
        'stems',exists(select 1 from jt_private.beat_assets where beat_id=beats.id and kind='stems' and is_current)) as "fileAvailability"
    from jt_private.beats beats
    left join (
      -- Include retained older versions, even after the current audio is replaced.
      select beat_id, min(verified_at) as first_verified
      from jt_private.beat_assets
      where kind in ('mp3','wav') and status='ready' and verified_at is not null
      group by beat_id
    ) audio on audio.beat_id=beats.id
  ) b;
  return result;
end $$;
